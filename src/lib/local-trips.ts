/**
 * Local planner trips: book, reschedule, cancel (server only).
 *
 * A trip is one stop's pickup on one day with one or more vehicles. Booking writes the trip, its
 * vehicles (truck details and rate copied, so later edits never change a past trip) and the
 * trip-order links, moves each order to courier "Local" and sets its planned pickup date (with the
 * reschedule history) in ONE transaction, together with juniors' "Needs approval" records.
 * Reschedule and cancel likewise change the trip and every order's date atomically.
 *
 * Tables live in local-planner-storage.ts (created on the fly, not in the Prisma schema).
 */
import { randomUUID } from "crypto";
import { db } from "./db";
import type { SessionUser } from "./types";
import { FORBIDDEN_PLATFORM, canBookCourier, channelScopeWhere, channelsWith, isJuniorLogistics } from "./permissions";
import { getChannelAliases } from "./channel-aliases";
import { ensureLocalPlannerTables, getPlannerConfig } from "./local-planner-storage";
import { getStopPlan } from "./local-planner-service";
import { orderToPlannerInput } from "./local-planner-orders";
import { ORDER_LIST_INCLUDE } from "./order-include";
import { applyPlannedPickupDate, ensurePickupPlanTables, parsePlannedPickupInput } from "./pickup-plan";
import { ensureChangeApprovalTable, recordJuniorChanges, type ChangeInput } from "./change-approvals";
import { LOCAL_COURIER_NAME, isSameCourier } from "./courier-defaults";
import { hasInTransitMarker, isClosedOrder } from "./order-filters";
import { localTripRefusal } from "./courier-booking-guards";
import { formatDateInputValue, isSameIstDay, istDayStart } from "./date-utils";
import {
  loadWithBuffer,
  usableCapacity,
  validateAssignment,
  type Load,
  type PlannerTolerances,
  type TruckOption,
} from "../modules/local-planner";

/* ───────────────────────── Types ───────────────────────── */

/** Boxes of one size: `count` boxes of `cbmPerBox` CBM each. */
export interface BoxGroup {
  cbmPerBox: number;
  count: number;
}

export interface BookTripLoad {
  orderId: string;
  /** null = the whole order; otherwise the boxes of a split order on this vehicle (= Σ boxGroups.count). */
  boxes: number | null;
  /** Required when `boxes` is set: which boxes (by size) this vehicle carries. */
  boxGroups?: BoxGroup[];
}

export interface BookTripInput {
  stopKey: string;
  pickupDate: string;
  vehicles: Array<{
    truckId: string;
    vehicleNo?: string;
    driverPhone?: string;
    loads: BookTripLoad[];
  }>;
}

export interface LocalTrip {
  id: string;
  number: number;
  stopKey: string;
  stopLabel: string;
  pickupDate: string;
  status: "BOOKED" | "CANCELLED";
  totalCost: number;
  createdBy: string | null;
  createdAt: string;
  vehicles: Array<{
    id: string;
    truckName: string;
    capacityCbm: number;
    ratePerTrip: number;
    vehicleNo: string | null;
    driverPhone: string | null;
    orders: Array<{ orderId: string; roPoNumber: string; boxes: number | null; boxGroups: BoxGroup[] | null }>;
  }>;
}

export type TripResult = { ok: true; trip: LocalTrip } | { ok: false; status: number; error: string };
export type TripListFilter = "upcoming" | "past" | "cancelled";


const VEHICLE_NO_MAX = 30;
const DRIVER_PHONE_MAX = 40;

/* ───────────────────────── Pure helpers ───────────────────────── */

/** Optional text field: undefined stays undefined, "" / null → null, trimmed, length-capped. */
function optionalText(value: unknown, max: number, label: string): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${label} must be text` };
  const t = value.trim();
  if (t.length > max) return { ok: false, error: `${label} is too long (max ${max} characters)` };
  return { ok: true, value: t || null };
}

/** A trip's pickup date may not be before today (IST). Returns the refusal, or null. Pure. */
export function pastPickupDateError(date: Date, now: Date = new Date()): string | null {
  return date.getTime() < istDayStart(now).getTime() ? "pickupDate can't be before today" : null;
}

/** Shape check of the POST body (400 on failure). Pure. */
export function parseBookTripInput(body: unknown, now: Date = new Date()): { ok: true; input: BookTripInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;
  if (typeof b.stopKey !== "string" || !b.stopKey.trim()) return { ok: false, error: "stopKey is required" };
  const pickup = typeof b.pickupDate === "string" ? parsePlannedPickupInput(b.pickupDate) : null;
  if (typeof b.pickupDate !== "string" || !pickup) {
    return { ok: false, error: "pickupDate must be a valid date (YYYY-MM-DD)" };
  }
  const past = pastPickupDateError(pickup, now);
  if (past) return { ok: false, error: past };
  if (!Array.isArray(b.vehicles) || b.vehicles.length === 0) return { ok: false, error: "At least one vehicle is required" };

  const vehicles: BookTripInput["vehicles"] = [];
  for (const raw of b.vehicles) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Each vehicle must be an object" };
    const v = raw as Record<string, unknown>;
    if (typeof v.truckId !== "string" || !v.truckId.trim()) return { ok: false, error: "Each vehicle needs a truckId" };
    const vehicleNo = optionalText(v.vehicleNo, VEHICLE_NO_MAX, "Vehicle number");
    if (!vehicleNo.ok) return vehicleNo;
    const driverPhone = optionalText(v.driverPhone, DRIVER_PHONE_MAX, "Driver phone");
    if (!driverPhone.ok) return driverPhone;
    if (!Array.isArray(v.loads) || v.loads.length === 0) return { ok: false, error: "Each vehicle needs at least one order" };
    const loads: BookTripLoad[] = [];
    for (const l of v.loads) {
      if (!l || typeof l !== "object") return { ok: false, error: "Each load must be an object" };
      const { orderId, boxes, boxGroups } = l as Record<string, unknown>;
      if (typeof orderId !== "string" || !orderId.trim()) return { ok: false, error: "Each load needs an orderId" };
      if (boxes === null || boxes === undefined) {
        loads.push({ orderId: orderId.trim(), boxes: null });
        continue;
      }
      if (!(typeof boxes === "number" && Number.isInteger(boxes) && boxes >= 1)) {
        return { ok: false, error: "boxes must be a whole number of at least 1, or null for the whole order" };
      }
      if (!Array.isArray(boxGroups) || boxGroups.length === 0) {
        return { ok: false, error: "A split order needs boxGroups ([{ cbmPerBox, count }]) on each vehicle" };
      }
      const groups: BoxGroup[] = [];
      for (const g of boxGroups) {
        const { cbmPerBox, count } = (g && typeof g === "object" ? g : {}) as Record<string, unknown>;
        if (typeof cbmPerBox !== "number" || !Number.isFinite(cbmPerBox) || cbmPerBox <= 0) {
          return { ok: false, error: "Each box group needs a positive cbmPerBox" };
        }
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
          return { ok: false, error: "Each box group needs a whole count of at least 1" };
        }
        groups.push({ cbmPerBox, count });
      }
      const sum = groups.reduce((n, g) => n + g.count, 0);
      if (sum !== boxes) return { ok: false, error: `boxes (${boxes}) must equal the box groups' total (${sum})` };
      loads.push({ orderId: orderId.trim(), boxes, boxGroups: groups });
    }
    vehicles.push({
      truckId: v.truckId.trim(),
      ...(vehicleNo.value ? { vehicleNo: vehicleNo.value } : {}),
      ...(driverPhone.value ? { driverPhone: driverPhone.value } : {}),
      loads,
    });
  }
  return { ok: true, input: { stopKey: b.stopKey.trim(), pickupDate: b.pickupDate.trim(), vehicles } };
}

