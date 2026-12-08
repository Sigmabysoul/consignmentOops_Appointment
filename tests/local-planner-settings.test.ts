/**
 * Local planner settings: pure validation (no DB) and the settings / presets API (needs Postgres).
 * The two describe blocks are independent so the pure block runs without a database.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { createSession } from "../src/lib/auth";
import { validatePlannerInput, PlannerValidationError, ensureLocalPlannerTables, getPlannerConfig, savePlannerConfig } from "../src/lib/local-planner-storage";
import { GET as settingsGet, POST as settingsPost } from "../src/app/api/local-planner/settings/route";
import { GET as overviewGet } from "../src/app/api/local-planner/overview/route";
import { GET as planGet } from "../src/app/api/local-planner/plan/route";
import { GET as presetsGet } from "../src/app/api/local-planner/presets/route";

describe("local planner settings: pure validation", () => {
  const bad = (input: Parameters<typeof validatePlannerInput>[0]) =>
    assert.throws(() => validatePlannerInput(input), PlannerValidationError);

  it("accepts a valid config and the boundaries", () => {
    validatePlannerInput({
      settings: { loadBufferPct: 0, overloadPct: 10, localPresetIds: ["a"] },
      trucks: [{ name: "Tata Ace", capacityCbm: 6 }, { name: "Big", capacityCbm: 200 }],
      rates: [{ stopKey: "k", truckId: "t", ratePerTrip: 0 }],
    });
    validatePlannerInput({ settings: { loadBufferPct: 50 } });
    validatePlannerInput({});
  });
  it("rejects an empty truck name", () => {
    bad({ trucks: [{ name: "   ", capacityCbm: 6 }] });
  });
  it("rejects capacity <= 0 or > 200", () => {
    bad({ trucks: [{ name: "A", capacityCbm: 0 }] });
    bad({ trucks: [{ name: "A", capacityCbm: -1 }] });
    bad({ trucks: [{ name: "A", capacityCbm: 200.5 }] });
    bad({ trucks: [{ name: "A", capacityCbm: NaN }] });
  });
  it("rejects a negative rate", () => {
    bad({ rates: [{ stopKey: "k", truckId: "t", ratePerTrip: -1 }] });
  });
  it("rejects buffer outside 0-50 and allowance outside 0-10", () => {
    bad({ settings: { loadBufferPct: -1 } });
    bad({ settings: { loadBufferPct: 51 } });
    bad({ settings: { overloadPct: -0.5 } });
    bad({ settings: { overloadPct: 10.5 } });
  });
});

describe("local planner settings: API (needs Postgres)", () => {
  let token = "";
  let plainToken = "";
  let plainUserId = "";
  let editorUserId = "";
  let presetId = "";
  const createdTruckIds: string[] = [];
  let hadSettings = false;
  let originalSettings: any = null;
  const stamp = Date.now();
  const auth = (t = token) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });
  const url = "http://localhost:3001/api/local-planner/settings";
  const post = (body: unknown, t = token) =>
    settingsPost(new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers: auth(t) }));
  const get = async () => (await settingsGet(new NextRequest(url, { headers: auth() }))).json();

  before(async () => {
    await ensureLocalPlannerTables();
    const rows: any[] = await db.$queryRawUnsafe(`SELECT * FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    hadSettings = rows.length > 0;
    originalSettings = rows[0] ?? null;

    const platform = await db.platform.findFirst();
    assert(platform, "a platform must exist");
    const editor = await db.user.create({
      data: {
        username: `test-lp-editor-${stamp}`,
        name: "LP editor",
        passwordHash: "x",
        globalPermissions: ["settings.couriers"],
        permissions: { create: [{ channel: platform.code, actions: ["order.view", "logistics.desk"] }] },
      },
    });
    editorUserId = editor.id;
    token = await createSession(editor.id);
    const user = await db.user.create({
      data: {
        username: `test-lp-plain-${stamp}`,
        name: "LP plain",
        passwordHash: "x",
        globalPermissions: [],
        permissions: { create: [{ channel: platform.code, actions: ["order.view", "logistics.desk"] }] },
      },
    });
    plainUserId = user.id;
    plainToken = await createSession(user.id);

    const preset = await db.clientPreset.create({
      data: { code: `TEST-LP-${stamp}`, name: `Test LP Warehouse ${stamp}`, channel: platform.code, city: "Testville", address: "1 Test Road", isActive: true },
    });
    presetId = preset.id;
  });

  after(async () => {
    if (createdTruckIds.length) {
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "truckId" = ANY($1::text[])`, createdTruckIds);
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerTruck" WHERE "id" = ANY($1::text[])`, createdTruckIds);
    }
    await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "stopKey" = $1`, `test-stop-${stamp}`);
    if (hadSettings && originalSettings) {
      await db.$executeRawUnsafe(
        `UPDATE "LocalPlannerSettings" SET "localPresetIds" = $2::text[], "loadBufferPct" = $3, "overloadPct" = $4 WHERE "id" = $1`,
        "default",
        originalSettings.localPresetIds,
        originalSettings.loadBufferPct,
        originalSettings.overloadPct
      );
    } else {
      await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    }
    if (presetId) await db.clientPreset.deleteMany({ where: { id: presetId } });
    if (plainUserId) await db.user.deleteMany({ where: { id: plainUserId } });
    if (editorUserId) await db.user.deleteMany({ where: { id: editorUserId } });
  });

  it("1. GET returns the default tolerances 15 / 2 when nothing is saved", async () => {
    await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerSettings" WHERE "id" = 'default'`); // restored in after
    const { config, canEdit } = await get();
    assert.equal(config.settings.loadBufferPct, 15);
    assert.equal(config.settings.overloadPct, 2);
    assert.equal(canEdit, true);
  });

  it("2. POST a truck + rate, GET returns them", async () => {
    let res = await post({ trucks: [{ name: `Tata Ace ${stamp}`, capacityCbm: 6 }] });
    assert.equal(res.status, 200);
    const truck = (await res.json()).config.trucks.find((t: any) => t.name === `Tata Ace ${stamp}`);
    assert.ok(truck);
    createdTruckIds.push(truck.id);
    assert.equal(truck.capacityCbm, 6);
    assert.equal(truck.isActive, true);

    const existing = (await get()).config.rates.filter((r: any) => r.truckId !== truck.id);
    res = await post({ rates: [...existing, { stopKey: `test-stop-${stamp}`, truckId: truck.id, ratePerTrip: 1500 }] });
    assert.equal(res.status, 200);
    const { config } = await get();
    assert.ok(config.trucks.some((t: any) => t.id === truck.id));
    assert.deepEqual(config.rates.find((r: any) => r.truckId === truck.id), { stopKey: `test-stop-${stamp}`, truckId: truck.id, ratePerTrip: 1500 });
  });

  it("3. settings update and truck deactivation persist", async () => {
    const id = createdTruckIds[0];
    const res = await post({
      settings: { loadBufferPct: 20, overloadPct: 3, localPresetIds: [presetId] },
      trucks: [{ id, name: `Tata Ace ${stamp}`, capacityCbm: 7, isActive: false }],
    });
    assert.equal(res.status, 200);
    const { config } = await get();
    assert.equal(config.settings.loadBufferPct, 20);
    assert.equal(config.settings.overloadPct, 3);
    assert.deepEqual(config.settings.localPresetIds, [presetId]);
    const t = config.trucks.find((x: any) => x.id === id);
    assert.equal(t.capacityCbm, 7);
    assert.equal(t.isActive, false);
  });

  it("4. capacity 0 -> 400", async () => {
    const res = await post({ trucks: [{ name: "Bad", capacityCbm: 0 }] });
    assert.equal(res.status, 400);
    assert.ok((await res.json()).error);
  });

  it("5. a user without settings.couriers can read but not write", async () => {
    const res = await post({ settings: { loadBufferPct: 10 } }, plainToken);
    assert.equal(res.status, 403);
    const read = await settingsGet(new NextRequest(url, { headers: auth(plainToken) }));
    assert.equal(read.status, 200);
    assert.equal((await read.json()).canEdit, false);
  });

  it("6. no session -> 401", async () => {
    const res = await settingsGet(new NextRequest(url));
    assert.equal(res.status, 401);
  });

  it("7. presets GET lists an active preset", async () => {
    const res = await presetsGet(new NextRequest("http://localhost:3001/api/local-planner/presets", { headers: auth() }));
    assert.equal(res.status, 200);
    const { presets } = await res.json();
    assert.ok(presets.some((p: any) => p.id === presetId && p.city === "Testville"));
  });
});

describe("local planner plan API (needs Postgres)", () => {
  const stamp = Date.now();
  let userId = "";
  let token = "";
  let presetId = "";
  let truckId = "";
  let stopKey = "";
  let channel = "";
  const orderIds: string[] = [];
  let sizedA = "";
  let sizedB = "";
  let unsized = "";
  let foreign = "";
  let original: Awaited<ReturnType<typeof getPlannerConfig>>["settings"] | null = null;
  let hadSettings = false;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const getPlan = (query: string) =>
    planGet(new NextRequest(`http://localhost:3001/api/local-planner/plan?${query}`, { headers: auth() }));

  const packedOrder = (roPoNumber: string, extra: Record<string, unknown>) =>
    db.consignmentOrder.create({
      data: { channel, roPoNumber, status: "Packed", boxesPacked: true, ...extra } as any,
    });

  before(async () => {
    await ensureLocalPlannerTables();
    const rows: any[] = await db.$queryRawUnsafe(`SELECT 1 FROM "LocalPlannerSettings" WHERE "id" = 'default'`);
    hadSettings = rows.length > 0;
    original = (await getPlannerConfig()).settings;

    const platform = await db.platform.findFirst();
    assert(platform, "a platform must exist");
    channel = platform.code;
    const user = await db.user.create({
      data: {
        username: `test-lp-plan-${stamp}`,
        name: "LP plan",
        passwordHash: "x",
        globalPermissions: [],
        permissions: { create: [{ channel, actions: ["order.view", "logistics.desk", "courier.book"] }] },
      },
    });
    userId = user.id;
    token = await createSession(user.id);

    const preset = await db.clientPreset.create({
      data: { code: `TEST-LPP-${stamp}`, name: `Test LPP Warehouse ${stamp}`, channel, city: "Testville", address: `${stamp} Plan Road`, isActive: true },
    });
    presetId = preset.id;
    stopKey = `addr:${stamp} plan road`;

    const saved = await savePlannerConfig(
      { settings: { localPresetIds: [presetId], loadBufferPct: 15, overloadPct: 2 }, trucks: [{ name: `LPP Truck ${stamp}`, capacityCbm: 6 }] },
      "test"
    );
    truckId = saved.trucks.find((t) => t.name === `LPP Truck ${stamp}`)!.id;
    await savePlannerConfig({ rates: [...saved.rates, { stopKey, truckId, ratePerTrip: 1500 }] }, "test");

    const box = { boxCount: 2, lengthCm: 50, widthCm: 40, heightCm: 30 }; // 0.12 CBM
    const a = await packedOrder(`LPP-A-${stamp}`, { clientId: presetId, items: { create: [box] } });
    const b = await packedOrder(`LPP-B-${stamp}`, { clientId: presetId, items: { create: [box] } });
    const c = await packedOrder(`LPP-C-${stamp}`, { clientId: presetId, items: { create: [{ boxCount: 1 }] } });
    const d = await packedOrder(`LPP-D-${stamp}`, { warehouseName: `Elsewhere ${stamp}`, items: { create: [box] } });
    sizedA = a.id; sizedB = b.id; unsized = c.id; foreign = d.id;
    orderIds.push(a.id, b.id, c.id, d.id);
  });

  after(async () => {
    if (orderIds.length) {
      await db.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await db.consignmentOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
    await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate" WHERE "stopKey" = $1`, stopKey);
    if (truckId) await db.$executeRawUnsafe(`DELETE FROM "LocalPlannerTruck" WHERE "id" = $1`, truckId);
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
  });

  it("1. plan returns both sized orders on one vehicle, the unsized one under needsSizes, not the foreign one", async () => {
    const res = await getPlan(`stop=${encodeURIComponent(stopKey)}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const ids = body.orders.map((o: any) => o.id);
    assert.ok(ids.includes(sizedA) && ids.includes(sizedB));
    assert.ok(!ids.includes(foreign) && !ids.includes(unsized));
    assert.deepEqual(body.needsSizes.map((o: any) => o.id), [unsized]);
    assert.equal(body.plan.best.vehicles.length, 1);
    assert.equal(body.orders.find((o: any) => o.id === sizedA).cbm, 0.12);
  });

  it("2. explicit orders limit the plan; ids outside the stop are ignored", async () => {
    const res = await getPlan(`stop=${encodeURIComponent(stopKey)}&orders=${sizedA},${foreign},${unsized}`);
    const body = await res.json();
    const loads = body.plan.best.vehicles.flatMap((v: any) => v.loads.map((l: any) => l.orderId));
    assert.deepEqual(loads, [sizedA]);
  });

  it("3. unknown stop -> 404, no session -> 401", async () => {
    assert.equal((await getPlan("stop=nope")).status, 404);
    const res = await planGet(new NextRequest("http://localhost:3001/api/local-planner/plan?stop=x"));
    assert.equal(res.status, 401);
  });

  it("4. overview lists the stop with counts", async () => {
    const res = await overviewGet(new NextRequest("http://localhost:3001/api/local-planner/overview", { headers: auth() }));
    assert.equal(res.status, 200);
    const stop = (await res.json()).stops.find((s: any) => s.stopKey === stopKey);
    assert.ok(stop);
    assert.equal(stop.orderCount, 3);
    assert.equal(stop.needsSizesCount, 1);
    assert.equal(stop.totalCbm, 0.24);
  });
});
