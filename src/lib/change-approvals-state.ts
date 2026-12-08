/**
 * Junior → senior change approvals: types and pure helpers, safe for the browser. Storage and
 * the approve / reject (roll back) logic live in change-approvals.ts (server only).
 *
 * The logistics team has juniors and one senior. A junior's change is saved straight away (the
 * truck and the appointment can't wait) but is recorded here as PENDING ("Needs approval") until
 * the senior approves it, or rejects it, which rolls the value back where that is possible.
 */
import { formatDateDisplay } from "./date-utils";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

/**
 * FIELD       an order field edited on a desk / in the drawer (rolled back on reject)
 * PICKUP_PLAN the planned pickup date (rolled back on reject)
 * NOTE        the logistics note (rolled back on reject)
 * ACTION      something that cannot be undone from here: a document upload, Mark Delivered,
 *             a courier booking / pickup / cancel. Rejecting it flags it for the senior to fix by hand.
 */
export type ApprovalKind = "FIELD" | "PICKUP_PLAN" | "NOTE" | "ACTION";

export type ApprovalValue = string | number | boolean | null;

export interface ChangeApproval {
  id: string;
  orderId: string;
  channel: string;
  roPoNumber: string;
  kind: ApprovalKind;
  field: string | null;
  label: string;
  oldValue: ApprovalValue;
  newValue: ApprovalValue;
  revertible: boolean;
  requestedById: string | null;
  requestedByName: string | null;
  requestedAt: string;
  status: ApprovalStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  reverted: boolean;
}

/** What the order lists carry so each row can show "Needs approval". */
export interface PendingApprovalSummary {
  count: number;
  requestedBy: string[];
  latestAt: string;
}

/** Order fields that hold a date (stored as ISO, shown as a day). */
export const DATE_FIELDS = new Set(["appointmentDate", "deliveryDate", "pickupDate", "plannedPickupDate"]);

export const FIELD_LABELS: Record<string, string> = {
  trackingId: "Master AWB / tracking no.",
  courierPartner: "Courier",
  trackingLink: "Tracking link",
  appointmentId: "Appointment ID",
  appointmentDate: "Appointment date",
  appointmentSlot: "Appointment slot",
  deliveryDate: "Delivery date",
  pickupDate: "Pickup date",
  comment: "Logistics remarks",
  boxCount: "Box count",
  lengthCm: "Length (cm)",
  widthCm: "Width (cm)",
  heightCm: "Height (cm)",
  weightKg: "Weight (kg)",
  remainderQty: "Remainder boxes",
  remainderLengthCm: "Remainder length (cm)",
  remainderWidthCm: "Remainder width (cm)",
  remainderHeightCm: "Remainder height (cm)",
  remainderWeightKg: "Remainder weight (kg)",
  boxDimensions: "Box dimensions",
  courierStatus: "Shipment milestone",
  invoiceValue: "Invoice value",
  plannedPickupDate: "Planned pickup date",
  personalNote: "Logistics note",
};

export function fieldLabel(field: string | null | undefined): string {
  if (!field) return "Change";
  return FIELD_LABELS[field] || field;
}

/** A stored value as people read it. Pure. */
export function formatApprovalValue(field: string | null | undefined, value: ApprovalValue): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (field && DATE_FIELDS.has(field) && typeof value === "string") {
    const shown = formatDateDisplay(value);
    return shown || value;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field === "invoiceValue" && typeof value === "number") return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return String(value);
}

/** A date / value as it is stored in the approval row (JSON-safe). Pure. */
export function toApprovalValue(value: unknown): ApprovalValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  return String(value);
}

/** True when two stored values mean the same thing (dates by instant, numbers by value). Pure. */
export function sameApprovalValue(field: string | null | undefined, a: ApprovalValue, b: ApprovalValue): boolean {
  const empty = (v: ApprovalValue) => v === null || v === "";
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (field && DATE_FIELDS.has(field)) {
    const ta = new Date(String(a)).getTime();
    const tb = new Date(String(b)).getTime();
    return !isNaN(ta) && ta === tb;
  }
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return String(a) === String(b);
}

/** Pending approvals grouped by order, newest change first in each group. Pure. */
export function groupApprovalsByOrder(items: ChangeApproval[]): Array<{ orderId: string; channel: string; roPoNumber: string; items: ChangeApproval[] }> {
  const groups = new Map<string, { orderId: string; channel: string; roPoNumber: string; items: ChangeApproval[] }>();
  for (const item of items) {
    let g = groups.get(item.orderId);
    if (!g) {
      g = { orderId: item.orderId, channel: item.channel, roPoNumber: item.roPoNumber, items: [] };
      groups.set(item.orderId, g);
    }
    g.items.push(item);
  }
  const out = Array.from(groups.values());
  for (const g of out) g.items.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  out.sort((a, b) => b.items[0].requestedAt.localeCompare(a.items[0].requestedAt));
  return out;
}

/**
 * The approval entries a Local planner booking writes (ruling R13): rejecting one of them takes the
 * order off the trip that booking created. Pure.
 */
export function isLocalTripBookingEntry(c: { kind: ApprovalKind; field?: string | null; label?: string | null }): boolean {
  return (
    c.kind === "PICKUP_PLAN" ||
    (c.kind === "FIELD" && c.field === "courierPartner") ||
    (c.kind === "ACTION" && c.label === "Local trip booked")
  );
}