/** PATCH body for a vehicle's details. Pure. */
export function parseVehiclePatch(
  body: unknown
): { ok: true; patch: { vehicleNo?: string | null; driverPhone?: string | null } } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const vehicleNo = optionalText(b.vehicleNo, VEHICLE_NO_MAX, "Vehicle number");
  if (!vehicleNo.ok) return vehicleNo;
  const driverPhone = optionalText(b.driverPhone, DRIVER_PHONE_MAX, "Driver phone");
  if (!driverPhone.ok) return driverPhone;
  const patch: { vehicleNo?: string | null; driverPhone?: string | null } = {};
  if (vehicleNo.value !== undefined) patch.vehicleNo = vehicleNo.value;
  if (driverPhone.value !== undefined) patch.driverPhone = driverPhone.value;
  return { ok: true, patch };
}

export interface TripOrderInfo {
  roPoNumber: string;
  /** Raw CBM of the whole order. */
  cbm: number;
  /** The order's carton groups, as `orderToPlannerInput` returns them. */
  groups: BoxGroup[];
}

/** Two box sizes are the same when their CBM differs by less than this. */
const CBM_EPS = 1e-6;

/** Merges groups of (nearly) the same box CBM. Pure. */
function mergeGroups(groups: BoxGroup[]): BoxGroup[] {
  const out: BoxGroup[] = [];
  for (const g of groups) {
    const same = out.find((o) => Math.abs(o.cbmPerBox - g.cbmPerBox) < CBM_EPS);
    if (same) same.count += g.count;
    else out.push({ cbmPerBox: g.cbmPerBox, count: g.count });
  }
  return out;
}

export type TripLoad = Load & { boxGroups: BoxGroup[] | null };

/**
 * Turns the requested vehicles into engine loads. Each whole order must be on the trip exactly
 * once; a split order's box groups, across all its vehicles, must add up exactly to its carton
 * groups (sizes matched within CBM_EPS). A split part's CBM is the real CBM of the boxes it
 * carries. Pure.
 */
export function buildTripLoads(
  vehicles: BookTripInput["vehicles"],
  orders: Map<string, TripOrderInfo>
): { ok: true; loads: TripLoad[][]; splitOrderIds: string[] } | { ok: false; error: string } {
  const label = (id: string) => orders.get(id)?.roPoNumber || id;
  const wholeCount = new Map<string, number>();
  const splitGroups = new Map<string, BoxGroup[]>();
  const loads: TripLoad[][] = [];

  for (let vi = 0; vi < vehicles.length; vi++) {
    const seenHere = new Set<string>();
    const list: TripLoad[] = [];
    for (const l of vehicles[vi].loads) {
      const info = orders.get(l.orderId);
      if (!info) return { ok: false, error: `Order ${l.orderId} is not ready for a local pickup at this stop` };
      if (seenHere.has(l.orderId)) return { ok: false, error: `${label(l.orderId)} appears twice on one vehicle` };
      seenHere.add(l.orderId);
      if (l.boxes === null) {
        wholeCount.set(l.orderId, (wholeCount.get(l.orderId) ?? 0) + 1);
        list.push({ loadId: l.orderId, orderId: l.orderId, cbm: info.cbm, boxes: null, boxGroups: null });
      } else {
        const groups = l.boxGroups ?? [];
        const sum = groups.reduce((n, g) => n + g.count, 0);
        if (!groups.length || sum !== l.boxes) {
          return { ok: false, error: `${label(l.orderId)}: the box groups must add up to the ${l.boxes} boxes sent` };
        }
        splitGroups.set(l.orderId, [...(splitGroups.get(l.orderId) ?? []), ...groups]);
        const cbm = groups.reduce((n, g) => n + g.cbmPerBox * g.count, 0);
        list.push({
          loadId: `${l.orderId}#${vi + 1}`,
          orderId: l.orderId,
          cbm,
          boxes: l.boxes,
          boxGroups: groups.map((g) => ({ cbmPerBox: g.cbmPerBox, count: g.count })),
        });
      }
    }
    loads.push(list);
  }

  for (const [id, n] of wholeCount) {
    if (splitGroups.has(id)) return { ok: false, error: `${label(id)} is both whole and split; send it one way only` };
    if (n > 1) return { ok: false, error: `${label(id)} is on more than one vehicle; split it by boxes instead` };
  }
  for (const [id, sent] of splitGroups) {
    const want = mergeGroups(orders.get(id)!.groups);
    const got = mergeGroups(sent);
    const unknown = got.find((g) => !want.some((w) => Math.abs(w.cbmPerBox - g.cbmPerBox) < CBM_EPS));
    if (unknown) return { ok: false, error: `${label(id)} has no boxes of ${unknown.cbmPerBox} CBM` };
    for (const w of want) {
      const n = got.find((g) => Math.abs(g.cbmPerBox - w.cbmPerBox) < CBM_EPS)?.count ?? 0;
      if (n !== w.count) {
        return { ok: false, error: `${label(id)} has ${w.count} boxes of ${w.cbmPerBox} CBM but the vehicles carry ${n}` };
      }
    }
  }
  return { ok: true, loads, splitOrderIds: [...splitGroups.keys()] };
}

/**
 * The planner splits an order only when it is too big for every truck. Returns an error naming
 * the first split order that would fit whole on the largest available truck, else null. Pure.
 */
export function unneededSplitError(
  splitOrderIds: string[],
  orders: Map<string, TripOrderInfo>,
  trucks: TruckOption[],
  tol: PlannerTolerances
): string | null {
  if (!trucks.length) return null;
  const maxUsable = Math.max(...trucks.map((t) => usableCapacity(t.capacityCbm, tol)));
  for (const id of splitOrderIds) {
    const info = orders.get(id);
    if (info && loadWithBuffer(info.cbm, tol) <= maxUsable + 1e-9) {
      return `${info.roPoNumber} fits whole on one truck; book it whole instead of splitting it`;
    }
  }
  return null;
}

/** Unique-key violation from a Prisma raw query (P2010 with Postgres 23505) or a model call (P2002). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown } | null;
  if (!e || typeof e !== "object") return false;
  if (e.code === "P2002") return true;
  if (e.code !== "P2010") return false;
  return e.meta?.code === "23505" || (typeof e.message === "string" && e.message.includes("23505"));
}

/* ───────────────────────── Reads ───────────────────────── */

