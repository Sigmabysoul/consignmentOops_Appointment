/** Pure order -> planner input mapping (no DB). */
import { summarizeCartons } from "./dimension-helper";
import type { PlannerOrderInput } from "../modules/local-planner";

export interface PlannerOrderRow {
  id: string;
  roPoNumber: string;
  channel: string;
  warehouseName: string | null;
  cbm: number | null;
  cbmWithBuffer: number | null;
  boxCount: number;
  plannedPickupDate: string | null;
  courierPartner: string | null;
  defaultSelected: boolean;
  /** False when the user may not book this order here (no "Book couriers" on its platform, or a live carrier booking). */
  canBook: boolean;
  /** Short reason shown next to a disabled order; null when it can be booked. */
  blockedReason: string | null;
}

/** The planner input for an order, or null unless every carton size is known and the CBM is positive. */
export function orderToPlannerInput(order: any): PlannerOrderInput | null {
  const summary = summarizeCartons(order);
  const cbm = summary.totalCbm;
  if (!summary.allDimensionsKnown || cbm === null || !(cbm > 0)) return null;
  return {
    orderId: String(order.id),
    roPoNumber: String(order.roPoNumber ?? ""),
    cbm,
    boxes: summary.groups.map((g) => ({
      cbmPerBox: ((g.lengthCm as number) * (g.widthCm as number) * (g.heightCm as number)) / 1_000_000,
      count: g.boxCount,
    })),
  };
}
