/**
 * Appointment desk statuses (pure, client-safe).
 *
 * The status dropdown on the Appointment desk sets one of:
 *   in_transit  · on its way (Not booked / Appointment booked follow the appointment date)
 *   delivered   · opens Mark delivered (POD now, or later: POD pending)
 *   undelivered · RTO   · the shipment milestone (courierStatus), as before
 *   custom:<id> · a status the logistics team created; each one is its own tab
 *
 * Custom statuses live in this app's own tables (lib/server/appointment-statuses.ts).
 */

export const CUSTOM_STATUS_PREFIX = "custom:";

export const BUILTIN_APPT_SUBVIEWS = ["all", "no_slip", "booked", "pod_pending", "undelivered", "rto", "delivered", "grn", "archived"] as const;
/** Read-only record lists (shown with the Delivered layout, not the action rows). */
export const RECORD_APPT_SUBVIEWS = ["delivered", "grn", "archived"] as const;
export function isRecordSubview(v: unknown): boolean {
  return (RECORD_APPT_SUBVIEWS as readonly string[]).includes(String(v));
}
export type BuiltinApptSubview = (typeof BUILTIN_APPT_SUBVIEWS)[number];
export type CustomApptSubview = `custom:${string}`;

const CUSTOM_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function isCustomSubview(v: unknown): v is CustomApptSubview {
  return typeof v === "string" && v.startsWith(CUSTOM_STATUS_PREFIX) && CUSTOM_ID_RE.test(v.slice(CUSTOM_STATUS_PREFIX.length));
}

export function customStatusIdOf(v: string): string | null {
  return isCustomSubview(v) ? v.slice(CUSTOM_STATUS_PREFIX.length) : null;
}

/** A subview from a URL / query string, or null when it is not one. */
export function parseApptSubview(v: unknown): BuiltinApptSubview | CustomApptSubview | null {
  const s = String(v ?? "").trim();
  if ((BUILTIN_APPT_SUBVIEWS as readonly string[]).includes(s)) return s as BuiltinApptSubview;
  return isCustomSubview(s) ? s : null;
}