/** Orders on a BOOKED trip (active links). The planner leaves them out. */
export async function getActiveTripOrderIds(client: any = db): Promise<Set<string>> {
  await ensureLocalPlannerTables(client);
  const rows: any[] = await client.$queryRawUnsafe(
    `SELECT DISTINCT o."orderId"
       FROM "LocalTripOrder" o JOIN "LocalTrip" t ON t."id" = o."tripId"
      WHERE o."active" AND t."status" = 'BOOKED'`
  );
  return new Set(rows.map((r) => r.orderId as string));
}

/** orderId → its active trip, for the given orders. */
export async function getActiveTripsMap(orderIds: string[], client: any = db): Promise<Map<string, { id: string; number: number }>> {
  const map = new Map<string, { id: string; number: number }>();
  if (!orderIds.length) return map;
  await ensureLocalPlannerTables(client);
  const rows: any[] = await client.$queryRawUnsafe(
    `SELECT DISTINCT o."orderId", t."id", t."number"
       FROM "LocalTripOrder" o JOIN "LocalTrip" t ON t."id" = o."tripId"
      WHERE o."active" AND t."status" = 'BOOKED' AND o."orderId" = ANY($1::text[])`,
    orderIds
  );
  for (const r of rows) map.set(r.orderId, { id: r.id, number: Number(r.number) });
  return map;
}

const iso = (v: any): string => new Date(v).toISOString();

/** Loads trips with vehicles and orders. Cancelled trips show their (inactive) links; booked ones only active links. */
async function loadTrips(tripIds: string[], client: any = db): Promise<LocalTrip[]> {
  if (!tripIds.length) return [];
  const trips: any[] = await client.$queryRawUnsafe(
    `SELECT "id", "number", "stopKey", "stopLabel", "pickupDate", "status", "totalCost", "createdBy", "createdAt"
       FROM "LocalTrip" WHERE "id" = ANY($1::text[])`,
    tripIds
  );
  const vehicles: any[] = await client.$queryRawUnsafe(
    `SELECT "id", "tripId", "truckName", "capacityCbm", "ratePerTrip", "vehicleNo", "driverPhone"
       FROM "LocalTripVehicle" WHERE "tripId" = ANY($1::text[]) ORDER BY "tripId", "id"`,
    tripIds
  );
  const links: any[] = await client.$queryRawUnsafe(
    `SELECT o."tripId", o."vehicleId", o."orderId", o."boxes", o."boxGroups", o."active"
       FROM "LocalTripOrder" o WHERE o."tripId" = ANY($1::text[]) ORDER BY o."id"`,
    tripIds
  );
  const orderRows = await client.consignmentOrder.findMany({
    where: { id: { in: Array.from(new Set(links.map((l) => l.orderId as string))) } },
    select: { id: true, roPoNumber: true },
  });
  const roById = new Map<string, string>(orderRows.map((o: any) => [o.id, o.roPoNumber]));
  const byId = new Map(tripIds.map((id, i) => [id, i]));

  return trips
    .map((t): LocalTrip => {
      const status = t.status === "CANCELLED" ? "CANCELLED" : "BOOKED";
      return {
        id: t.id,
        number: Number(t.number),
        stopKey: t.stopKey ?? "",
        stopLabel: t.stopLabel ?? "",
        pickupDate: iso(t.pickupDate),
        status,
        totalCost: Number(t.totalCost) || 0,
        createdBy: t.createdBy ?? null,
        createdAt: iso(t.createdAt),
        vehicles: vehicles
          .filter((v) => v.tripId === t.id)
          .map((v) => ({
            id: v.id,
            truckName: v.truckName ?? "",
            capacityCbm: Number(v.capacityCbm) || 0,
            ratePerTrip: Number(v.ratePerTrip) || 0,
            vehicleNo: v.vehicleNo ?? null,
            driverPhone: v.driverPhone ?? null,
            orders: links
              .filter((l) => l.vehicleId === v.id && (status === "CANCELLED" || l.active))
              .map((l) => ({
                orderId: l.orderId,
                roPoNumber: roById.get(l.orderId) ?? "",
                boxes: l.boxes === null ? null : Number(l.boxes),
                boxGroups: Array.isArray(l.boxGroups) ? (l.boxGroups as BoxGroup[]) : null,
              })),
          })),
      };
    })
    .sort((a, b) => (byId.get(a.id) ?? 0) - (byId.get(b.id) ?? 0));
}

async function loadTrip(tripId: string): Promise<LocalTrip | null> {
  return (await loadTrips([tripId]))[0] ?? null;
}

/** Channel codes (with aliases) the user works on in App 2. */
function scopeChannels(user: SessionUser): Set<string> {
  return new Set(channelsWith(user, "logistics.desk").flatMap((c) => getChannelAliases(c)));
}

/**
 * Trips whose every order is on the user's platforms. Upcoming: BOOKED from today (IST); past:
 * BOOKED before; cancelled. The platform scope is applied in SQL, before the LIMIT, so a page of
 * other platforms' trips never hides older trips of the user's own.
 */
export async function listTrips(user: SessionUser, filter: TripListFilter): Promise<LocalTrip[]> {
  await ensureLocalPlannerTables();
  const allowed = Array.from(scopeChannels(user));
  if (!allowed.length) return [];
  const todayStart = istDayStart();
  // Every order linked to the trip (active or not) must exist and be on one of the user's platforms.
  const scope = `EXISTS (SELECT 1 FROM "LocalTripOrder" o WHERE o."tripId" = t."id")
        AND NOT EXISTS (
          SELECT 1 FROM "LocalTripOrder" o LEFT JOIN "ConsignmentOrder" c ON c."id" = o."orderId"
           WHERE o."tripId" = t."id" AND (c."id" IS NULL OR c."channel" IS NULL OR NOT (c."channel" = ANY($1::text[])))
        )`;
  let sql: string;
  let params: unknown[];
  if (filter === "cancelled") {
    sql = `SELECT t."id" FROM "LocalTrip" t WHERE t."status" = 'CANCELLED' AND ${scope}
            ORDER BY t."pickupDate" DESC, t."number" DESC LIMIT 200`;
    params = [allowed];
  } else if (filter === "past") {
    sql = `SELECT t."id" FROM "LocalTrip" t WHERE t."status" = 'BOOKED' AND t."pickupDate" < $2 AND ${scope}
            ORDER BY t."pickupDate" DESC, t."number" DESC LIMIT 200`;
    params = [allowed, todayStart];
  } else {
    sql = `SELECT t."id" FROM "LocalTrip" t WHERE t."status" = 'BOOKED' AND t."pickupDate" >= $2 AND ${scope}
            ORDER BY t."pickupDate" ASC, t."number" ASC LIMIT 200`;
    params = [allowed, todayStart];
  }
  const rows: any[] = await db.$queryRawUnsafe(sql, ...params);
  return loadTrips(rows.map((r) => r.id as string));
}

