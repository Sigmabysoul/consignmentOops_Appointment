/** Client-side shapes of the local planner API responses, and small display helpers. */
import type { PlannerOrderRow } from "@/lib/local-planner-orders";
import type { PlanResult, PlannerTolerances, Stop, TruckOption } from "@/modules/local-planner";

export type { PlannerOrderRow };

/** GET /api/local-planner/overview → stops[] */
export interface OverviewStop extends Stop {
  orderCount: number;
  unplannedCount: number;
  totalCbm: number;
  needsSizesCount: number;
}

export interface OverviewResponse {
  stops: OverviewStop[];
  tolerances: PlannerTolerances;
}

/** GET /api/local-planner/plan */
export interface StopPlanResponse {
  stop: Stop;
  orders: PlannerOrderRow[];
  needsSizes: PlannerOrderRow[];
  trucks: TruckOption[];
  plan: PlanResult;
}

/** ₹ with Indian digit grouping, whole rupees unless the value has paise. */
export function formatRupees(n: number): string {
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** Reads `{ error }` from a failed response, else the fallback. */
export async function apiError(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return (data && typeof data.error === "string" && data.error) || fallback;
}