/** "Waiting at dock" → "waiting-at-dock" (id of a new custom status). */
export function slugForStatus(label: string): string {
  return (
    String(label || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "status"
  );
}

/** Colours a custom status may take (tab badge and dropdown dot). */
export const STATUS_COLORS = ["violet", "sky", "teal", "amber", "orange", "rose", "slate", "lime"] as const;
export type StatusColor = (typeof STATUS_COLORS)[number];

export const STATUS_COLOR_CLASSES: Record<StatusColor, { dot: string; chip: string }> = {
  violet: { dot: "bg-violet-500", chip: "border-violet-200 bg-violet-50 text-violet-800" },
  sky: { dot: "bg-sky-500", chip: "border-sky-200 bg-sky-50 text-sky-800" },
  teal: { dot: "bg-teal-500", chip: "border-teal-200 bg-teal-50 text-teal-800" },
  amber: { dot: "bg-amber-500", chip: "border-amber-200 bg-amber-50 text-amber-900" },
  orange: { dot: "bg-orange-500", chip: "border-orange-200 bg-orange-50 text-orange-800" },
  rose: { dot: "bg-rose-500", chip: "border-rose-200 bg-rose-50 text-rose-800" },
  slate: { dot: "bg-slate-500", chip: "border-slate-200 bg-slate-50 text-slate-700" },
  lime: { dot: "bg-lime-500", chip: "border-lime-200 bg-lime-50 text-lime-800" },
};

export function colorClasses(color: string | null | undefined) {
  return STATUS_COLOR_CLASSES[(STATUS_COLORS as readonly string[]).includes(String(color)) ? (color as StatusColor) : "violet"];
}

export interface AppointmentCustomStatus {
  id: string;
  label: string;
  color: StatusColor;
  position: number;
  createdBy?: string | null;
  /** Orders in it now (stats only). */
  count?: number;
}

/** What an order's current custom status is (lists send it with each order). */
export interface OrderCustomStatus {
  id: string;
  label: string;
  color: StatusColor;
  setAt: string;
  setBy: string | null;
}

export function validateStatusLabel(label: unknown): string | null {
  const s = String(label ?? "").trim();
  if (s.length < 2) return "Give the status a name (at least 2 letters)";
  if (s.length > 40) return "Keep the name under 40 letters";
  const reserved = ["in transit", "delivered", "undelivered", "rto", "pod pending", "not booked", "appointment booked", "all", "all data", "grn", "archived"];
  if (reserved.includes(s.toLowerCase())) return `"${s}" is already a built-in status`;
  return null;
}

/* ───────────────────────── Change history ("journey") ───────────────────────── */

export interface JourneyAudit {
  fieldChanged?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  userName?: string | null;
  action?: string | null;
  timestamp: string | Date;
}

export interface JourneyStatus {
  fromStatus?: string | null;
  toStatus?: string | null;
  userName?: string | null;
  timestamp: string | Date;
}

export interface JourneyEvent {
  at: string;
  by: string;
  field: string;
  label: string;
  from: string | null;
  to: string | null;
}

export interface OrderJourney {
  /** How many changes are on record (audit log + status history). */
  totalChanges: number;
  /** Appointment date changes after it was first set (reschedules). */
  appointmentReschedules: number;
  appointmentHistory: JourneyEvent[];
  /** People who changed the order, most changes first. */
  people: Array<{ name: string; count: number }>;
  /** Changes per field, most first ("Appointment date" × 4). */
  fields: Array<{ label: string; count: number }>;
  /** The latest changes (up to 100), oldest first. */
  events: JourneyEvent[];
  firstAt: string | null;
  lastAt: string | null;
}

const FIELD_LABELS: Record<string, string> = {
  appointmentDate: "Appointment date",
  appointmentSlot: "Appointment slot",
  appointmentId: "Appointment ID",
  trackingId: "Master AWB / LR",
  courierPartner: "Courier",
  courierStatus: "Shipment status",
  status: "Order status",
  deliveryDate: "Delivery date",
  pod: "POD",
  pickupDate: "Pickup date",
  plannedPickupDate: "Planned pickup",
  appointmentStatus: "Appointment status",
  warehouseName: "Warehouse",
  boxCount: "Boxes",
  invoiceNo: "Invoice",
  shippingLabelBarcodes: "Box labels",
  comment: "Comment",
  clearBagNo: "Clear bag",
};

export function fieldLabel(field: string | null | undefined): string {
  const f = String(field || "").trim();
  if (!f) return "Change";
  if (FIELD_LABELS[f]) return FIELD_LABELS[f];
  return f.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

const iso = (d: string | Date) => (d instanceof Date ? d : new Date(d)).toISOString();
const clean = (v: string | null | undefined) => {
  const s = String(v ?? "").trim();
  return !s || s === "(none)" || s === "null" ? null : s;
};

/** Same calendar day (dates stored as ISO strings in the log); a re-save of the same date is not a change. */
function sameDay(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b;
  const da = new Date(a);
  const db = new Date(b);
  if (isNaN(da.getTime()) || isNaN(db.getTime())) return a === b;
  return da.toISOString().slice(0, 10) === db.toISOString().slice(0, 10);
}

/**
 * Who changed what, and how often, from the order's audit log and status history (both apps write
 * them). A status move is usually in both: the status-history row is kept, the audit duplicate
 * (same status, same minute) is dropped.
 */
export function buildOrderJourney(audits: JourneyAudit[], statuses: JourneyStatus[] = []): OrderJourney {
  const events: JourneyEvent[] = [];
  const statusKeys = new Set<string>();
  for (const s of statuses) {
    const at = iso(s.timestamp);
    statusKeys.add(`${String(s.toStatus || "").toLowerCase()}|${at.slice(0, 16)}`);
    events.push({ at, by: s.userName || "System", field: "status", label: "Order status", from: clean(s.fromStatus), to: clean(s.toStatus) });
  }
  for (const a of audits) {
    const at = iso(a.timestamp);
    const field = String(a.fieldChanged || a.action || "change");
    const from = clean(a.oldValue);
    const to = clean(a.newValue);
    if ((field === "status" || a.action === "STATUS_CHANGE") && statusKeys.has(`${String(to || "").toLowerCase()}|${at.slice(0, 16)}`)) continue;
    if (field === "appointmentDate" && sameDay(from, to)) continue;
    events.push({ at, by: a.userName || "System", field, label: fieldLabel(field), from, to });
  }
  events.sort((x, y) => x.at.localeCompare(y.at));

  const appointmentHistory = events.filter((e) => e.field === "appointmentDate");
  const appointmentReschedules = appointmentHistory.filter((e) => e.from).length;
  const tally = (key: (e: JourneyEvent) => string) => {
    const m = new Map<string, number>();
    for (const e of events) m.set(key(e), (m.get(key(e)) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  return {
    totalChanges: events.length,
    appointmentReschedules,
    appointmentHistory,
    people: tally((e) => e.by).map(([name, count]) => ({ name, count })),
    fields: tally((e) => e.label).map(([label, count]) => ({ label, count })),
    // The latest 100 for display; the counts above cover every change
    events: events.slice(-100),
    firstAt: events[0]?.at ?? null,
    lastAt: events[events.length - 1]?.at ?? null,
  };
}

/** Whole days between two dates (null when either is missing). */
export function daysBetween(from: string | Date | null | undefined, to: string | Date | null | undefined): number | null {
  if (!from || !to) return null;
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (isNaN(a) || isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}