/* ───────────────────────── Writes ───────────────────────── */

class TripConflict extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const fail = (status: number, error: string): TripResult => ({ ok: false, status, error });
const actorName = (user: SessionUser) => user.name || user.username;

/** RO numbers for order ids the user may see (falls back to the id). */
async function roLabels(user: SessionUser, orderIds: string[]): Promise<Map<string, string>> {
  const rows = await db.consignmentOrder.findMany({
    where: { AND: [{ id: { in: orderIds } }, channelScopeWhere(user)] },
    select: { id: true, roPoNumber: true },
  });
  const map = new Map<string, string>(orderIds.map((id) => [id, id]));
  for (const r of rows) map.set(r.id, r.roPoNumber);
  return map;
}

export async function bookTrip(user: SessionUser, input: BookTripInput): Promise<TripResult> {
  if (!user.isLogisticsAuthorized) return fail(403, "Forbidden: Access restricted");
  const date = parsePlannedPickupInput(input.pickupDate);
  if (!date) return fail(400, "pickupDate must be a valid date (YYYY-MM-DD)");
  const past = pastPickupDateError(date);
  if (past) return fail(400, past);
  await ensureLocalPlannerTables();

  const allOrderIds = Array.from(new Set(input.vehicles.flatMap((v) => v.loads.map((l) => l.orderId))));
  if (!allOrderIds.length) return fail(400, "At least one order is required");

  // 0. Same platform gate as PUT /api/orders/[id]/pickup-plan: booking needs "Book couriers".
  const gateRows = await db.consignmentOrder.findMany({
    where: { id: { in: allOrderIds } },
    select: { id: true, channel: true, roPoNumber: true, customData: true },
  });
  if (gateRows.some((o) => !canBookCourier(user, o.channel))) return fail(403, FORBIDDEN_PLATFORM);
  // A live Delhivery / Delhivery Enterprise booking: a Local trip would double-book the order.
  for (const o of gateRows) {
    const refusal = localTripRefusal(o.customData as any, o.roPoNumber);
    if (refusal) return fail(409, refusal);
  }

  // 1. Already on an active trip (the planner hides those orders, so check first for a clear message).
  const onTrip = await getActiveTripsMap(allOrderIds);
  if (onTrip.size) {
    const labels = await roLabels(user, [...onTrip.keys()]);
    const [id, t] = [...onTrip.entries()][0];
    return fail(409, `${labels.get(id)} is already on trip T-${t.number}`);
  }

  // 2. Re-load the stop with the user's scope and the booking-desk rules.
  const scope = await getStopPlan(user, input.stopKey, allOrderIds);
  if (!scope) return fail(404, "Unknown stop");
  const inScope = new Map(scope.orders.map((o) => [o.id, o]));
  const missing = allOrderIds.filter((id) => !inScope.has(id));
  if (missing.length) {
    const labels = await roLabels(user, missing);
    const id = missing[0];
    const needsSizes = scope.needsSizes.some((o) => o.id === id);
    return fail(
      409,
      needsSizes
        ? `${labels.get(id)} needs carton sizes before it can go on a trip`
        : `${labels.get(id)} is not ready for a local pickup at this stop`
    );
  }

  // 3. Whole orders once; a split order's box groups add up exactly to its carton groups.
  const orderRows = await db.consignmentOrder.findMany({ where: { id: { in: allOrderIds } }, include: ORDER_LIST_INCLUDE });
  const info = new Map<string, TripOrderInfo>();
  for (const o of orderRows) {
    const p = orderToPlannerInput(o);
    if (!p) continue;
    info.set(o.id, { roPoNumber: o.roPoNumber, cbm: p.cbm, groups: p.boxes });
  }
  const built = buildTripLoads(input.vehicles, info);
  if (!built.ok) return fail(409, built.error);

  // 4. Every truck active with a rate for this stop.
  const config = await getPlannerConfig();
  const available = new Map(scope.trucks.map((t) => [t.truckId, t]));
  const chosen: TruckOption[] = [];
  for (const v of input.vehicles) {
    const truck = available.get(v.truckId);
    if (!truck) {
      const name = config.trucks.find((t) => t.id === v.truckId)?.name ?? v.truckId;
      return fail(409, `${name} is not available for this stop (inactive or no rate)`);
    }
    chosen.push(truck);
  }

  // 5. Split only what no truck can carry whole, then fit with the planner's tolerances.
  const tol: PlannerTolerances = { loadBufferPct: config.settings.loadBufferPct, overloadPct: config.settings.overloadPct };
  const splitError = unneededSplitError(built.splitOrderIds, info, scope.trucks, tol);
  if (splitError) return fail(409, splitError);
  const check = validateAssignment(chosen.map((truck, i) => ({ truck, loads: built.loads[i] })), tol);
  if (!check.ok) return fail(409, check.problems.join("; "));

  const totalCost = chosen.reduce((s, t) => s + t.ratePerTrip, 0);
  const tripId = randomUUID();
  const junior = isJuniorLogistics(user);
  const by = actorName(user);
  const truckNamesByOrder = new Map<string, string[]>();
  input.vehicles.forEach((v, i) => {
    for (const l of v.loads) truckNamesByOrder.set(l.orderId, [...(truckNamesByOrder.get(l.orderId) ?? []), chosen[i].name]);
  });

  // Create-if-missing DDL runs before the transaction.
  await ensurePickupPlanTables();
  if (junior) await ensureChangeApprovalTable();

  try {
    await db.$transaction(
      async (tx: any) => {
        // Lock the orders (stable order, no deadlocks) so two bookings of the same order serialise,
        // then re-check: the partial unique index only covers whole orders, not split ones.
        const locked: any[] = await tx.$queryRawUnsafe(
          `SELECT "id", "channel", "roPoNumber", "courierPartner", "pickupDone", "isDeleted", "customData" FROM "ConsignmentOrder"
            WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR UPDATE`,
          allOrderIds
        );
        const gone = locked.find((o) => o.pickupDone === true || o.isDeleted === true);
        if (gone || locked.length !== allOrderIds.length) {
          throw new TripConflict(409, `${gone?.roPoNumber ?? "An order"} is no longer ready for a local pickup`);
        }
        // Re-checked under the row lock: a Delhivery / Delhivery Enterprise booking may have started since.
        for (const o of locked) {
          const refusal = localTripRefusal(o.customData, o.roPoNumber);
          if (refusal) throw new TripConflict(409, refusal);
        }
        const taken: any[] = await tx.$queryRawUnsafe(
          `SELECT o."orderId", t."number" FROM "LocalTripOrder" o JOIN "LocalTrip" t ON t."id" = o."tripId"
            WHERE o."active" AND t."status" = 'BOOKED' AND o."orderId" = ANY($1::text[]) LIMIT 1`,
          allOrderIds
        );
        if (taken.length) {
          const ro = locked.find((o) => o.id === taken[0].orderId)?.roPoNumber ?? taken[0].orderId;
          throw new TripConflict(409, `${ro} is already on trip T-${Number(taken[0].number)}`);
        }

        // Next trip number: a transaction-scoped advisory lock serialises numbering, then MAX + 1
        // (FOR UPDATE cannot be combined with an aggregate, and a row lock would not see new rows).
        await tx.$queryRawUnsafe(`SELECT 1 AS "ok" FROM pg_advisory_xact_lock(hashtext('LocalTrip.number'))`);
        const maxRows: any[] = await tx.$queryRawUnsafe(`SELECT COALESCE(MAX("number"), 0)::int AS "max" FROM "LocalTrip"`);
        const n = Number(maxRows[0]?.max ?? 0) + 1;

        await tx.$executeRawUnsafe(
          `INSERT INTO "LocalTrip" ("id", "number", "stopKey", "stopLabel", "pickupDate", "status", "totalCost", "createdBy", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, 'BOOKED', $6, $7, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          tripId, n, input.stopKey, scope.stop.label, date, totalCost, by
        );
        for (let i = 0; i < input.vehicles.length; i++) {
          const v = input.vehicles[i];
          const t = chosen[i];
          const vehicleId = randomUUID();
          await tx.$executeRawUnsafe(
            `INSERT INTO "LocalTripVehicle" ("id", "tripId", "truckId", "truckName", "capacityCbm", "ratePerTrip", "vehicleNo", "driverPhone")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            vehicleId, tripId, t.truckId, t.name, t.capacityCbm, t.ratePerTrip,
            v.vehicleNo ?? t.truckNumber ?? null,
            v.driverPhone ?? t.driverContact ?? null
          );
          // The stored box makeup is the one validated above, so the warehouse loads exactly that.
          for (const l of built.loads[i]) {
            await tx.$executeRawUnsafe(
              `INSERT INTO "LocalTripOrder" ("id", "tripId", "vehicleId", "orderId", "boxes", "boxGroups", "active")
               VALUES ($1, $2, $3, $4, $5, $6::jsonb, true)`,
              randomUUID(), tripId, vehicleId, l.orderId, l.boxes, l.boxGroups ? JSON.stringify(l.boxGroups) : null
            );
          }
        }

        for (const o of locked) {
          const ref = { id: o.id as string, channel: o.channel as string, roPoNumber: o.roPoNumber as string };

          // Courier → Local, audited like the orders PATCH route (sibling rows of the same RO follow).
          if (!isSameCourier(o.courierPartner, LOCAL_COURIER_NAME)) {
            await tx.consignmentOrder.update({ where: { id: o.id }, data: { courierPartner: LOCAL_COURIER_NAME, updatedAt: new Date() } });
            await tx.consignmentOrder.updateMany({
              where: {
                id: { notIn: allOrderIds },
                channel: o.channel,
                roPoNumber: o.roPoNumber,
                NOT: [{ isDeleted: true }, { isArchived: true }],
              },
              data: { courierPartner: LOCAL_COURIER_NAME, updatedAt: new Date() },
            });
            await tx.auditLog.create({
              data: {
                orderId: o.id,
                userId: user.id,
                userName: by,
                userRole: null,
                action: "UPDATE",
                fieldChanged: "courierPartner",
                oldValue: o.courierPartner || "(none)",
                newValue: LOCAL_COURIER_NAME,
                metadata: { app: "Appointment Management", channel: o.channel, roPoNumber: o.roPoNumber, source: "Local planner", trip: `T-${n}` },
              },
            });
            if (junior) {
              await recordJuniorChanges(
                user,
                ref,
                [{ kind: "FIELD", field: "courierPartner", oldValue: o.courierPartner ?? null, newValue: LOCAL_COURIER_NAME }],
                tx
              );
            }
          }

          // Planned pickup date, in the same transaction: no trip without its dates.
          const plan = await applyPlannedPickupDate(tx, o.id, date, { reason: `Local trip T-${n}`, changedBy: by });
          if (junior) {
            const changes: ChangeInput[] = [];
            if (plan.changed) changes.push(pickupPlanChange(plan.previous, date));
            const trucks = Array.from(new Set(truckNamesByOrder.get(o.id) ?? [])).join(", ");
            changes.push({ kind: "ACTION", label: "Local trip booked", newValue: `T-${n} · ${trucks}` });
            await recordJuniorChanges(user, ref, changes, tx);
          }
        }

        // Master AWB = pickup date + truck number, for every order on the trip
        await syncTripMasterAwbs(tx, tripId, { user, tripNumber: n });
      },
      { timeout: 30_000 }
    );
  } catch (err) {
    if (err instanceof TripConflict) return fail(err.status, err.message);
    if (isUniqueViolation(err)) {
      const labels = await roLabels(user, allOrderIds);
      const taken = await getActiveTripsMap(allOrderIds);
      const id = [...taken.keys()][0];
      return fail(409, id ? `${labels.get(id)} is already on trip T-${taken.get(id)!.number}` : "Another trip was booked at the same time; reload and try again");
    }
    throw err;
  }

  const trip = await loadTrip(tripId);
  return trip ? { ok: true, trip } : fail(500, "Trip was booked but could not be read back");
}

