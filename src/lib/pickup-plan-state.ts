/**
 * Planned pickup date: types and pure helpers, safe for the browser. Storage lives in
 * pickup-plan.ts (server only).
 */
import { istDayRangeFromInput, istDayStart } from "./date-utils";

export interface PickupPlanHistoryEntry {
  fromDate: string | null;
  toDate: string | null;
  reason: string | null;
  changedBy: string | null;
  changedAt: string;
}

export interface PickupPlan {
  orderId: string;
  plannedPickupDate: string;
  rescheduleCount: number;
  updatedBy: string | null;
  updatedAt: string;
  history: PickupPlanHistoryEntry[];
}

export type PickupPlanState = "unplanned" | "upcoming" | "today" | "missed";

/** Where an order stands against its planned pickup day (IST). Pure. */
export function getPickupPlanState(
  plannedPickupDate: string | Date | null | undefined,
  todayStartIst: Date
): PickupPlanState {
  if (!plannedPickupDate) return "unplanned";
  const d = new Date(plannedPickupDate);
  if (isNaN(d.getTime())) return "unplanned";
  const day = istDayStart(d).getTime();
  if (day < todayStartIst.getTime()) return "missed";
  if (day === todayStartIst.getTime()) return "today";
  return "upcoming";
}

/** "YYYY-MM-DD" / "DD/MM/YYYY" → the IST day start it names; null for empty / invalid. Pure. */
export function parsePlannedPickupInput(value: unknown): Date | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return istDayRangeFromInput(String(value))?.start ?? null;
}

