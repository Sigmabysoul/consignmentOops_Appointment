/**
 * Local planner: the booking desk's gates apply to the planner too (needs Postgres).
 *   - "Book couriers" (courier.book) per platform, like PUT /api/orders/[id]/pickup-plan;
 *   - no Local trip for an order live with Delhivery / Shiprocket (no double booking);
 *   - R13: a senior rejecting a junior's planner booking takes the order off that trip;
 *   - other screens change a trip order's date or courier the normal way and the trip follows
 *     (a one-order trip moves with the date; otherwise the order leaves the trip);
 *   - an order on a platform the user can't see never shows up and can't be booked; no past dates.
 * Run: npx tsx --test tests/local-planner-gates.test.ts (with DATABASE_URL pointing at a test database).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { createSession, getSessionUser } from "../src/lib/auth";
import { FORBIDDEN_PLATFORM } from "../src/lib/permissions";
import { ensureLocalPlannerTables, getPlannerConfig, savePlannerConfig } from "../src/lib/local-planner-storage";
import { getActiveTripsMap } from "../src/lib/local-trips";
import { getPickupPlansMap } from "../src/lib/pickup-plan";
import { rejectChange } from "../src/lib/change-approvals";
import { getStopPlan } from "../src/lib/local-planner-service";
import { GET as planGet } from "../src/app/api/local-planner/plan/route";
import { GET as tripsGet, POST as tripsPost } from "../src/app/api/local-planner/trips/route";
import { PATCH as tripPatch } from "../src/app/api/local-planner/trips/[id]/route";
import { POST as tripCancel } from "../src/app/api/local-planner/trips/[id]/cancel/route";
import { GET as overviewGet } from "../src/app/api/local-planner/overview/route";
import { PUT as pickupPlanPut } from "../src/app/api/orders/[id]/pickup-plan/route";
import { PATCH as orderPatch } from "../src/app/api/orders/[id]/route";
import { getSelectableCouriersForChannel, isLocalCourier } from "../src/lib/courier-defaults";
import { formatDateInputValue } from "../src/lib/date-utils";

describe("local planner gates (needs Postgres)", () => {
  const stamp = Date.now();
  const base = "http://localhost:3001/api/local-planner/trips";
  let channel = "";
  const userIds: string[] = [];
  const tokens: Record<string, string> = {};
  let presetId = "";
  let stopKey = "";
  let truckId = "";
  const ids: Record<string, string> = {};
  const orderIds: string[] = [];
  let original: Awaited<ReturnType<typeof getPlannerConfig>>["settings"] | null = null;
  let hadSettings = false;
  const ro = (k: string) => `LPG-${k}-${stamp}`;
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}`, "Content-Type": "application/json" });
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const book = (who: string, keys: string[]) =>
    tripsPost(
      new NextRequest(base, {
        method: "POST",
        headers: auth(who),
        body: JSON.stringify({ stopKey, pickupDate: inDays(1), vehicles: [{ truckId, loads: keys.map((k) => ({ orderId: ids[k], boxes: null })) }] }),
      })
    );
  const plan = async (who: string) =>
    (await planGet(new NextRequest(`http://localhost:3001/api/local-planner/plan?stop=${encodeURIComponent(stopKey)}`, { headers: auth(who) }))).json();
  const tripCount = async () =>
    Number(((await db.$queryRawUnsafe(`SELECT COUNT(*)::int AS "n" FROM "LocalTrip" WHERE "stopKey" = $1`, stopKey)) as any[])[0].n);

  const makeUser = async (who: string, actions: string[], globals: string[] = [], channels: string[] = [channel]) => {
    const u = await db.user.create({
      data: {
        username: `test-lpg-${who}-${stamp}`,
        name: `LPG ${who}`,
        passwordHash: "x",
        globalPermissions: globals,
        permissions: { create: channels.map((c) => ({ channel: c, actions })) },
      },
    });
    userIds.push(u.id);
    tokens[who] = await createSession(u.id);
    return u;
  };

  before(async () => {
    await ensureLocalPlannerTables();
    const rows: any[] = await db.$queryRawUnsafe(`SELECT 1 FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    hadSettings = rows.length > 0;
    original = (await getPlannerConfig()).settings;

    const platform = await db.platform.findFirst();
    assert(platform, "a platform must exist");
    channel = platform.code;

    await makeUser("desk", ["order.view", "logistics.desk"]);
    await makeUser("booker", ["order.view", "logistics.desk", "courier.book"]);
    await makeUser("junior", ["order.view", "logistics.desk", "courier.book"], ["logistics.junior"]);

    const preset = await db.clientPreset.create({
      data: { code: `TEST-LPG-${stamp}`, name: `Test LPG Warehouse ${stamp}`, channel, city: "Testville", address: `${stamp} Gate Road`, isActive: true },
    });
    presetId = preset.id;
    stopKey = `addr:${stamp} gate road`;

    const saved = await savePlannerConfig(
      {
        settings: { localPresetIds: [...(original?.localPresetIds ?? []), presetId], loadBufferPct: 15, overloadPct: 2 },
        trucks: [{ name: `LPG Truck ${stamp}`, capacityCbm: 6 }],
      },
      "test"
    );
    truckId = saved.trucks.find((t) => t.name === `LPG Truck ${stamp}`)!.id;
    await savePlannerConfig({ rates: [...saved.rates, { stopKey, truckId, ratePerTrip: 1500 }] }, "test");

    const box = { boxCount: 2, lengthCm: 50, widthCm: 40, heightCm: 30 }; // 0.12 CBM
    const create = async (k: string, extra: Record<string, unknown> = {}) => {
      const o = await db.consignmentOrder.create({
        data: { channel, roPoNumber: ro(k), status: "Packed", boxesPacked: true, clientId: presetId, items: { create: [box] }, ...extra } as any,
      });
      ids[k] = o.id;
      orderIds.push(o.id);
    };
    for (const k of ["P1", "P2", "J1", "J2", "J3", "K1", "M1", "S1", "S2"]) await create(k);
    await create("DL", { customData: { delhivery: { lrn: `LR-${stamp}` } } });
    // Same warehouse, but a platform no test user holds.
    await create("HID", { channel: `LPGHIDE${stamp}` });
  });

  after(async () => {
    const trips: any[] = await db.$queryRawUnsafe(`SELECT "id" FROM "LocalTrip" WHERE "stopKey" = $1`, stopKey);
    const tids = trips.map((t) => t.id as string);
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
    if (truckId) {
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "truckId" = $1`, truckId);
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerTruck" WHERE "id" = $1`, truckId);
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
    if (userIds.length) await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("1a. a desk-only user sees the orders unticked and disabled, and gets 403 on book", async () => {
    const body = await plan("desk");
    const row = body.orders.find((o: any) => o.id === ids.P1);
    assert.ok(row, "the order is listed");
    assert.equal(row.canBook, false);
    assert.equal(row.defaultSelected, false);
    assert.ok(row.blockedReason);
    assert.equal(body.plan.best, null, "nothing is planned for orders the user can't book");

    const before = await tripCount();
    const res = await book("desk", ["P1"]);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, FORBIDDEN_PLATFORM);
    assert.equal(await tripCount(), before);
    assert.equal((await getActiveTripsMap([ids.P1])).size, 0);
  });

  it("1b. a desk-only user cannot cancel a trip booked by someone with courier.book", async () => {
    const res = await book("booker", ["P2"]);
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();
    const cancel = await tripCancel(new NextRequest(`${base}/${trip.id}/cancel`, { method: "POST", headers: auth("desk") }), {
      params: Promise.resolve({ id: trip.id }),
    });
    assert.equal(cancel.status, 403);
    assert.equal((await getActiveTripsMap([ids.P2])).get(ids.P2)?.id, trip.id);
    const session = await getSessionUser(new NextRequest(base, { headers: auth("booker") }));
    assert.ok(!(await getStopPlan(session!, stopKey))!.orders.some((o) => o.id === ids.P2), "the booked order left the planner");
  });

  it("2. an order live with Delhivery is unticked, disabled, left out of the counts and refused with 409", async () => {
    const body = await plan("booker");
    const row = body.orders.find((o: any) => o.id === ids.DL);
    assert.ok(row, "the order is listed");
    assert.equal(row.canBook, false);
    assert.equal(row.defaultSelected, false);
    assert.ok(String(row.blockedReason).startsWith("Booked with Delhivery"), row.blockedReason);

    const ov = await overviewGet(new NextRequest("http://localhost:3001/api/local-planner/overview", { headers: auth("booker") }));
    const stop = (await ov.json()).stops.find((s: any) => s.stopKey === stopKey);
    const ticked = body.orders.filter((o: any) => o.defaultSelected).length;
    assert.equal(stop.unplannedCount, ticked, "the sidebar / overview count only counts bookable orders");

    const before = await tripCount();
    const res = await book("booker", ["DL"]);
    assert.equal(res.status, 409);
    assert.ok((await res.json()).error.includes("already booked with Delhivery One"));
    assert.equal(await tripCount(), before);
    assert.notEqual((await db.consignmentOrder.findUnique({ where: { id: ids.DL } }))!.courierPartner, "Local");
  });
  const senior = { id: "lpg-senior", name: "LPG senior" };
  const pendingOf = async (k: string) =>
    db.$queryRawUnsafe<any[]>(
      `SELECT "id", "kind", "field", "label" FROM "LogisticsChangeApproval" WHERE "orderId" = $1 AND "status" = 'PENDING'`,
      ids[k]
    );
  const tripStatus = async (tripId: string) =>
    ((await db.$queryRawUnsafe(`SELECT "status" FROM "LocalTrip" WHERE "id" = $1`, tripId)) as any[])[0]?.status;

  it("3a. junior books, senior rejects the planned date -> order off the trip, trip cancelled, back in planner defaults", async () => {
    const res = await book("junior", ["J1"]);
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();
    const entry = (await pendingOf("J1")).find((e) => e.kind === "PICKUP_PLAN");
    assert.ok(entry, "the booking left a pending planned-date entry");

    const result = await rejectChange(entry.id, senior, [channel]);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.reverted, true);
    assert.deepEqual(result.removedFromTrips, [`T-${trip.number}`]);

    assert.equal((await getActiveTripsMap([ids.J1])).size, 0, "not on any active trip");
    assert.equal(await tripStatus(trip.id), "CANCELLED", "a trip with no order left is cancelled");
    assert.equal((await getPickupPlansMap([ids.J1])).has(ids.J1), false);
    const session = await getSessionUser(new NextRequest(base, { headers: auth("booker") }));
    const row = (await getStopPlan(session!, stopKey))!.orders.find((o) => o.id === ids.J1);
    assert.ok(row && row.defaultSelected, "back in the planner, ticked by default");
  });

  it("3b. rejecting the booking action / courier change of one order keeps the trip for the others until empty", async () => {
    const res = await book("junior", ["J2", "J3"]);
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();

    const action = (await pendingOf("J2")).find((e) => e.kind === "ACTION" && e.label === "Local trip booked");
    assert.ok(action);
    const r1 = await rejectChange(action.id, senior, [channel]);
    assert.equal(r1.ok, true, r1.error);
    assert.deepEqual(r1.removedFromTrips, [`T-${trip.number}`]);
    assert.equal((await getActiveTripsMap([ids.J2])).size, 0);
    assert.equal((await getActiveTripsMap([ids.J3])).get(ids.J3)?.id, trip.id);
    assert.equal(await tripStatus(trip.id), "BOOKED");
    assert.equal((await getPickupPlansMap([ids.J2])).has(ids.J2), false, "the trip's date left with the trip");

    const courier = (await pendingOf("J3")).find((e) => e.kind === "FIELD" && e.field === "courierPartner");
    assert.ok(courier);
    const r2 = await rejectChange(courier.id, senior, [channel]);
    assert.equal(r2.ok, true, r2.error);
    assert.equal(r2.reverted, true);
    assert.notEqual((await db.consignmentOrder.findUnique({ where: { id: ids.J3 } }))!.courierPartner, "Local");
    assert.equal((await getActiveTripsMap([ids.J3])).size, 0);
    assert.equal(await tripStatus(trip.id), "CANCELLED");
  });
  const putPlan = (k: string, plannedPickupDate: string | null) =>
    pickupPlanPut(
      new NextRequest(`http://localhost:3001/api/orders/${ids[k]}/pickup-plan`, {
        method: "PUT",
        headers: auth("booker"),
        body: JSON.stringify({ plannedPickupDate }),
      }),
      { params: Promise.resolve({ id: ids[k] }) }
    );
  const patchCourier = (k: string, courierPartner: string | null) =>
    orderPatch(
      new NextRequest(`http://localhost:3001/api/orders/${ids[k]}`, { method: "PATCH", headers: auth("booker"), body: JSON.stringify({ courierPartner }) }),
      { params: Promise.resolve({ id: ids[k] }) }
    );
  const tripDay = async (tripId: string) =>
    new Date(((await db.$queryRawUnsafe(`SELECT "pickupDate" FROM "LocalTrip" WHERE "id" = $1`, tripId)) as any[])[0].pickupDate).getTime();

  it("4a. the only order on a trip: a new pickup date moves the whole trip; a courier change takes it off", async () => {
    // K1 stays booked for the later tests
    assert.equal((await book("booker", ["K1"])).status, 201);
    const res = await book("booker", ["M1"]);
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();

    const put = await putPlan("M1", inDays(5));
    assert.equal(put.status, 200, await put.clone().text());
    assert.match(String((await put.json()).tripNote), new RegExp(`T-${trip.number}`));
    const planned = (await getPickupPlansMap([ids.M1])).get(ids.M1)!.plannedPickupDate;
    assert.equal(await tripDay(trip.id), new Date(planned).getTime(), "trip and order moved together");
    assert.equal((await getActiveTripsMap([ids.M1])).get(ids.M1)?.id, trip.id, "still on the trip");

    const other = getSelectableCouriersForChannel(channel).find((c) => !isLocalCourier(c))!;
    const patch = await patchCourier("M1", other);
    assert.equal(patch.status, 200, await patch.clone().text());
    assert.ok(((await patch.json()).warnings || []).some((w: string) => w.includes(`T-${trip.number}`)));
    assert.equal((await getActiveTripsMap([ids.M1])).size, 0);
    assert.equal(await tripStatus(trip.id), "CANCELLED", "no order left on it");
    assert.equal((await getPickupPlansMap([ids.M1])).get(ids.M1)?.plannedPickupDate?.valueOf(), planned.valueOf(), "the date stays");
  });

  it("4b. a trip with other orders: a new date takes just that order off; the trip keeps its day", async () => {
    const res = await book("booker", ["S1", "S2"]);
    assert.equal(res.status, 201, await res.clone().text());
    const { trip } = await res.json();
    const dayBefore = await tripDay(trip.id);

    const put = await putPlan("S1", inDays(6));
    assert.equal(put.status, 200, await put.clone().text());
    assert.match(String((await put.json()).tripNote), /Taken off local trip/);
    assert.equal((await getActiveTripsMap([ids.S1])).size, 0);
    assert.equal((await getActiveTripsMap([ids.S2])).get(ids.S2)?.id, trip.id);
    assert.equal(await tripStatus(trip.id), "BOOKED");
    assert.equal(await tripDay(trip.id), dayBefore);
    assert.equal(
      formatDateInputValue((await getPickupPlansMap([ids.S1])).get(ids.S1)!.plannedPickupDate),
      inDays(6)
    );
  });
  it("7b. an order on a platform the user can't see is not in the overview or plan and can't be booked", async () => {
    const body = await plan("booker");
    assert.ok(!body.orders.some((o: any) => o.id === ids.HID));
    assert.ok(!body.needsSizes.some((o: any) => o.id === ids.HID));
    const ov = await overviewGet(new NextRequest("http://localhost:3001/api/local-planner/overview", { headers: auth("booker") }));
    const stop = (await ov.json()).stops.find((s: any) => s.stopKey === stopKey);
    assert.equal(stop.orderCount, body.orders.length + body.needsSizes.length);

    const before = await tripCount();
    const res = await book("booker", ["HID"]);
    assert.ok(res.status === 403 || res.status === 409, `got ${res.status}`);
    assert.equal(await tripCount(), before);
    assert.equal((await getActiveTripsMap([ids.HID])).size, 0);
  });

  it("7c. booking or rescheduling to a date before today (IST) -> 400", async () => {
    const yesterday = inDays(-1);
    const res = await tripsPost(
      new NextRequest(base, {
        method: "POST",
        headers: auth("booker"),
        body: JSON.stringify({ stopKey, pickupDate: yesterday, vehicles: [{ truckId, loads: [{ orderId: ids.P1, boxes: null }] }] }),
      })
    );
    assert.equal(res.status, 400);
    const trip = (await getActiveTripsMap([ids.K1])).get(ids.K1)!;
    const patch = await tripPatch(
      new NextRequest(`${base}/${trip.id}`, { method: "PATCH", headers: auth("booker"), body: JSON.stringify({ pickupDate: yesterday }) }),
      { params: Promise.resolve({ id: trip.id }) }
    );
    assert.equal(patch.status, 400);
  });

  it("7e. trips lists show the user's trips only, scoped in SQL", async () => {
    const mine = await tripsGet(new NextRequest(`${base}?filter=upcoming`, { headers: auth("booker") }));
    assert.equal(mine.status, 200);
    const trip = (await getActiveTripsMap([ids.K1])).get(ids.K1)!;
    assert.ok((await mine.json()).trips.some((t: any) => t.id === trip.id));
    await makeUser("elsewhere", ["order.view", "logistics.desk", "courier.book"], [], [`LPGOTHER${stamp}`]);
    const theirs = await tripsGet(new NextRequest(`${base}?filter=upcoming`, { headers: auth("elsewhere") }));
    assert.ok(!(await theirs.json()).trips.some((t: any) => t.id === trip.id));
  });
});