/* ───────────────────────── Senior rejection (R13) ───────────────────────── */

/**
 * BOOKED trips the order is actively on that were created by the booking at `bookedAt`. A junior's
 * approval entries are written in the booking's own transaction, so their requestedAt (NOW()) equals
 * the trip's createdAt (CURRENT_TIMESTAMP): that pins the trip to that booking, never a later one.
 * The planner tables must exist.
 */
const BOOKED_TRIPS_OF_ORDER_SQL = `SELECT t."id", t."number", t."pickupDate" FROM "LocalTrip" t
      WHERE t."status" = 'BOOKED'
        AND t."createdAt" = $2::timestamptz
        AND EXISTS (SELECT 1 FROM "LocalTripOrder" o WHERE o."tripId" = t."id" AND o."orderId" = $1 AND o."active")
      ORDER BY t."id"`;

export async function tripsBookedWith(
  orderId: string,
  bookedAt: string | Date,
  client: any = db
): Promise<Array<{ id: string; number: number }>> {
  const rows: any[] = await client.$queryRawUnsafe(BOOKED_TRIPS_OF_ORDER_SQL, orderId, new Date(bookedAt));
  return rows.map((r) => ({ id: r.id as string, number: Number(r.number) }));
}

/**
 * Takes one order off the trip its (rejected) booking created, inside the caller's transaction
 * `tx`: the order's links go inactive, its planned pickup date is cleared when it is still the
 * trip's date (as a trip cancel does), and a trip left with no active order is CANCELLED.
 * Courier and everything else stay as they are. Call ensureLocalPlannerTables() and
 * ensurePickupPlanTables() before opening the transaction. Returns the trips it changed.
 */
