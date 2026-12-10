/**
 * Local planner trips: pure input checks (no DB) and book / reschedule / cancel (needs Postgres).
 * The describe blocks are independent so the pure block runs without a database.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { createSession, getSessionUser } from "../src/lib/auth";
import { ensureLocalPlannerTables, getPlannerConfig, savePlannerConfig } from "../src/lib/local-planner-storage";
import {
  buildTripLoads,
  isUniqueViolation,
  parseBookTripInput,
  parseVehiclePatch,
  pastPickupDateError,
  unneededSplitError,
  type TripOrderInfo,
} from "../src/lib/local-trips";
import { validateAssignment } from "../src/modules/local-planner";
import { activeApiCarrierBooking, localTripRefusal } from "../src/lib/courier-booking-guards";
import { getPickupPlansMap } from "../src/lib/pickup-plan";
import { getPendingApprovalsMap } from "../src/lib/change-approvals";
import { getStopPlan } from "../src/lib/local-planner-service";
import { GET as tripsGet, POST as tripsPost } from "../src/app/api/local-planner/trips/route";
import { PATCH as tripPatch } from "../src/app/api/local-planner/trips/[id]/route";
import { POST as tripCancel } from "../src/app/api/local-planner/trips/[id]/cancel/route";
import { GET as ordersGet } from "../src/app/api/orders/route";

describe("local planner trips: pure input checks", () => {
  const good = {
    stopKey: "addr:x",
    pickupDate: new Date(Date.now() + 2 * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10),
    vehicles: [{ truckId: "t1", vehicleNo: " MH12AB1234 ", loads: [{ orderId: "a", boxes: null }] }],
  };

  it("parseBookTripInput accepts a valid body and trims vehicle details", () => {
    const r = parseBookTripInput(good);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.input.vehicles[0].vehicleNo, "MH12AB1234");
      assert.equal(r.input.vehicles[0].driverPhone, undefined);
    }
  });

  it("parseBookTripInput rejects missing stop, bad date, no vehicles, empty vehicle, bad boxes", () => {
    const bad = (body: unknown) => assert.equal(parseBookTripInput(body).ok, false);
    bad(null);
    bad({ ...good, stopKey: "" });
    bad({ ...good, pickupDate: "not a date" });
    bad({ ...good, pickupDate: "" });
    bad({ ...good, vehicles: [] });
    bad({ ...good, vehicles: [{ truckId: "t1", loads: [] }] });
    bad({ ...good, vehicles: [{ truckId: "", loads: [{ orderId: "a", boxes: null }] }] });
    bad({ ...good, vehicles: [{ truckId: "t1", loads: [{ orderId: "a", boxes: 0 }] }] });
    bad({ ...good, vehicles: [{ truckId: "t1", loads: [{ orderId: "a", boxes: 1.5 }] }] });
    bad({ ...good, vehicles: [{ truckId: "t1", loads: [{ orderId: "", boxes: null }] }] });
    bad({ ...good, vehicles: [{ truckId: "t1", vehicleNo: 5, loads: [{ orderId: "a", boxes: null }] }] });
  });

  it("a pickup date before today (IST) is refused; today and later pass", () => {
    // 2026-12-08 00:30 IST = 2026-12-07 19:00 UTC: "today" is the 8th in India though UTC says the 7th.
    const now = new Date("2026-12-07T19:00:00Z");
    const body = (pickupDate: string) => ({ ...good, pickupDate });
    const r = parseBookTripInput(body("2026-12-07"), now);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error.includes("before today"), r.error);
    assert.equal(parseBookTripInput(body("2026-12-08"), now).ok, true);
    assert.equal(parseBookTripInput(body("2026-12-09"), now).ok, true);
    assert.equal(pastPickupDateError(new Date("2026-12-07T18:30:00Z"), now), null); // 8 Dec 00:00 IST
    assert.ok(pastPickupDateError(new Date("2026-12-07T18:29:59Z"), now));
  });

  it("parseBookTripInput: a split load needs boxGroups whose counts equal boxes", () => {
    const veh = (load: unknown) => ({ ...good, vehicles: [{ truckId: "t1", loads: [load] }] });
    assert.equal(parseBookTripInput(veh({ orderId: "a", boxes: 3 })).ok, false);
    assert.equal(parseBookTripInput(veh({ orderId: "a", boxes: 3, boxGroups: [] })).ok, false);
    assert.equal(parseBookTripInput(veh({ orderId: "a", boxes: 3, boxGroups: [{ cbmPerBox: 0.5, count: 2 }] })).ok, false);
    assert.equal(parseBookTripInput(veh({ orderId: "a", boxes: 3, boxGroups: [{ cbmPerBox: 0, count: 3 }] })).ok, false);
    assert.equal(parseBookTripInput(veh({ orderId: "a", boxes: 3, boxGroups: [{ cbmPerBox: 0.5, count: 1.5 }, { cbmPerBox: 0.1, count: 1.5 }] })).ok, false);
    const r = parseBookTripInput(veh({ orderId: "a", boxes: 3, boxGroups: [{ cbmPerBox: 0.5, count: 2 }, { cbmPerBox: 0.1, count: 1 }] }));
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.input.vehicles[0].loads[0].boxGroups, [{ cbmPerBox: 0.5, count: 2 }, { cbmPerBox: 0.1, count: 1 }]);
  });

  // b is the reviewer's mixed order: 10 x 0.5 + 10 x 0.1 = 6 CBM.
  const orders = new Map<string, TripOrderInfo>([
    ["a", { roPoNumber: "RO-A", cbm: 1, groups: [{ cbmPerBox: 0.25, count: 4 }] }],
    ["b", { roPoNumber: "RO-B", cbm: 6, groups: [{ cbmPerBox: 0.5, count: 10 }, { cbmPerBox: 0.1, count: 10 }] }],
  ]);
  const bigSplit = [
    { truckId: "t1", loads: [{ orderId: "b", boxes: 16, boxGroups: [{ cbmPerBox: 0.1, count: 10 }, { cbmPerBox: 0.5, count: 6 }] }] },
    { truckId: "t2", loads: [{ orderId: "a", boxes: null }, { orderId: "b", boxes: 4, boxGroups: [{ cbmPerBox: 0.5, count: 4 }] }] },
  ];

  it("buildTripLoads: a mixed-size split uses each box's real CBM and keeps the makeup", () => {
    const r = buildTripLoads(bigSplit, orders);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.ok(Math.abs(r.loads[0][0].cbm - 4.0) < 1e-9, `truck A carries ${r.loads[0][0].cbm}`);
    assert.ok(Math.abs(r.loads[1][1].cbm - 2.0) < 1e-9);
    assert.equal(r.loads[1][0].cbm, 1);
    assert.equal(r.loads[1][0].boxGroups, null);
    assert.deepEqual(r.loads[0][0].boxGroups, [{ cbmPerBox: 0.1, count: 10 }, { cbmPerBox: 0.5, count: 6 }]);
    assert.deepEqual(r.splitOrderIds, ["b"]);
    const ids = r.loads.flat().map((l) => l.loadId);
    assert.equal(new Set(ids).size, ids.length);

    // The planner's own plan (10 small + 6 large = 4.0 on a usable-4.0 truck) passes; pro-rata (4.8) would not.
    const tol = { loadBufferPct: 0, overloadPct: 0 };
    const truck = (id: string) => ({ truckId: id, name: id, capacityCbm: 4, ratePerTrip: 1 });
    assert.equal(validateAssignment([{ truck: truck("t1"), loads: r.loads[0] }, { truck: truck("t2"), loads: r.loads[1] }], tol).ok, true);

    // Ten large boxes declared as one truck's share are 5.0 CBM, not the pro-rata 3.0: overfull.
    const cheat = buildTripLoads(
      [
        { truckId: "t1", loads: [{ orderId: "b", boxes: 10, boxGroups: [{ cbmPerBox: 0.5, count: 10 }] }] },
        { truckId: "t2", loads: [{ orderId: "b", boxes: 10, boxGroups: [{ cbmPerBox: 0.1, count: 10 }] }] },
      ],
      orders
    );
    assert.equal(cheat.ok, true);
    if (cheat.ok) assert.equal(validateAssignment([{ truck: truck("t1"), loads: cheat.loads[0] }], tol).ok, false);
  });

  it("buildTripLoads rejects a whole order twice, wrong box groups, mixing, an order twice on one vehicle, an unknown order", () => {
    const err = (vehicles: Parameters<typeof buildTripLoads>[0], text: string) => {
      const r = buildTripLoads(vehicles, orders);
      assert.equal(r.ok, false);
      if (!r.ok) assert.ok(r.error.includes(text), r.error);
    };
    const part = (large: number, small: number) => ({
      orderId: "b",
      boxes: large + small,
      boxGroups: [
        ...(large ? [{ cbmPerBox: 0.5, count: large }] : []),
        ...(small ? [{ cbmPerBox: 0.1, count: small }] : []),
      ],
    });
    err([{ truckId: "t1", loads: [{ orderId: "a", boxes: null }] }, { truckId: "t2", loads: [{ orderId: "a", boxes: null }] }], "RO-A");
    // right total (20) but wrong sizes: 12 large + 8 small
    err([{ truckId: "t1", loads: [part(6, 8)] }, { truckId: "t2", loads: [part(6, 0)] }], "RO-B");
    // too few boxes overall
    err([{ truckId: "t1", loads: [part(6, 10)] }, { truckId: "t2", loads: [part(3, 0)] }], "RO-B");
    // a size the order does not have
    err([{ truckId: "t1", loads: [part(10, 10)] }, { truckId: "t2", loads: [{ orderId: "b", boxes: 1, boxGroups: [{ cbmPerBox: 0.3, count: 1 }] }] }], "RO-B");
    // boxes not matching its own groups
    err([{ truckId: "t1", loads: [{ orderId: "b", boxes: 5, boxGroups: [{ cbmPerBox: 0.5, count: 4 }] }] }], "RO-B");
    err([{ truckId: "t1", loads: [part(6, 10)] }, { truckId: "t2", loads: [{ orderId: "b", boxes: null }] }], "RO-B");
    err([{ truckId: "t1", loads: [part(6, 10), part(4, 0)] }], "RO-B");
    err([{ truckId: "t1", loads: [{ orderId: "zzz", boxes: null }] }], "zzz");
  });

  it("buildTripLoads matches box sizes within a small epsilon and merges same-size groups", () => {
    const o = new Map<string, TripOrderInfo>([
      ["c", { roPoNumber: "RO-C", cbm: 0.6, groups: [{ cbmPerBox: 0.06, count: 5 }, { cbmPerBox: 0.06000000001, count: 5 }] }],
    ]);
    const r = buildTripLoads(
      [
        { truckId: "t1", loads: [{ orderId: "c", boxes: 7, boxGroups: [{ cbmPerBox: 0.0600000003, count: 7 }] }] },
        { truckId: "t2", loads: [{ orderId: "c", boxes: 3, boxGroups: [{ cbmPerBox: 0.06, count: 3 }] }] },
      ],
      o
    );
    assert.equal(r.ok, true);
  });

  it("unneededSplitError: only an order too big for every truck may be split", () => {
    const tol = { loadBufferPct: 15, overloadPct: 2 };
    const trucks = [
      { truckId: "s", name: "Small", capacityCbm: 0.2, ratePerTrip: 1 },
      { truckId: "l", name: "Large", capacityCbm: 6, ratePerTrip: 2 },
    ];
    const o = new Map<string, TripOrderInfo>([
      ["small", { roPoNumber: "RO-SMALL", cbm: 0.2, groups: [{ cbmPerBox: 0.1, count: 2 }] }],
      ["big", { roPoNumber: "RO-BIG", cbm: 6, groups: [{ cbmPerBox: 0.5, count: 12 }] }],
    ]);
    assert.equal(unneededSplitError(["big"], o, trucks, tol), null); // 6.9 > 6.12
    const e = unneededSplitError(["big", "small"], o, trucks, tol);
    assert.ok(e && e.includes("RO-SMALL"), String(e));
    // exactly at the limit still fits whole (same EPS as the engine)
    const edge = new Map<string, TripOrderInfo>([["x", { roPoNumber: "RO-X", cbm: 6.12 / 1.15, groups: [] }]]);
    assert.ok(unneededSplitError(["x"], edge, trucks, tol)?.includes("RO-X"));
  });

  it("parseVehiclePatch trims, empties to null, and rejects non-strings / over-long values", () => {
    assert.deepEqual(parseVehiclePatch({ vehicleNo: " KA01 ", driverPhone: "" }), { ok: true, patch: { vehicleNo: "KA01", driverPhone: null } });
    assert.deepEqual(parseVehiclePatch({ driverPhone: null }), { ok: true, patch: { driverPhone: null } });
    assert.equal(parseVehiclePatch({ vehicleNo: 12 }).ok, false);
    assert.equal(parseVehiclePatch({ driverPhone: "9".repeat(41) }).ok, false);
  });

  it("localTripRefusal: a live Delhivery / Shiprocket booking blocks a Local trip, a cancelled one does not", () => {
    assert.equal(localTripRefusal(null), null);
    assert.equal(localTripRefusal({ delhivery: { lrn: "LR1", cancelled: true } }), null);
    assert.equal(localTripRefusal({ shiprocket: { shipment: { state: "done" }, tracking: { status: "Cancelled" } } }), null);
    const d = localTripRefusal({ delhivery: { lrn: "LR1" } }, "RO-1");
    assert.ok(d && d.startsWith("RO-1 is already booked with Delhivery One (LR LR1)") && d.includes("before booking a Local trip"), String(d));
    const s = localTripRefusal({ shiprocket: { shipment: { state: "submitting" } } });
    assert.ok(s && s.startsWith("This order is already booked with Delhivery Enterprise"), String(s));
    assert.equal(activeApiCarrierBooking({ delhivery: { manifest: { state: "pending" } } }), "Delhivery One (booking in progress)");
  });

  it("isUniqueViolation recognises Prisma raw (P2010 / 23505) and P2002 errors only", () => {
    assert.equal(isUniqueViolation({ code: "P2010", meta: { code: "23505" } }), true);
    assert.equal(isUniqueViolation({ code: "P2010", message: "Raw query failed. Code: `23505`. Message: duplicate key" }), true);
    assert.equal(isUniqueViolation({ code: "P2002" }), true);
    assert.equal(isUniqueViolation({ code: "P2010", meta: { code: "40001" } }), false);
    assert.equal(isUniqueViolation(new Error("boom")), false);
  });
});

describe("local planner trips: book, reschedule, cancel (needs Postgres)", () => {
  const stamp = Date.now();
  const base = "http://localhost:3001/api/local-planner/trips";
  let channel = "";
  let userId = "";
  let juniorId = "";
  let token = "";
  let juniorToken = "";
  let presetId = "";
  let stopKey = "";
  let truckId = "";
  let smallTruckId = "";
  let spareTruckId = "";
  const smallTruckName = `LPT Small ${stamp}`;
  const orderIds: string[] = [];
  const ids: Record<string, string> = {};
  const tripIds: string[] = [];
  let trip1 = "";
  let trip1Number = 0;
  let original: Awaited<ReturnType<typeof getPlannerConfig>>["settings"] | null = null;
  let hadSettings = false;
  const ro = (k: string) => `LPT-${k}-${stamp}`;
  const auth = (t = token) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

  const book = (body: unknown, t = token) =>
    tripsPost(new NextRequest(base, { method: "POST", body: JSON.stringify(body), headers: auth(t) }));
  const whole = (...keys: string[]) => keys.map((k) => ({ orderId: ids[k], boxes: null }));
  const tripRows = async () =>
    db.$queryRawUnsafe<any[]>(`SELECT "id" FROM "LocalTrip" WHERE "stopKey" = $1`, stopKey);
  const courierOf = async (k: string) => (await db.consignmentOrder.findUnique({ where: { id: ids[k] } }))!.courierPartner;
  const tomorrow = () => new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

  before(async () => {
    await ensureLocalPlannerTables();
    const rows: any[] = await db.$queryRawUnsafe(`SELECT 1 FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    hadSettings = rows.length > 0;
    original = (await getPlannerConfig()).settings;

    const platform = await db.platform.findFirst();
    assert(platform, "a platform must exist");
    channel = platform.code;
    const perms = { create: [{ channel, actions: ["order.view", "logistics.desk", "courier.book"] }] };
    const user = await db.user.create({
      data: { username: `test-lpt-${stamp}`, name: "LPT senior", passwordHash: "x", globalPermissions: [], permissions: perms },
    });
    userId = user.id;
    token = await createSession(user.id);
    const junior = await db.user.create({
      data: { username: `test-lpt-jr-${stamp}`, name: "LPT junior", passwordHash: "x", globalPermissions: ["logistics.junior"], permissions: perms },
    });
    juniorId = junior.id;
    juniorToken = await createSession(junior.id);

    const preset = await db.clientPreset.create({
      data: { code: `TEST-LPT-${stamp}`, name: `Test LPT Warehouse ${stamp}`, channel, city: "Testville", address: `${stamp} Trip Road`, isActive: true },
    });
    presetId = preset.id;
    stopKey = `addr:${stamp} trip road`;

    const saved = await savePlannerConfig(
      {
        settings: { localPresetIds: [...(original?.localPresetIds ?? []), presetId], loadBufferPct: 15, overloadPct: 2 },
        trucks: [
          { name: `LPT Truck ${stamp}`, capacityCbm: 6 },
          { name: smallTruckName, capacityCbm: 0.2 },
          { name: `LPT Spare ${stamp}`, capacityCbm: 6 },
        ],
      },
      "test"
    );
    const idOf = (name: string) => saved.trucks.find((t) => t.name === name)!.id;
    truckId = idOf(`LPT Truck ${stamp}`);
    smallTruckId = idOf(smallTruckName);
    spareTruckId = idOf(`LPT Spare ${stamp}`);
    await savePlannerConfig(
      {
        rates: [
          ...saved.rates,
          { stopKey, truckId, ratePerTrip: 1500 },
          { stopKey, truckId: smallTruckId, ratePerTrip: 500 },
          { stopKey, truckId: spareTruckId, ratePerTrip: 1200 },
        ],
      },
      "test"
    );

    const box = { boxCount: 2, lengthCm: 50, widthCm: 40, heightCm: 30 }; // 0.12 CBM
    for (const k of ["A", "B", "C", "D", "E", "F", "G"]) {
      const o = await db.consignmentOrder.create({
        data: { channel, roPoNumber: ro(k), status: "Packed", boxesPacked: true, clientId: presetId, items: { create: [box] } } as any,
      });
      ids[k] = o.id;
      orderIds.push(o.id);
    }
    // H: mixed sizes, 10 x 0.5 + 10 x 0.1 = 6 CBM; with the 15% buffer (6.9) it fits no truck whole.
    const h = await db.consignmentOrder.create({
      data: {
        channel, roPoNumber: ro("H"), status: "Packed", boxesPacked: true, clientId: presetId,
        items: { create: [{ boxCount: 10, lengthCm: 100, widthCm: 100, heightCm: 50 }, { boxCount: 10, lengthCm: 50, widthCm: 40, heightCm: 50 }] },
      } as any,
    });
    ids.H = h.id;
    orderIds.push(h.id);
  });

  after(async () => {
    const allTrips: any[] = await db.$queryRawUnsafe(`SELECT "id" FROM "LocalTrip" WHERE "stopKey" = $1`, stopKey);
    const tids = Array.from(new Set([...tripIds, ...allTrips.map((t) => t.id)]));
    if (tids.length) {
      await db.$executeRawUnsafe(`DELETE FROM "LocalTripOrder" WHERE "tripId" = ANY($1::text[])`, tids);
      await db.$executeRawUnsafe(`DELETE FROM "LocalTripVehicle" WHERE "tripId" = ANY($1::text[])`, tids);
      await db.$executeRawUnsafe(`DELETE FROM "LocalTrip" WHERE "id" = ANY($1::text[])`, tids);
    }
    if (orderIds.length) {
      await db.$executeRawUnsafe(`DELETE FROM "LocalTripOrder" WHERE "orderId" = ANY($1::text[])`, orderIds);
      await db.$executeRawUnsafe(`DELETE FROM "LogisticsChangeApproval" WHERE "orderId" = ANY($1::text[])`, orderIds).catch(() => 0);
      await db.$executeRawUnsafe(`DELETE FROM "LogisticsPickupPlanHistory" WHERE "orderId" = ANY($1::text[])`, orderIds).catch(() => 0);
      await db.$executeRawUnsafe(`DELETE FROM "LogisticsPickupPlan" WHERE "orderId" = ANY($1::text[])`, orderIds).catch(() => 0);
      await db.auditLog.deleteMany({ where: { orderId: { in: orderIds } } });
      await db.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await db.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await db.consignmentOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
    await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "stopKey" = $1`, stopKey);
    const truckIds = [truckId, smallTruckId, spareTruckId].filter(Boolean);
    if (truckIds.length) {
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "truckId" = ANY($1::text[])`, truckIds);
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerTruck" WHERE "id" = ANY($1::text[])`, truckIds);
    }
    if (hadSettings && original) {
      await db.$executeRawUnsafe(
        `UPDATE "LocalPlannerSettings" SET "localPresetIds" = $2::text[], "loadBufferPct" = $3, "overloadPct" = $4 WHERE "id" = $1`,
        "default", original.localPresetIds, original.loadBufferPct, original.overloadPct
      );
    } else {
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    }
    if (presetId) await db.clientPreset.deleteMany({ where: { id: presetId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    if (juniorId) await db.user.deleteMany({ where: { id: juniorId } });
  });

  it("1. book 2 orders on one vehicle -> 201, courier Local, planned date set, orders list shows the trip", async () => {
    const date = tomorrow();
    const res = await book({ stopKey, pickupDate: date, vehicles: [{ truckId, vehicleNo: "MH12AB1234", loads: whole("A", "B") }] });
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();
    trip1 = trip.id;
    trip1Number = trip.number;
    tripIds.push(trip.id);
    assert.equal(trip.status, "BOOKED");
    assert.equal(trip.totalCost, 1500);
    assert.equal(trip.vehicles.length, 1);
    assert.equal(trip.vehicles[0].vehicleNo, "MH12AB1234");
    assert.deepEqual(trip.vehicles[0].orders.map((o: any) => o.roPoNumber).sort(), [ro("A"), ro("B")]);

    assert.equal(await courierOf("A"), "Local");
    assert.equal(await courierOf("B"), "Local");
    const plans = await getPickupPlansMap([ids.A, ids.B]);
    const want = new Date(`${date}T00:00:00+05:30`).toISOString();
    assert.equal(plans.get(ids.A)?.plannedPickupDate, want);
    assert.equal(plans.get(ids.B)?.plannedPickupDate, want);

    const list = await ordersGet(
      new NextRequest(`http://localhost:3001/api/orders?tab=booking&search=${encodeURIComponent(ro("A"))}`, { headers: auth() })
    );
    assert.equal(list.status, 200);
    const row = (await list.json()).orders.find((o: any) => o.id === ids.A);
    assert.ok(row, "order A is on the booking desk");
    assert.equal(row.localTrip?.number, trip1Number);
    assert.equal(row.localTrip?.id, trip1);
  });

  it("2. booking an order already on a trip -> 409 naming its RO, no new trip", async () => {
    const before = (await tripRows()).length;
    const res = await book({ stopKey, pickupDate: tomorrow(), vehicles: [{ truckId, loads: whole("A", "C") }] });
    assert.equal(res.status, 409);
    assert.ok((await res.json()).error.includes(ro("A")));
    assert.equal((await tripRows()).length, before);
    assert.notEqual(await courierOf("C"), "Local");
  });

  it("3. an inactive truck -> 409, order courier unchanged", async () => {
    const cfg = await getPlannerConfig();
    const spare = cfg.trucks.find((t) => t.id === spareTruckId)!;
    await savePlannerConfig({ trucks: [{ id: spare.id, name: spare.name, capacityCbm: spare.capacityCbm, isActive: false, sortOrder: spare.sortOrder }] }, "test");
    const courierBefore = await courierOf("C");
    const res = await book({ stopKey, pickupDate: tomorrow(), vehicles: [{ truckId: spareTruckId, loads: whole("C") }] });
    assert.equal(res.status, 409);
    assert.equal(await courierOf("C"), courierBefore);
  });

  it("4. an order moved off Ready to pickup (pickupDone) -> 409 naming its RO", async () => {
    await db.consignmentOrder.update({ where: { id: ids.D }, data: { pickupDone: true } });
    const res = await book({ stopKey, pickupDate: tomorrow(), vehicles: [{ truckId, loads: whole("D") }] });
    assert.equal(res.status, 409);
    assert.ok((await res.json()).error.includes(ro("D")));
  });

  it("5. an overfull vehicle -> 409 naming the truck", async () => {
    const res = await book({ stopKey, pickupDate: tomorrow(), vehicles: [{ truckId: smallTruckId, loads: whole("E", "F") }] });
    assert.equal(res.status, 409);
    assert.ok((await res.json()).error.includes(smallTruckName));
    assert.notEqual(await courierOf("E"), "Local");
  });

  it("6. a junior's booking leaves pending approvals on the order", async () => {
    const res = await book({ stopKey, pickupDate: tomorrow(), vehicles: [{ truckId, loads: whole("G") }] }, juniorToken);
    assert.equal(res.status, 201, await res.clone().text());
    tripIds.push((await res.json()).trip.id);
    const pending = (await getPendingApprovalsMap([ids.G])).get(ids.G);
    assert.ok(pending && pending.count >= 3, `expected courier, date and booking approvals, got ${pending?.count}`);
    const kinds: any[] = await db.$queryRawUnsafe(
      `SELECT "kind", "field" FROM "LogisticsChangeApproval" WHERE "orderId" = $1 AND "status" = 'PENDING'`,
      ids.G
    );
    assert.ok(kinds.some((k) => k.kind === "FIELD" && k.field === "courierPartner"));
    assert.ok(kinds.some((k) => k.kind === "PICKUP_PLAN" && k.field === "plannedPickupDate"));
    assert.ok(kinds.some((k) => k.kind === "ACTION"));
  });

  it("7. reschedule moves both orders' planned date and counts a reschedule", async () => {
    const date = inDays(3);
    const res = await tripPatch(
      new NextRequest(`${base}/${trip1}`, { method: "PATCH", body: JSON.stringify({ pickupDate: date }), headers: auth() }),
      { params: Promise.resolve({ id: trip1 }) }
    );
    assert.equal(res.status, 200, await res.clone().text());
    const want = new Date(`${date}T00:00:00+05:30`).toISOString();
    assert.equal((await res.json()).trip.pickupDate, want);
    const plans = await getPickupPlansMap([ids.A, ids.B]);
    for (const id of [ids.A, ids.B]) {
      assert.equal(plans.get(id)?.plannedPickupDate, want);
      assert.equal(plans.get(id)?.rescheduleCount, 1);
    }
  });

  it("8. cancel clears the planned dates, returns orders to the planner, lists the trip as cancelled", async () => {
    const res = await tripCancel(new NextRequest(`${base}/${trip1}/cancel`, { method: "POST", headers: auth() }), {
      params: Promise.resolve({ id: trip1 }),
    });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal((await res.json()).trip.status, "CANCELLED");
    const plans = await getPickupPlansMap([ids.A, ids.B]);
    assert.equal(plans.has(ids.A), false);
    assert.equal(plans.has(ids.B), false);
    assert.equal(await courierOf("A"), "Local");

    const session = await getSessionUser(new NextRequest(base, { headers: auth() }));
    const stop = await getStopPlan(session!, stopKey);
    const row = stop!.orders.find((o) => o.id === ids.A);
    assert.ok(row && row.defaultSelected, "order A is back in the planner and selected by default");

    const list = await tripsGet(new NextRequest(`${base}?filter=cancelled`, { headers: auth() }));
    assert.equal(list.status, 200);
    assert.ok((await list.json()).trips.some((t: any) => t.id === trip1));

    const again = await tripCancel(new NextRequest(`${base}/${trip1}/cancel`, { method: "POST", headers: auth() }), {
      params: Promise.resolve({ id: trip1 }),
    });
    assert.equal(again.status, 409);
  });

  it("9. a mixed-size split order books with its box makeup stored per vehicle", async () => {
    const res = await book({
      stopKey,
      pickupDate: tomorrow(),
      vehicles: [
        { truckId, loads: [{ orderId: ids.H, boxes: 16, boxGroups: [{ cbmPerBox: 0.5, count: 6 }, { cbmPerBox: 0.1, count: 10 }] }] },
        { truckId, loads: [{ orderId: ids.H, boxes: 4, boxGroups: [{ cbmPerBox: 0.5, count: 4 }] }] },
      ],
    });
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();
    tripIds.push(trip.id);
    assert.equal(trip.vehicles.length, 2);
    const parts = trip.vehicles.map((v: any) => v.orders.find((o: any) => o.orderId === ids.H));
    assert.deepEqual(parts.map((p: any) => p.boxes).sort((x: number, y: number) => x - y), [4, 16]);
    const sixteen = parts.find((p: any) => p.boxes === 16);
    assert.deepEqual(sixteen.boxGroups, [{ cbmPerBox: 0.5, count: 6 }, { cbmPerBox: 0.1, count: 10 }]);
    assert.equal(await courierOf("H"), "Local");
    assert.ok((await getPickupPlansMap([ids.H])).has(ids.H));
  });

  it("10. splitting an order that fits whole on a truck -> 409 naming its RO", async () => {
    const before = (await tripRows()).length;
    const res = await book({
      stopKey,
      pickupDate: tomorrow(),
      vehicles: [
        { truckId, loads: [{ orderId: ids.E, boxes: 1, boxGroups: [{ cbmPerBox: 0.06, count: 1 }] }] },
        { truckId, loads: [{ orderId: ids.E, boxes: 1, boxGroups: [{ cbmPerBox: 0.06, count: 1 }] }] },
      ],
    });
    assert.equal(res.status, 409);
    assert.ok((await res.json()).error.includes(ro("E")));
    assert.equal((await tripRows()).length, before);
  });
});
