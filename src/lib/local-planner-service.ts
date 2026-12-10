/**
 * Local planner: which Ready-to-pickup orders sit at which local stop, and the truck plan for a
 * stop. Visibility, channel scope and the booking-desk rules are the orders list's own.
 */
import { db } from "./db";
import { canBookCourier, channelScopeWhere } from "./permissions";
import type { SessionUser } from "./types";
import { APPOINTMENT_APP_VISIBILITY, BOOKING_FILTER_CONDITIONS } from "./order-filters";
import { ORDER_LIST_INCLUDE } from "./order-include";
import { getPickupPlansMap } from "./pickup-plan";
import { ensureLocalPlannerTables, getPlannerConfig, listWarehousePresets } from "./local-planner-storage";
import { orderToPlannerInput, type PlannerOrderRow } from "./local-planner-orders";
// Orders already on an active trip leave the planner. (local-trips imports getStopPlan back; both
// are only used inside functions, so the cycle is safe.)
import { getActiveTripOrderIds } from "./local-trips";
import { summarizeCartons } from "./dimension-helper";
import { activeApiCarrierBooking } from "./courier-booking-guards";
import {
  buildStops,
  createStopResolver,
  loadWithBuffer,
  planStop,
  type PlanResult,
  type PlannerOrderInput,
  type PlannerTolerances,
  type Stop,
  type TruckOption,
} from "../modules/local-planner";

export type { PlannerOrderRow } from "./local-planner-orders";

/** Shown next to an order the user may see but not book. */
export const NO_BOOK_PERMISSION = "No 'Book couriers' permission on this platform";

const round3 = (n: number) => Number(n.toFixed(3));

interface StopBucket {
  stop: Stop;
  rows: PlannerOrderRow[];
  inputs: Map<string, PlannerOrderInput>;
  needsSizes: PlannerOrderRow[];
}

interface Scope {
  tolerances: PlannerTolerances;
  config: Awaited<ReturnType<typeof getPlannerConfig>>;
  buckets: Map<string, StopBucket>;
  stops: Stop[];
}

async function loadScope(user: SessionUser): Promise<Scope> {
  const config = await getPlannerConfig();
  const { localPresetIds, loadBufferPct, overloadPct } = config.settings;
  const tolerances: PlannerTolerances = { loadBufferPct, overloadPct };
  if (localPresetIds.length === 0) return { tolerances, config, buckets: new Map(), stops: [] };

  const presets = await listWarehousePresets();
  const stops = buildStops(presets, localPresetIds);
  const resolve = createStopResolver(stops, presets);

  const orders = await db.consignmentOrder.findMany({
    where: {
      AND: [
        ...APPOINTMENT_APP_VISIBILITY,
        channelScopeWhere(user),
        ...BOOKING_FILTER_CONDITIONS,
        { OR: [{ clientId: { in: localPresetIds } }, { clientId: null }] },
      ] as any[],
    },
    include: ORDER_LIST_INCLUDE,
    orderBy: [{ roPoNumber: "asc" }, { id: "asc" }],
  });

  const onTrip = await getActiveTripOrderIds();
  const inScope: Array<{ order: any; stopKey: string }> = [];
  for (const order of orders) {
    if (onTrip.has(order.id)) continue;
    const stopKey = resolve(order);
    if (stopKey) inScope.push({ order, stopKey });
  }
  const plans = await getPickupPlansMap(inScope.map((x) => x.order.id));

  const buckets = new Map<string, StopBucket>();
  for (const stop of stops) buckets.set(stop.stopKey, { stop, rows: [], inputs: new Map(), needsSizes: [] });
  for (const { order, stopKey } of inScope) {
    const bucket = buckets.get(stopKey);
    if (!bucket) continue;
    const input = orderToPlannerInput(order);
    const planned = plans.get(order.id)?.plannedPickupDate ?? null;
    // Same gate as PUT /api/orders/[id]/pickup-plan: booking needs "Book couriers" on the platform.
    // A live Delhivery / Delhivery Enterprise booking: a Local trip would double-book the order.
    const liveCarrier = activeApiCarrierBooking(order.customData as any);
    const blockedReason = !canBookCourier(user, order.channel)
      ? NO_BOOK_PERMISSION
      : liveCarrier
        ? `Booked with ${liveCarrier}`
        : null;
    const row: PlannerOrderRow = {
      id: order.id,
      roPoNumber: order.roPoNumber,
      channel: order.channel,
      warehouseName: order.warehouseName ?? null,
      cbm: input ? input.cbm : null,
      cbmWithBuffer: input ? round3(loadWithBuffer(input.cbm, tolerances)) : null,
      boxCount: summarizeCartons(order).totalBoxes || order.boxCount || 0,
      plannedPickupDate: planned,
      courierPartner: order.courierPartner ?? null,
      defaultSelected: !planned && !blockedReason,
      canBook: !blockedReason,
      blockedReason,
    };
    bucket.rows.push(row);
    if (input) {
      bucket.inputs.set(order.id, input);
    } else {
      bucket.needsSizes.push(row);
    }
  }
  return { tolerances, config, buckets, stops };
}

export async function getPlannerOverview(user: SessionUser) {
  const { buckets, stops, tolerances } = await loadScope(user);
  return {
    stops: stops.map((stop) => {
      const b = buckets.get(stop.stopKey)!;
      let totalCbm = 0;
      for (const input of b.inputs.values()) totalCbm += input.cbm;
      return {
        ...stop,
        orderCount: b.rows.length,
        unplannedCount: b.rows.filter((r) => r.defaultSelected).length,
        totalCbm: round3(totalCbm),
        needsSizesCount: b.needsSizes.length,
      };
    }),
    tolerances,
  };
}

export async function getStopPlan(
  user: SessionUser,
  stopKey: string,
  orderIds?: string[],
): Promise<{ stop: Stop; orders: PlannerOrderRow[]; needsSizes: PlannerOrderRow[]; trucks: TruckOption[]; plan: PlanResult } | null> {
  const { buckets, config, tolerances } = await loadScope(user);
  const bucket = buckets.get(stopKey);
  if (!bucket) return null;

  const rateByTruck = new Map(config.rates.filter((r) => r.stopKey === stopKey).map((r) => [r.truckId, r.ratePerTrip]));
  const trucks: TruckOption[] = config.trucks
    .filter((t) => t.isActive && rateByTruck.has(t.id))
    .map((t) => ({
      truckId: t.id,
      name: t.name,
      capacityCbm: t.capacityCbm,
      ratePerTrip: rateByTruck.get(t.id)!,
      truckNumber: t.truckNumber,
      driverContact: t.driverContact,
    }));

  const orders = bucket.rows.filter((r) => bucket.inputs.has(r.id));
  const wanted = orderIds ? new Set(orderIds) : null;
  // Orders the user may not book are never planned, even when asked for.
  const selected = orders.filter((r) => r.canBook && (wanted ? wanted.has(r.id) : r.defaultSelected));
  const plan = planStop(selected.map((r) => bucket.inputs.get(r.id)!), trucks, tolerances);

  return { stop: bucket.stop, orders, needsSizes: bucket.needsSizes, trucks, plan };
}

/** Orders waiting to be planned across all local stops (the nav badge). 0 when the planner is not set up. */
export async function countLocalPlannerOrders(user: SessionUser): Promise<number> {
  try {
    await ensureLocalPlannerTables();
    const { buckets } = await loadScope(user);
    let n = 0;
    for (const b of buckets.values()) n += b.rows.filter((r) => r.defaultSelected).length;
    return n;
  } catch (err) {
    console.warn("[local-planner] count failed", err);
    return 0;
  }
}