export async function detachOrderFromTrip(
  tx: any,
  orderId: string,
  reason: string,
  opts: { bookedAt: string | Date; changedBy?: string | null }
): Promise<Array<{ id: string; number: number; cancelled: boolean }>> {
  const trips: any[] = await tx.$queryRawUnsafe(`${BOOKED_TRIPS_OF_ORDER_SQL} FOR UPDATE OF t`, orderId, new Date(opts.bookedAt));
  return detachFromTrips(tx, orderId, trips, reason, { changedBy: opts.changedBy ?? null, clearTripDate: true });
}

/**
 * Takes one order off every BOOKED trip it is on, inside the caller's transaction: the normal way
 * to change a local order (a new pickup date or another courier) without the Local planner. The
 * trip keeps its other orders and is CANCELLED when none is left; the Master AWB the trip wrote
 * leaves with the order. `clearTripDate` also clears the order's planned pickup date when it is
 * still the trip's date (leave it false when the caller sets a date itself or the date stays).
 * Call ensureLocalPlannerTables() and ensurePickupPlanTables() before opening the transaction.
 */
export async function detachOrderFromActiveTrips(
  tx: any,
  orderId: string,
  reason: string,
  opts: { changedBy?: string | null; clearTripDate?: boolean } = {}
): Promise<Array<{ id: string; number: number; cancelled: boolean }>> {
  const trips: any[] = await tx.$queryRawUnsafe(`${ACTIVE_TRIPS_OF_ORDER_SQL} FOR UPDATE OF t`, orderId);
  return detachFromTrips(tx, orderId, trips, reason, { changedBy: opts.changedBy ?? null, clearTripDate: Boolean(opts.clearTripDate) });
}

const ACTIVE_TRIPS_OF_ORDER_SQL = `SELECT t."id", t."number", t."pickupDate" FROM "LocalTrip" t
      WHERE t."status" = 'BOOKED'
        AND EXISTS (SELECT 1 FROM "LocalTripOrder" o WHERE o."tripId" = t."id" AND o."orderId" = $1 AND o."active")
      ORDER BY t."id"`;

async function detachFromTrips(
  tx: any,
  orderId: string,
  trips: any[],
  reason: string,
  opts: { changedBy: string | null; clearTripDate: boolean }
): Promise<Array<{ id: string; number: number; cancelled: boolean }>> {
  const out: Array<{ id: string; number: number; cancelled: boolean }> = [];
  for (const t of trips) {
    await tx.$executeRawUnsafe(
      `UPDATE "LocalTripOrder" SET "active" = false WHERE "tripId" = $1 AND "orderId" = $2 AND "active"`,
      t.id, orderId
    );
    // The Master AWB this trip wrote leaves with the order (a typed-in AWB stays)
    const auto: any[] = await tx.$queryRawUnsafe(
      `SELECT "autoAwb" FROM "LocalTripOrder" WHERE "tripId" = $1 AND "orderId" = $2 AND "autoAwb" IS NOT NULL LIMIT 1`,
      t.id, orderId
    );
    const autoAwb: string | null = auto[0]?.autoAwb ?? null;
    if (autoAwb) {
      const cleared: any[] = await tx.$queryRawUnsafe(
        `UPDATE "ConsignmentOrder" SET "trackingId" = NULL, "updatedAt" = NOW()
          WHERE "id" = $1 AND "trackingId" = $2 RETURNING "channel", "roPoNumber"`,
        orderId, autoAwb
      );
      if (cleared[0]) {
        await tx.auditLog.create({
          data: {
            orderId,
            userId: null,
            userName: opts.changedBy || "System",
            userRole: null,
            action: "UPDATE",
            fieldChanged: "trackingId",
            oldValue: autoAwb,
            newValue: "(none)",
            metadata: { app: "Appointment Management", channel: cleared[0].channel, roPoNumber: cleared[0].roPoNumber, source: reason, trip: `T-${Number(t.number)}` },
          },
        });
      }
      await tx.$executeRawUnsafe(`UPDATE "LocalTripOrder" SET "autoAwb" = NULL WHERE "tripId" = $1 AND "orderId" = $2`, t.id, orderId);
    }
    const left: any[] = await tx.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS "n" FROM "LocalTripOrder" WHERE "tripId" = $1 AND "active"`,
      t.id
    );
    const cancelled = Number(left[0]?.n ?? 0) === 0;
    await tx.$executeRawUnsafe(
      `UPDATE "LocalTrip" SET "status" = CASE WHEN $2::boolean THEN 'CANCELLED' ELSE "status" END, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = $1`,
      t.id, cancelled
    );
    const plan: any[] = opts.clearTripDate
      ? await tx.$queryRawUnsafe(`SELECT "plannedPickupDate" FROM "LogisticsPickupPlan" WHERE "orderId" = $1`, orderId)
      : [];
    const current = plan[0]?.plannedPickupDate ? new Date(plan[0].plannedPickupDate).getTime() : null;
    if (current !== null && t.pickupDate && current === new Date(t.pickupDate).getTime()) {
      await applyPlannedPickupDate(tx, orderId, null, { reason, changedBy: opts.changedBy });
    }
    out.push({ id: t.id, number: Number(t.number), cancelled });
  }
  return out;
}

/* ───────────────────────── Local Master AWB ───────────────────────── */

/**
 * A local trip's Master AWB: the pickup date (DDMMYYYY, IST) followed by the truck number with
 * spaces / dashes removed, e.g. 09 Dec 2026 + "KA 01 AB 1234" → "09122026KA01AB1234".
 * null when the vehicle has no number yet. Pure.
 */
export function localMasterAwb(pickupDate: Date | string | null | undefined, vehicleNo: string | null | undefined): string | null {
  const truck = String(vehicleNo ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const ymd = pickupDate ? formatDateInputValue(pickupDate) : "";
  if (!truck || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split("-");
  return `${d}${m}${y}${truck}`;
}

/**
 * Keeps the Master AWB (trackingId) of every order on a trip equal to date + truck number:
 * after booking, a reschedule, a vehicle-number edit, a cancel or an order leaving the trip.
 * It only ever replaces an empty AWB or the one this trip wrote before ("autoAwb"), never one
 * someone typed in. Same-RO sibling rows follow, like the courier does. Audited; a junior's change
 * goes to Approvals (a rejection puts the old AWB back). Runs inside the caller's transaction.
 */
async function syncTripMasterAwbs(
  tx: any,
  tripId: string,
  ctx: { user: SessionUser; tripNumber: number; onlyOrderId?: string }
): Promise<void> {
  const rows: any[] = await tx.$queryRawUnsafe(
    `SELECT o."id" AS "linkId", o."orderId", o."autoAwb", o."active", v."vehicleNo", t."pickupDate", t."status"
       FROM "LocalTripOrder" o
       JOIN "LocalTripVehicle" v ON v."id" = o."vehicleId"
       JOIN "LocalTrip" t ON t."id" = o."tripId"
      WHERE o."tripId" = $1 AND ($2::text IS NULL OR o."orderId" = $2)
      ORDER BY o."orderId", v."id"`,
    tripId,
    ctx.onlyOrderId ?? null
  );
  const byOrder = new Map<string, any[]>();
  for (const r of rows) byOrder.set(r.orderId, [...(byOrder.get(r.orderId) ?? []), r]);

  const by = actorName(ctx.user);
  const junior = isJuniorLogistics(ctx.user);
  for (const [orderId, links] of byOrder) {
    const live = links.filter((l) => l.active && l.status === "BOOKED");
    // A split order on several vehicles takes the first vehicle that has a number
    const target = live.length ? localMasterAwb(live[0].pickupDate, live.find((l) => l.vehicleNo)?.vehicleNo) : null;
    const previous: string | null = links.find((l) => l.autoAwb)?.autoAwb ?? null;
    if (!live.length && !previous) continue; // left the trip and never got an AWB from it

    const orderRows: any[] = await tx.$queryRawUnsafe(
      `SELECT "id", "channel", "roPoNumber", "trackingId" FROM "ConsignmentOrder" WHERE "id" = $1`,
      orderId
    );
    const o = orderRows[0];
    if (!o) continue;
    const current = String(o.trackingId ?? "").trim();
    const ours = !current || (previous !== null && current === previous);

    if (ours && current !== (target ?? "")) {
      const value = target;
      await tx.$executeRawUnsafe(`UPDATE "ConsignmentOrder" SET "trackingId" = $2, "updatedAt" = NOW() WHERE "id" = $1`, orderId, value);
      // Same-RO sibling rows (split rows of one RO) follow when they hold nothing or this trip's AWB
      await tx.$executeRawUnsafe(
        `UPDATE "ConsignmentOrder" SET "trackingId" = $4, "updatedAt" = NOW()
          WHERE "id" <> $1 AND "channel" = $2 AND "roPoNumber" = $3
            AND COALESCE("isDeleted", false) = false AND COALESCE("isArchived", false) = false
            AND (COALESCE(TRIM("trackingId"), '') = '' OR "trackingId" = $5)`,
        orderId, o.channel, o.roPoNumber, value, previous ?? current
      );
      await tx.auditLog.create({
        data: {
          orderId,
          userId: ctx.user.id,
          userName: by,
          userRole: null,
          action: "UPDATE",
          fieldChanged: "trackingId",
          oldValue: current || "(none)",
          newValue: value || "(none)",
          metadata: { app: "Appointment Management", channel: o.channel, roPoNumber: o.roPoNumber, source: "Local planner (date + truck number)", trip: `T-${ctx.tripNumber}` },
        },
      });
      if (junior) {
        await recordJuniorChanges(
          ctx.user,
          { id: orderId, channel: o.channel, roPoNumber: o.roPoNumber },
          [{ kind: "FIELD", field: "trackingId", label: "Master AWB (local trip)", oldValue: current || null, newValue: value }],
          tx
        );
      }
    }
    // Remember what this trip wrote (null once it no longer owns the AWB)
    const owned = ours ? target : null;
    await tx.$executeRawUnsafe(
      `UPDATE "LocalTripOrder" SET "autoAwb" = $3 WHERE "tripId" = $1 AND "orderId" = $2`,
      tripId, orderId, owned
    );
  }
}

/** The PICKUP_PLAN approval entry, shaped like the pickup-plan route's. */
function pickupPlanChange(before: Date | null, after: Date | null, label?: string): ChangeInput {
  return {
    kind: "PICKUP_PLAN",
    field: "plannedPickupDate",
    label: label ?? (before ? "Planned pickup date (rescheduled)" : "Planned pickup date"),
    oldValue: before,
    newValue: after,
  };
}

/**
 * Loads a trip for a write: 404 when missing or when any of its orders is outside the user's
 * platforms; 409 when cancelled. Returns the trip's active order rows.
 */
async function loadTripForWrite(user: SessionUser, tripId: string) {
  if (!user.isLogisticsAuthorized) return { error: fail(403, "Forbidden: Access restricted") } as const;
  await ensureLocalPlannerTables();
  const rows: any[] = await db.$queryRawUnsafe(`SELECT "id", "number", "status", "pickupDate" FROM "LocalTrip" WHERE "id" = $1`, tripId);
  const t = rows[0];
  if (!t) return { error: fail(404, "Trip not found") } as const;
  const links: any[] = await db.$queryRawUnsafe(`SELECT DISTINCT "orderId" FROM "LocalTripOrder" WHERE "tripId" = $1`, tripId);
  const ids = links.map((l) => l.orderId as string);
  const orders = await db.consignmentOrder.findMany({
    where: { AND: [{ id: { in: ids } }, channelScopeWhere(user)] },
    select: {
      id: true, channel: true, roPoNumber: true, status: true, courierStatus: true, pickupDone: true,
      isArchived: true, customData: true, grnStatus: true,
    },
  });
  if (orders.length !== ids.length) return { error: fail(404, "Trip not found") } as const;
  // Same platform gate as PUT /api/orders/[id]/pickup-plan: changing the booking needs "Book couriers".
  if (orders.some((o) => !canBookCourier(user, o.channel))) return { error: fail(403, FORBIDDEN_PLATFORM) } as const;
  if (t.status === "CANCELLED") return { error: fail(409, `Trip T-${Number(t.number)} is cancelled`) } as const;
  return { number: Number(t.number), orders } as const;
}

export async function rescheduleTrip(user: SessionUser, tripId: string, pickupDate: string): Promise<TripResult> {
  const date = parsePlannedPickupInput(pickupDate);
  if (!date) return fail(400, "pickupDate must be a valid date (YYYY-MM-DD)");
  const past = pastPickupDateError(date);
  if (past) return fail(400, past);
  const loaded = await loadTripForWrite(user, tripId);
  if ("error" in loaded) return loaded.error!;
  const { number, orders } = loaded;
  const picked = orders.find((o) => hasInTransitMarker(o as any) || isClosedOrder(o as any));
  if (picked) return fail(409, `${picked.roPoNumber} has already been picked up; the trip date can no longer change`);

  const junior = isJuniorLogistics(user);
  await ensurePickupPlanTables();
  if (junior) await ensureChangeApprovalTable();
  try {
    await db.$transaction(
      async (tx: any) => {
        const n: number = await tx.$executeRawUnsafe(
          `UPDATE "LocalTrip" SET "pickupDate" = $2, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1 AND "status" = 'BOOKED'`,
          tripId, date
        );
        if (!n) throw new TripConflict(409, `Trip T-${number} is cancelled`);
        const active: any[] = await tx.$queryRawUnsafe(
          `SELECT DISTINCT "orderId" FROM "LocalTripOrder" WHERE "tripId" = $1 AND "active" ORDER BY "orderId"`,
          tripId
        );
        for (const { orderId } of active) {
          const plan = await applyPlannedPickupDate(tx, orderId, date, { reason: `Local trip T-${number} rescheduled`, changedBy: actorName(user) });
          const o = orders.find((x) => x.id === orderId);
          if (junior && plan.changed && o) {
            await recordJuniorChanges(user, o, [pickupPlanChange(plan.previous, date)], tx);
          }
        }
        // The date is part of the Master AWB
        await syncTripMasterAwbs(tx, tripId, { user, tripNumber: number });
      },
      { timeout: 30_000 }
    );
  } catch (err) {
    if (err instanceof TripConflict) return fail(err.status, err.message);
    throw err;
  }
  const trip = await loadTrip(tripId);
  return trip ? { ok: true, trip } : fail(404, "Trip not found");
}

export type LocalOrderDateResult =
  | { ok: true; changed: boolean; previous: Date | null; note: string; juniorRecorded: boolean }
  | { ok: false; status: number; error: string };

/**
 * New planned pickup date for an order on a BOOKED local trip, from the normal pickup-date edit
 * (no Local planner needed):
 *  - the order is the trip's only order → the whole trip moves to the new date (truck, Master AWB
 *    and the order's date together, exactly as a Local planner reschedule);
 *  - the trip carries other orders too, or the date is cleared → this order leaves the trip and
 *    gets the new date; the truck still goes on its day with the others.
 */
export async function changeLocalOrderPickupDate(
  user: SessionUser,
  orderId: string,
  trip: { id: string; number: number },
  date: Date | null,
  reason: string | null
): Promise<LocalOrderDateResult> {
  await ensureLocalPlannerTables();
  const tripRows: any[] = await db.$queryRawUnsafe(`SELECT "pickupDate" FROM "LocalTrip" WHERE "id" = $1`, trip.id);
  const tripDate: Date | null = tripRows[0]?.pickupDate ? new Date(tripRows[0].pickupDate) : null;
  if (date && tripDate && isSameIstDay(date, tripDate)) {
    return { ok: true, changed: false, previous: tripDate, note: "", juniorRecorded: false };
  }
  const others: any[] = await db.$queryRawUnsafe(
    `SELECT COUNT(DISTINCT "orderId")::int AS "n" FROM "LocalTripOrder" WHERE "tripId" = $1 AND "active" AND "orderId" <> $2`,
    trip.id, orderId
  );
  const alone = Number(others[0]?.n ?? 0) === 0;

  if (alone && date && !pastPickupDateError(date)) {
    const moved = await rescheduleTrip(user, trip.id, formatDateInputValue(date));
    if (!moved.ok) return moved;
    return { ok: true, changed: true, previous: tripDate, note: `Local trip T-${trip.number} moved to the same day`, juniorRecorded: true };
  }

  await ensurePickupPlanTables();
  const who = actorName(user);
  const why = reason?.trim() || `Pickup date changed by ${who}`;
  const result = await db.$transaction(
    async (tx: any) => {
      const detached = await detachOrderFromActiveTrips(tx, orderId, why, { changedBy: who });
      const plan = await applyPlannedPickupDate(tx, orderId, date, { reason, changedBy: who });
      return { detached, plan };
    },
    { timeout: 30_000 }
  );
  const t = result.detached[0];
  const note = t
    ? `Taken off local trip T-${t.number}${t.cancelled ? " (the trip had no other order and was cancelled)" : ""}`
    : "";
  return { ok: true, changed: result.plan.changed || result.detached.length > 0, previous: result.plan.previous, note, juniorRecorded: false };
}

export async function updateTripVehicle(
  user: SessionUser,
  tripId: string,
  vehicleId: string,
  patch: { vehicleNo?: string | null; driverPhone?: string | null }
): Promise<TripResult> {
  const loaded = await loadTripForWrite(user, tripId);
  if ("error" in loaded) return loaded.error!;
  const junior = isJuniorLogistics(user);
  if (junior) await ensureChangeApprovalTable();
  const n: number = await db.$transaction(async (tx: any) => {
   const changed: number = await tx.$executeRawUnsafe(
    `UPDATE "LocalTripVehicle"
        SET "vehicleNo" = CASE WHEN $3::boolean THEN $4::text ELSE "vehicleNo" END,
            "driverPhone" = CASE WHEN $5::boolean THEN $6::text ELSE "driverPhone" END
      WHERE "id" = $1 AND "tripId" = $2`,
    vehicleId,
    tripId,
    patch.vehicleNo !== undefined,
    patch.vehicleNo ?? null,
    patch.driverPhone !== undefined,
    patch.driverPhone ?? null
   );
   // A new vehicle number gives the orders on the trip a new Master AWB
   if (changed && patch.vehicleNo !== undefined) await syncTripMasterAwbs(tx, tripId, { user, tripNumber: loaded.number });
   return changed;
  }, { timeout: 30_000 });
  if (!n) return fail(404, "Vehicle not found on this trip");
  await db.$executeRawUnsafe(`UPDATE "LocalTrip" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`, tripId);
  const trip = await loadTrip(tripId);
  return trip ? { ok: true, trip } : fail(404, "Trip not found");
}

export async function cancelTrip(user: SessionUser, tripId: string): Promise<TripResult> {
  const loaded = await loadTripForWrite(user, tripId);
  if ("error" in loaded) return loaded.error!;
  const { number, orders } = loaded;
  const picked = orders.find((o) => hasInTransitMarker(o as any) || isClosedOrder(o as any));
  if (picked) return fail(409, `${picked.roPoNumber} has already been picked up; the trip can no longer be cancelled`);

  const junior = isJuniorLogistics(user);
  await ensurePickupPlanTables();
  if (junior) await ensureChangeApprovalTable();
  try {
    await db.$transaction(
      async (tx: any) => {
        const n: number = await tx.$executeRawUnsafe(
          `UPDATE "LocalTrip" SET "status" = 'CANCELLED', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1 AND "status" = 'BOOKED'`,
          tripId
        );
        if (!n) throw new TripConflict(409, `Trip T-${number} is cancelled`);
        const active: any[] = await tx.$queryRawUnsafe(
          `UPDATE "LocalTripOrder" SET "active" = false WHERE "tripId" = $1 AND "active" RETURNING "orderId"`,
          tripId
        );
        // Courier stays Local; the planned date is cleared so the orders return to "Not booked yet".
        for (const orderId of Array.from(new Set(active.map((a) => a.orderId as string))).sort()) {
          const plan = await applyPlannedPickupDate(tx, orderId, null, { reason: `Local trip T-${number} cancelled`, changedBy: actorName(user) });
          const o = orders.find((x) => x.id === orderId);
          if (junior && o) {
            const changes: ChangeInput[] = [];
            if (plan.changed) changes.push(pickupPlanChange(plan.previous, null, "Planned pickup date (trip cancelled)"));
            changes.push({ kind: "ACTION", label: "Local trip cancelled", newValue: `T-${number}` });
            await recordJuniorChanges(user, o, changes, tx);
          }
        }
        // The AWB this trip wrote goes away with it (a typed-in AWB stays)
        await syncTripMasterAwbs(tx, tripId, { user, tripNumber: number });
      },
      { timeout: 30_000 }
    );
  } catch (err) {
    if (err instanceof TripConflict) return fail(err.status, err.message);
    throw err;
  }
  const trip = await loadTrip(tripId);
  return trip ? { ok: true, trip } : fail(404, "Trip not found");
}
