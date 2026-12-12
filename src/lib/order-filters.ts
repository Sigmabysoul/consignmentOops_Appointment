import { Prisma } from "@prisma/client";

/**
 * Universal base condition for active (non-deleted) consignment orders
 */
export const BASE_ORDER_WHERE: Prisma.ConsignmentOrderWhereInput = {
  OR: [{ isDeleted: false }, { isDeleted: null }],
};

/**
 * Orders that never reach the Appointment app: drafts, cancelled and archived. New / Pending
 * orders are shown (Upcoming section, plan v3) so logistics can see pickups coming; an order then
 * stays through In Processing, Packed, In Transit, Delivered and GRN Issue.
 */
export const HIDDEN_FROM_APPOINTMENT_STATUSES = [
  "Draft", "draft", "DRAFT", "Pending Approval",
  "Cancelled", "cancelled", "CANCELLED", "Canceled", "CANCELED",
  "Archive", "archive", "ARCHIVE", "Archived", "archived", "ARCHIVED", "Rejected",
];

/** Applied to every Appointment-app order query (lists, Kanban, dashboard counts). */
export const APPOINTMENT_APP_VISIBILITY: Prisma.ConsignmentOrderWhereInput[] = [
  { OR: [{ isDeleted: false }, { isDeleted: null }] },
  { OR: [{ isArchived: false }, { isArchived: null }] },
  { status: { notIn: HIDDEN_FROM_APPOINTMENT_STATUSES } }, // also excludes a null status
  {
    OR: [
      { courierStatus: null },
      { courierStatus: { notIn: ["Cancelled", "cancelled", "CANCELLED", "Canceled"] } },
    ],
  },
];

/** Same rule for a single loaded order (detail, edit, deliver, POD). */
export function isVisibleInAppointmentApp(order: {
  status?: string | null;
  courierStatus?: string | null;
  isDeleted?: boolean | null;
  isArchived?: boolean | null;
} | null | undefined): boolean {
  if (!order || order.isDeleted || order.isArchived) return false;
  if (!order.status || HIDDEN_FROM_APPOINTMENT_STATUSES.includes(order.status)) return false;
  if (["cancelled", "canceled"].includes(String(order.courierStatus || "").toLowerCase())) return false;
  return true;
}

/**
 * Read-only access (details, documents, POD): every visible order, plus the post-GRN archive the
 * In-Transit desk's Archived tab lists. Changes still use isVisibleInAppointmentApp.
 */
export function isReadableInAppointmentApp(order: {
  status?: string | null;
  courierStatus?: string | null;
  isDeleted?: boolean | null;
  isArchived?: boolean | null;
} | null | undefined): boolean {
  if (isVisibleInAppointmentApp(order)) return true;
  return Boolean(order && !order.isDeleted && ["archive", "archived"].includes(String(order.status || "").toLowerCase()));
}

/*
 * Shared status lists. The Prisma conditions below and the pure predicates further down use the
 * SAME arrays with the SAME exact-match semantics, so a list row and a loaded order can never be
 * classified differently, and the Booking and Appointment desks stay disjoint by construction.
 */
export const IN_TRANSIT_COURIER_STATUSES = [
  "In Transit", "in transit", "IN TRANSIT", "Dispatched", "dispatched", "SHIPPED", "shipped",
];
export const IN_TRANSIT_ORDER_STATUSES = ["In Transit", "in transit", "IN TRANSIT", "Dispatched", "dispatched"];
export const DELIVERED_STATUSES = ["Delivered", "delivered", "DELIVERED"];
/**
 * Delivery exceptions set from the Appointment desk (courierStatus, the shipment milestone this app
 * owns; the main app already offers "RTO" there). The order was picked up, so it stays on the
 * Appointment desk, in its own list: Undelivered (can still be delivered or go RTO) and RTO (final
 * for this desk, only listed).
 */
export const UNDELIVERED_STATUS = "Undelivered";
export const RTO_STATUS = "RTO";
export const UNDELIVERED_STATUSES = ["Undelivered", "undelivered", "UNDELIVERED"];
export const RTO_STATUSES = ["RTO", "rto", "Rto"];
const DELIVERY_EXCEPTION_STATUSES = [...UNDELIVERED_STATUSES, ...RTO_STATUSES];
/**
 * Marked delivered by logistics, POD not uploaded yet. Still open: it stays on the Appointment desk
 * (and in the main app's In Transit tab) and becomes Delivered only when the POD is uploaded.
 */
export const POD_PENDING_STATUSES = ["POD Pending", "POD PENDING", "pod pending"];
export const POD_PENDING_STATUS = "POD Pending";
export const GRN_ISSUE_STATUSES = ["GRN Issue", "GRN ISSUE", "grn issue"];
export const PACKED_ORDER_STATUSES = ["Packed", "packed", "PACKED"];
const BOOKING_EXCLUDED_COURIER_STATUSES = [
  ...IN_TRANSIT_COURIER_STATUSES, ...DELIVERY_EXCEPTION_STATUSES, ...DELIVERED_STATUSES, "Cancelled", "cancelled", ...GRN_ISSUE_STATUSES,
];
const BOOKING_EXCLUDED_ORDER_STATUSES = [
  ...IN_TRANSIT_ORDER_STATUSES, ...POD_PENDING_STATUSES, ...DELIVERED_STATUSES, "Cancelled", "CANCELLED", "Archive", "ARCHIVED",
  ...GRN_ISSUE_STATUSES,
];
const APPOINTMENT_CLOSED_ORDER_STATUSES = [
  "Cancelled", "CANCELLED", "Archive", "ARCHIVED", ...DELIVERED_STATUSES, ...GRN_ISSUE_STATUSES,
];
const APPOINTMENT_CLOSED_COURIER_STATUSES = ["Cancelled", "CANCELLED", ...DELIVERED_STATUSES, ...GRN_ISSUE_STATUSES];

/**
 * customData.fulfilmentStatus is not "Dispatched". A bare JSON-path NOT drops rows that lack the
 * key (SQL NULL), so the "key missing / JSON null" case is matched explicitly.
 */
const FULFILMENT_NOT_DISPATCHED: Prisma.ConsignmentOrderWhereInput = {
  OR: [
    { customData: { path: ["fulfilmentStatus"], equals: Prisma.AnyNull } },
    { NOT: { customData: { path: ["fulfilmentStatus"], equals: "Dispatched" } } },
  ],
};

/** Any App 1 dispatch marker (BoxTrace / courier milestone / pickupDone / fulfilment Dispatched). */
export const IN_TRANSIT_MARKER_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [
    { courierStatus: { in: IN_TRANSIT_COURIER_STATUSES } },
    { courierStatus: { in: DELIVERY_EXCEPTION_STATUSES } },
    { status: { in: IN_TRANSIT_ORDER_STATUSES } },
    { status: { in: POD_PENDING_STATUSES } },
    { pickupDone: true },
    { customData: { path: ["fulfilmentStatus"], equals: "Dispatched" } },
  ],
};

/** Exact negation of IN_TRANSIT_MARKER_CONDITION plus delivered / cancelled / GRN exclusions. */
const NOT_DISPATCHED_CONDITIONS: Prisma.ConsignmentOrderWhereInput[] = [
  { pickupDone: false },
  {
    OR: [
      { courierStatus: null },
      { courierStatus: "" },
      { courierStatus: { notIn: BOOKING_EXCLUDED_COURIER_STATUSES } },
    ],
  },
  {
    OR: [
      { status: null },
      { status: "" },
      { status: { notIn: BOOKING_EXCLUDED_ORDER_STATUSES } },
    ],
  },
  FULFILMENT_NOT_DISPATCHED,
];

/*
 * Plan v3 sections. Every visible, not-yet-dispatched order is in exactly one of Upcoming /
 * Ready to Pickup; dispatched (picked-up) orders are on the Appointment desk.
 *
 * "Fully packed" is what the main app writes when the packer scans the last box
 * (consignment/src/app/api/packer/scan/route.ts): boxesPacked = true, status "Packed",
 * customData.fulfilmentStatus "Packed".
 */
export const FULLY_PACKED_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [
    { boxesPacked: true },
    { status: { in: PACKED_ORDER_STATUSES } },
    { customData: { path: ["fulfilmentStatus"], equals: "Packed" } },
  ],
};

/** Exact negation of FULLY_PACKED_CONDITION (null-safe). */
export const NOT_FULLY_PACKED_CONDITIONS: Prisma.ConsignmentOrderWhereInput[] = [
  { boxesPacked: false },
  { OR: [{ status: null }, { status: { notIn: PACKED_ORDER_STATUSES } }] },
  {
    OR: [
      { customData: { path: ["fulfilmentStatus"], equals: Prisma.AnyNull } },
      { NOT: { customData: { path: ["fulfilmentStatus"], equals: "Packed" } } },
    ],
  },
];

/**
 * Ready to Pickup (the "booking" desk): fully packed in the main app and not yet picked up
 * (not in transit / delivered / cancelled / GRN). The truck is booked from here.
 */
export const BOOKING_FILTER_CONDITIONS: Prisma.ConsignmentOrderWhereInput[] = [
  FULLY_PACKED_CONDITION,
  ...NOT_DISPATCHED_CONDITIONS,
];

/** Upcoming: New / In Processing orders that are not fully packed yet (pickups to plan for). */
export const UPCOMING_FILTER_CONDITIONS: Prisma.ConsignmentOrderWhereInput[] = [
  ...NOT_FULLY_PACKED_CONDITIONS,
  ...NOT_DISPATCHED_CONDITIONS,
];

/** OrderDocument.docType values of an appointment slip (same as the APPOINTMENT_SLIP slot in order-documents.ts). */
export const APPOINTMENT_SLIP_DOC_TYPES = ["APPOINTMENT_SLIP", "APPOINTMENT_PASS"];

/** Appointment desk split: undelivered (delivery attempt failed / refused), not RTO yet. */
export const APPOINTMENT_UNDELIVERED_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  courierStatus: { in: UNDELIVERED_STATUSES },
};
/** Appointment desk split: returned to origin. */
export const APPOINTMENT_RTO_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  courierStatus: { in: RTO_STATUSES },
};
const NOT_DELIVERY_EXCEPTION: Prisma.ConsignmentOrderWhereInput = {
  OR: [{ courierStatus: null }, { courierStatus: { notIn: DELIVERY_EXCEPTION_STATUSES } }],
};
/** Appointment desk split: marked delivered, POD still to upload. */
export const APPOINTMENT_POD_PENDING_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  AND: [{ status: { in: POD_PENDING_STATUSES } }, NOT_DELIVERY_EXCEPTION],
};
const NOT_POD_PENDING: Prisma.ConsignmentOrderWhereInput = {
  AND: [{ OR: [{ status: null }, { status: { notIn: POD_PENDING_STATUSES } }] }, NOT_DELIVERY_EXCEPTION],
};
/** On its way: not POD pending, not Undelivered / RTO (where a custom status applies). */
export const APPOINTMENT_OPEN_CONDITION = NOT_POD_PENDING;
/**
 * Appointment desk: Delivered (with the POD). Not limited to in-transit orders: delivered orders
 * stay here as the team's record of what they got delivered (GRN Issue orders included).
 */
export const APPOINTMENT_DELIVERED_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [{ status: { in: DELIVERED_STATUSES } }, { courierStatus: { in: DELIVERED_STATUSES } }],
};
/**
 * Appointment desk split: picked up, appointment NOT booked yet (needs action).
 * The slip is optional: an appointment counts as booked as soon as its date is entered,
 * with or without a slip. Not booked = no appointment date AND no slip.
 */
export const APPOINTMENT_NO_SLIP_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    NOT_POD_PENDING,
    { appointmentDate: null },
    { documents: { none: { docType: { in: APPOINTMENT_SLIP_DOC_TYPES, mode: "insensitive" } } } },
  ],
};
/** Appointment desk split: appointment booked (date entered or slip on file), not yet marked delivered. */
export const APPOINTMENT_HAS_SLIP_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    NOT_POD_PENDING,
    {
      OR: [
        { appointmentDate: { not: null } },
        { documents: { some: { docType: { in: APPOINTMENT_SLIP_DOC_TYPES, mode: "insensitive" } } } },
      ],
    },
  ],
};
/** Same names, clearer meaning (the "no_slip" key stays for old links). */
export const APPOINTMENT_NOT_BOOKED_CONDITION = APPOINTMENT_NO_SLIP_CONDITION;
export const APPOINTMENT_BOOKED_CONDITION = APPOINTMENT_HAS_SLIP_CONDITION;

/**
 * Appointment desk: GRN (the main app's GRN Issue tab: delivered, the client's GRN flagged a
 * shortage / damage). Not limited to in-transit orders, like Delivered.
 */
export const GRN_TAB_STATUSES = [...GRN_ISSUE_STATUSES, "Shortage", "Damaged"];
export const APPOINTMENT_GRN_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [{ status: { in: GRN_TAB_STATUSES, mode: "insensitive" } }, { courierStatus: { in: GRN_ISSUE_STATUSES } }],
};
/**
 * Appointment desk: Archived. Orders the main app archived after the GRN (clear or resolved):
 * status "Archive". Cancelled / rejected orders never shipped, so they are left out. These rows are
 * hidden everywhere else in this app (APPOINTMENT_APP_VISIBILITY), so this list has its own base.
 */
export const ARCHIVED_TAB_STATUSES = ["Archive", "archive", "ARCHIVE", "Archived", "archived", "ARCHIVED"];
export const APPOINTMENT_ARCHIVED_VISIBILITY: Prisma.ConsignmentOrderWhereInput[] = [
  { OR: [{ isDeleted: false }, { isDeleted: null }] },
  { status: { in: ARCHIVED_TAB_STATUSES } },
];

export const APPOINTMENT_SUBVIEWS = ["all", "no_slip", "booked", "pod_pending", "undelivered", "rto", "delivered", "grn", "archived"] as const;

/**
 * The where-condition of one Appointment desk list (built-in lists; custom statuses and Delivered
 * are built in the orders route). Not booked / Appointment booked leave out orders that carry a
 * custom status: those sit in their own tab.
 */
export function appointmentSubviewCondition(view: AppointmentSubview, customOrderIds: string[] = []): Prisma.ConsignmentOrderWhereInput {
  const noCustom = customOrderIds.length ? [{ id: { notIn: customOrderIds } }] : [];
  switch (view) {
    case "all": return {}; // every in-transit order (custom statuses included), none delivered
    case "grn": return APPOINTMENT_GRN_CONDITION;
    case "no_slip": return { AND: [APPOINTMENT_NO_SLIP_CONDITION, ...noCustom] };
    case "delivered": return APPOINTMENT_DELIVERED_CONDITION;
    case "booked": return { AND: [APPOINTMENT_HAS_SLIP_CONDITION, ...noCustom] };
    case "pod_pending": return APPOINTMENT_POD_PENDING_CONDITION;
    case "undelivered": return APPOINTMENT_UNDELIVERED_CONDITION;
    case "rto": return APPOINTMENT_RTO_CONDITION;
    default: return APPOINTMENT_NO_SLIP_CONDITION;
  }
}
export type AppointmentSubview = import("./types").AppointmentSubview;

/**
 * Orders whose actual pickup (dispatch) happened inside `range`. The main app records the
 * dispatch as a status change to In Transit / Dispatched, or as pickupDone = true in the audit log
 * (same events its own audit timeline uses).
 */
export function actualPickupInRange(range: { gte?: Date; lt?: Date }): Prisma.ConsignmentOrderWhereInput {
  return {
    OR: [
      { statusHistory: { some: { toStatus: { in: IN_TRANSIT_ORDER_STATUSES, mode: "insensitive" }, timestamp: range } } },
      { auditLogs: { some: { fieldChanged: "pickupDone", newValue: { in: ["true", "1"] }, timestamp: range } } },
      {
        auditLogs: {
          some: { action: "STATUS_CHANGE", newValue: { in: IN_TRANSIT_ORDER_STATUSES, mode: "insensitive" }, timestamp: range },
        },
      },
    ],
  };
}

/** Earliest dispatch event among loaded history rows; null when none is on record. Mirrors actualPickupInRange. */
export function getActualPickupDate(o: {
  statusHistory?: Array<{ toStatus?: string | null; timestamp?: string | Date | null }> | null;
  auditLogs?: Array<{ action?: string | null; fieldChanged?: string | null; newValue?: string | null; timestamp?: string | Date | null }> | null;
}): Date | null {
  const transit = IN_TRANSIT_ORDER_STATUSES.map((x) => x.toLowerCase());
  const times: number[] = [];
  for (const h of o.statusHistory || []) {
    if (transit.includes(lc(h.toStatus)) && h.timestamp) times.push(new Date(h.timestamp).getTime());
  }
  for (const a of o.auditLogs || []) {
    const isPickup = a.fieldChanged === "pickupDone" && ["true", "1"].includes(String(a.newValue ?? ""));
    const isTransit = a.action === "STATUS_CHANGE" && transit.includes(lc(a.newValue));
    if ((isPickup || isTransit) && a.timestamp) times.push(new Date(a.timestamp).getTime());
  }
  const valid = times.filter((t) => !isNaN(t));
  return valid.length ? new Date(Math.min(...valid)) : null;
}

/**
 * Filter conditions for the Appointment Desk:
 * Rule 2: Only orders that have been in transit / dispatched / shipped
 * Exclude delivered, GRN Issue and cancelled orders
 */
export const APPOINTMENT_FILTER_CONDITIONS: Prisma.ConsignmentOrderWhereInput[] = [
  IN_TRANSIT_MARKER_CONDITION,
  {
    OR: [
      { status: null },
      { status: "" },
      { status: { notIn: APPOINTMENT_CLOSED_ORDER_STATUSES } },
    ],
  },
  {
    OR: [
      { courierStatus: null },
      { courierStatus: "" },
      { courierStatus: { notIn: APPOINTMENT_CLOSED_COURIER_STATUSES } },
    ],
  },
];

/* ───────────────────────── Pure predicates (same rules, one loaded order) ───────────────────────── */

export interface OrderStageFields {
  status?: string | null;
  courierStatus?: string | null;
  pickupDone?: boolean | null;
  docsPrinted?: boolean | null;
  boxesPacked?: boolean | null;
  customData?: unknown;
  documents?: Array<{ docType?: string | null }> | null;
  trackingId?: string | null;
  appointmentDate?: string | Date | null;
  pickupDate?: string | Date | null;
  grnStatus?: string | null;
  isArchived?: boolean | null;
}

const inList = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);
const lc = (v: unknown) => String(v ?? "").trim().toLowerCase();
const fulfilmentOf = (o: OrderStageFields) => (o.customData as Record<string, unknown> | null | undefined)?.fulfilmentStatus;

/** Mirrors IN_TRANSIT_MARKER_CONDITION. */
export function hasInTransitMarker(o: OrderStageFields): boolean {
  return (
    inList(IN_TRANSIT_COURIER_STATUSES, o.courierStatus) ||
    inList(DELIVERY_EXCEPTION_STATUSES, o.courierStatus) ||
    inList(IN_TRANSIT_ORDER_STATUSES, o.status) ||
    inList(POD_PENDING_STATUSES, o.status) ||
    o.pickupDone === true ||
    fulfilmentOf(o) === "Dispatched"
  );
}

/** Mirrors APPOINTMENT_FILTER_CONDITIONS: the order is in transit and still open on the Appointment desk. */
export function isOnAppointmentDesk(o: OrderStageFields): boolean {
  return (
    hasInTransitMarker(o) &&
    !inList(APPOINTMENT_CLOSED_ORDER_STATUSES, o.status) &&
    !inList(APPOINTMENT_CLOSED_COURIER_STATUSES, o.courierStatus)
  );
}

/** Mirrors the printed branch of BOOKING_FILTER_CONDITIONS (documents only when loaded). */
export function isPackagingSlipPrinted(o: OrderStageFields): boolean {
  const custom = (o.customData as Record<string, any> | null | undefined) || {};
  return (
    o.docsPrinted === true ||
    custom.documentPrintStatus?.PACKAGING_SLIP?.isPrinted === true ||
    custom.packagingSlipPrinted === true ||
    !!o.documents?.some((d) => d?.docType === "PACKAGING_SLIP")
  );
}

/** Mirrors NOT_DISPATCHED_CONDITIONS. */
function isNotDispatched(o: OrderStageFields): boolean {
  return (
    !o.pickupDone &&
    !inList(BOOKING_EXCLUDED_COURIER_STATUSES, o.courierStatus) &&
    !inList(BOOKING_EXCLUDED_ORDER_STATUSES, o.status) &&
    fulfilmentOf(o) !== "Dispatched"
  );
}

/** Mirrors FULLY_PACKED_CONDITION. */
export function isFullyPacked(o: OrderStageFields): boolean {
  return o.boxesPacked === true || inList(PACKED_ORDER_STATUSES, o.status) || fulfilmentOf(o) === "Packed";
}

/** Mirrors BOOKING_FILTER_CONDITIONS (Ready to Pickup). Never true together with isOnAppointmentDesk. */
export function isOnBookingDesk(o: OrderStageFields): boolean {
  return isFullyPacked(o) && isNotDispatched(o);
}

/** Mirrors UPCOMING_FILTER_CONDITIONS. Never true together with isOnBookingDesk / isOnAppointmentDesk. */
export function isOnUpcomingDesk(o: OrderStageFields): boolean {
  return !isFullyPacked(o) && isNotDispatched(o);
}

/** Marked delivered, POD not uploaded yet. Mirrors APPOINTMENT_POD_PENDING_CONDITION. */
export function isPodPendingOrder(o: OrderStageFields): boolean {
  return inList(POD_PENDING_STATUSES, o.status) && !isUndeliveredOrder(o) && !isRtoOrder(o);
}

/** Mirrors APPOINTMENT_UNDELIVERED_CONDITION. */
export function isUndeliveredOrder(o: OrderStageFields): boolean {
  return inList(UNDELIVERED_STATUSES, o.courierStatus);
}

/** Mirrors APPOINTMENT_RTO_CONDITION. */
export function isRtoOrder(o: OrderStageFields): boolean {
  return inList(RTO_STATUSES, o.courierStatus);
}

export type DeliveryOutcomeTarget = "UNDELIVERED" | "RTO";

/**
 * Moves allowed from the Appointment desk: an open, booked-or-not, not-delivered order →
 * Undelivered or RTO; Undelivered → RTO. RTO is final here (Delivered from Undelivered goes
 * through Mark delivered). Returns the refusal message, or null when allowed.
 */
export function deliveryOutcomeRefusal(o: OrderStageFields, target: DeliveryOutcomeTarget): string | null {
  if (isClosedOrder(o)) return `This order is already "${o.status || o.courierStatus}".`;
  if (!isOnAppointmentDesk(o)) return "Only picked-up (in transit) orders can be moved to Undelivered or RTO.";
  if (isRtoOrder(o)) return "This order is already RTO.";
  if (target === "UNDELIVERED" && isUndeliveredOrder(o)) return "This order is already Undelivered.";
  if (isPodPendingOrder(o)) return "This order was marked delivered (POD pending); upload the POD instead.";
  return null;
}

/** True when an appointment slip is among the loaded documents (the slip part of APPOINTMENT_HAS_SLIP_CONDITION). */
export function hasAppointmentSlip(o: OrderStageFields): boolean {
  return !!o.documents?.some((d) => APPOINTMENT_SLIP_DOC_TYPES.includes(String(d?.docType || "").toUpperCase()));
}

/** Appointment booked: a date was entered or a slip is on file (mirrors APPOINTMENT_HAS_SLIP_CONDITION). */
export function isAppointmentBooked(o: OrderStageFields & { appointmentDate?: Date | string | null }): boolean {
  return Boolean(o.appointmentDate) || hasAppointmentSlip(o);
}

export function isGrnIssueOrder(o: OrderStageFields): boolean {
  return lc(o.grnStatus).includes("issue") || lc(o.status).includes("grn issue") || lc(o.courierStatus).includes("grn issue");
}

/** Delivered comes only from the status / courier milestone written with the POD (never deliveryDate alone). */
export function isDeliveredOrder(o: OrderStageFields): boolean {
  return inList(DELIVERED_STATUSES, o.status) || inList(DELIVERED_STATUSES, o.courierStatus);
}

/** Delivered / GRN Issue / archived / cancelled: App 2 must not move it to any other stage. */
export function isClosedOrder(o: OrderStageFields): boolean {
  return (
    !!o.isArchived ||
    isDeliveredOrder(o) ||
    isGrnIssueOrder(o) ||
    ["archive", "archived", "cancelled", "canceled", "delivered"].includes(lc(o.status)) ||
    ["cancelled", "canceled", "delivered"].includes(lc(o.courierStatus))
  );
}

/** Past Due (Golden Rule 9): pickup date before today (IST) and not yet in transit / closed. */
export function isPastDueOrder(o: OrderStageFields, todayStartIst: Date): boolean {
  if (!o.pickupDate) return false;
  const pickup = new Date(o.pickupDate as any);
  return !isNaN(pickup.getTime()) && pickup.getTime() < todayStartIst.getTime() && isNotDispatched(o);
}

/* ───────────────────────── Kanban stages (one partition, server counts + client columns) ───────────────────────── */

/**
 * Every visible order is in exactly one stage. "upcoming" (New / In Processing, not fully packed
 * and not booked yet) is not a board column: "Remaining · To book" holds only fully packed orders,
 * the ones logistics can actually book.
 */
export const KANBAN_STAGES = ["upcoming", "remaining", "booked", "in_transit", "delivered", "grn_issue"] as const;
export type KanbanStage = (typeof KANBAN_STAGES)[number];
/** The stages shown as Kanban columns (and fetched / counted by the Kanban list API). */
export const KANBAN_BOARD_STAGES = ["remaining", "booked", "in_transit", "delivered", "grn_issue"] as const satisfies readonly KanbanStage[];
const BOOKED_COURIER_MILESTONES = ["Tracking Assigned", "Appointment Scheduled"];

function isBookedOrder(o: OrderStageFields): boolean {
  return (
    !!(o.trackingId && o.trackingId !== "") ||
    (o.appointmentDate !== null && o.appointmentDate !== undefined) ||
    BOOKED_COURIER_MILESTONES.some((m) => m.toLowerCase() === String(o.courierStatus ?? "").toLowerCase())
  );
}

/** GRN Issue → Delivered → In Transit (same marker as the Appointment desk) → Booked → Remaining (packed) / Upcoming. */
export function getKanbanStage(o: OrderStageFields): KanbanStage {
  if (isGrnIssueOrder(o)) return "grn_issue";
  if (isDeliveredOrder(o)) return "delivered";
  if (hasInTransitMarker(o)) return "in_transit";
  if (isBookedOrder(o)) return "booked";
  return isFullyPacked(o) ? "remaining" : "upcoming";
}

const GRN_ISSUE_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [
    { grnStatus: { contains: "issue", mode: "insensitive" } },
    { status: { contains: "grn issue", mode: "insensitive" } },
    { courierStatus: { contains: "grn issue", mode: "insensitive" } },
  ],
};
// Null-safe negations (a NOT on a NULL column is NULL in SQL and would silently drop the row)
const NOT_GRN_ISSUE: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    { OR: [{ grnStatus: null }, { NOT: { grnStatus: { contains: "issue", mode: "insensitive" } } }] },
    { OR: [{ status: null }, { NOT: { status: { contains: "grn issue", mode: "insensitive" } } }] },
    { OR: [{ courierStatus: null }, { NOT: { courierStatus: { contains: "grn issue", mode: "insensitive" } } }] },
  ],
};
const DELIVERED_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [{ status: { in: DELIVERED_STATUSES } }, { courierStatus: { in: DELIVERED_STATUSES } }],
};
const NOT_DELIVERED: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    { OR: [{ status: null }, { status: { notIn: DELIVERED_STATUSES } }] },
    { OR: [{ courierStatus: null }, { courierStatus: { notIn: DELIVERED_STATUSES } }] },
  ],
};
const NOT_IN_TRANSIT_MARKER: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    { pickupDone: false },
    { OR: [{ courierStatus: null }, { courierStatus: { notIn: IN_TRANSIT_COURIER_STATUSES } }] },
    { OR: [{ status: null }, { status: { notIn: [...IN_TRANSIT_ORDER_STATUSES, ...POD_PENDING_STATUSES] } }] },
    FULFILMENT_NOT_DISPATCHED,
  ],
};
const BOOKED_CONDITION: Prisma.ConsignmentOrderWhereInput = {
  OR: [
    { AND: [{ trackingId: { not: null } }, { NOT: { trackingId: "" } }] },
    { appointmentDate: { not: null } },
    { courierStatus: { in: BOOKED_COURIER_MILESTONES, mode: "insensitive" } },
  ],
};
const NOT_BOOKED: Prisma.ConsignmentOrderWhereInput = {
  AND: [
    { OR: [{ trackingId: null }, { trackingId: "" }] },
    { appointmentDate: null },
    { OR: [{ courierStatus: null }, { NOT: { courierStatus: { in: BOOKED_COURIER_MILESTONES, mode: "insensitive" } } }] },
  ],
};

/** Prisma twin of getKanbanStage: the six conditions partition every visible order. */
export const KANBAN_STAGE_CONDITIONS: Record<KanbanStage, Prisma.ConsignmentOrderWhereInput> = {
  grn_issue: GRN_ISSUE_CONDITION,
  delivered: { AND: [NOT_GRN_ISSUE, DELIVERED_CONDITION] },
  in_transit: { AND: [NOT_GRN_ISSUE, NOT_DELIVERED, IN_TRANSIT_MARKER_CONDITION] },
  booked: { AND: [NOT_GRN_ISSUE, NOT_DELIVERED, NOT_IN_TRANSIT_MARKER, BOOKED_CONDITION] },
  remaining: { AND: [NOT_GRN_ISSUE, NOT_DELIVERED, NOT_IN_TRANSIT_MARKER, NOT_BOOKED, FULLY_PACKED_CONDITION] },
  upcoming: { AND: [NOT_GRN_ISSUE, NOT_DELIVERED, NOT_IN_TRANSIT_MARKER, NOT_BOOKED, ...NOT_FULLY_PACKED_CONDITIONS] },
};

/* ───────────────────────── Metric cards: one definition for the count and the list ───────────────────────── */

export const METRIC_KEYS = [
  "tracking_missing", "in_transit", "scheduled_today", "appointment_scheduled",
  "delivered", "grn_issues", "pending", "cancelled",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

/** Conditions behind each dashboard metric; `null` for an unknown key. `todayStart`/`tomorrowStart` are IST. */
export function getMetricConditions(
  metric: string | null | undefined,
  window: { todayStart: Date; tomorrowStart: Date }
): Prisma.ConsignmentOrderWhereInput[] | null {
  switch (metric) {
    case "tracking_missing":
      return [
        { OR: [{ trackingId: null }, { trackingId: "" }] },
        { OR: [{ status: null }, { status: "" }, { status: { notIn: APPOINTMENT_CLOSED_ORDER_STATUSES } }] },
      ];
    case "in_transit":
      return [...APPOINTMENT_FILTER_CONDITIONS];
    case "scheduled_today":
      return [{ appointmentDate: { gte: window.todayStart, lt: window.tomorrowStart } }];
    case "appointment_scheduled":
      return [
        {
          OR: [
            { appointmentId: { not: null, notIn: [""] } },
            { appointmentDate: { not: null } },
            { courierStatus: { in: ["Appointment Scheduled", "appointment scheduled"] } },
          ],
        },
      ];
    case "delivered":
      return [DELIVERED_CONDITION];
    case "grn_issues":
      return [GRN_ISSUE_CONDITION];
    case "pending":
      return [
        {
          OR: [
            { courierStatus: null },
            { courierStatus: "" },
            { courierStatus: { in: ["Pending", "pending", "PENDING"] } },
            { status: null },
            { status: "" },
            { status: { in: ["Draft", "draft", "DRAFT", "Pending", "pending", "Scheduled", "InProgress", "In Progress", "New", "new"] } },
          ],
        },
        ...NOT_DISPATCHED_CONDITIONS,
      ];
    case "cancelled":
      return [
        {
          OR: [
            { status: { in: ["Cancelled", "cancelled", "CANCELLED", "CANCELED"] } },
            { courierStatus: { in: ["Cancelled", "cancelled", "CANCELLED"] } },
          ],
        },
      ];
    default:
      return null;
  }
}

/** Past Due (Golden Rule 9) as Prisma conditions; mirrors isPastDueOrder. */
export function getPastDueConditions(todayStartIst: Date): Prisma.ConsignmentOrderWhereInput[] {
  return [{ pickupDate: { lt: todayStartIst } }, ...NOT_DISPATCHED_CONDITIONS];
}

/* ───────────────────────── PATCH /api/orders/[id] status rules ───────────────────────── */

/**
 * The only shipment milestones this app writes, and only to courierStatus (never to status).
 * In Transit / pickupDone come only from the main app's BoxTrace dual-scan gate; Delivered only
 * from POST /api/orders/[id]/deliver with a POD; GRN Issue only from the main app's GRN desk;
 * cancellation only from the main app with an Admin OTP.
 */
export const APP2_COURIER_MILESTONES = ["Pending", "Tracking Assigned", "Appointment Scheduled"] as const;

export type StatusPatchResult =
  | { ok: true; courierStatus?: string }
  | { ok: false; httpStatus: number; code: string; error: string };

function refusalForTarget(target: string): StatusPatchResult | null {
  const t = target.toLowerCase();
  if (t === "grn issue" || t === "shortage" || t === "damaged") {
    return { ok: false, httpStatus: 400, code: "GRN_VIA_MAIN_APP", error: "GRN issues are raised in the main consignment app's GRN desk, not here." };
  }
  if (t === "cancelled" || t === "canceled") {
    return { ok: false, httpStatus: 400, code: "CANCEL_VIA_MAIN_APP", error: "Orders are cancelled only in the main consignment app (Admin OTP)." };
  }
  if (t === "delivered") {
    return { ok: false, httpStatus: 400, code: "POD_REQUIRED", error: "Use Mark Delivered and upload the POD (proof of delivery) to mark this order Delivered." };
  }
  if (t === "in transit" || t === "dispatched" || t === "shipped") {
    return { ok: false, httpStatus: 400, code: "DISPATCH_VIA_BOXTRACE", error: "In Transit is set only by the BoxTrace dual-scan dispatch gate in the main consignment app." };
  }
  return null;
}

/** Validates the status-related fields of a PATCH body against the loaded order. Pure. */
export function evaluateStatusPatch(
  existing: OrderStageFields,
  body: Record<string, unknown>
): StatusPatchResult {
  if (body.grnStatus !== undefined || body.grnReport !== undefined) {
    return { ok: false, httpStatus: 400, code: "GRN_VIA_MAIN_APP", error: "GRN fields are managed by the main consignment app's GRN desk." };
  }
  if (body.pickupDone !== undefined && body.pickupDone !== null && Boolean(body.pickupDone) !== Boolean(existing.pickupDone)) {
    return { ok: false, httpStatus: 400, code: "DISPATCH_VIA_BOXTRACE", error: "Pickup / In Transit is recorded only by the BoxTrace dual-scan dispatch gate in the main consignment app." };
  }

  // The order status belongs to the main app: an unchanged / empty value is ignored, any change refused.
  if (body.status !== undefined && body.status !== null) {
    const target = String(body.status).trim();
    if (target && lc(target) !== lc(existing.status)) {
      return (
        refusalForTarget(target) || {
          ok: false, httpStatus: 400, code: "STATUS_VIA_MAIN_APP",
          error: "The order status is managed by the main consignment app. Update the shipment milestone instead.",
        }
      );
    }
  }

  if (body.courierStatus !== undefined) {
    const target = body.courierStatus === null ? "" : String(body.courierStatus).trim();
    if (lc(target) === lc(existing.courierStatus)) return { ok: true };
    const refused = refusalForTarget(target);
    if (refused) return refused;
    if (isClosedOrder(existing)) {
      return {
        ok: false, httpStatus: 409, code: "ORDER_CLOSED",
        error: `This order is already "${existing.status || existing.courierStatus}"; its shipment milestone can no longer change here.`,
      };
    }
    const milestone = APP2_COURIER_MILESTONES.find((m) => m.toLowerCase() === target.toLowerCase());
    if (!milestone) {
      return {
        ok: false, httpStatus: 400, code: "INVALID_COURIER_STATUS",
        error: `Shipment status must be one of: ${APP2_COURIER_MILESTONES.join(", ")}.`,
      };
    }
    return { ok: true, courierStatus: milestone };
  }
  return { ok: true };
}

/**
 * Helper to build complete WHERE clause for booking orders
 */
export function getBookingWhereInput(additionalWhere?: Prisma.ConsignmentOrderWhereInput): Prisma.ConsignmentOrderWhereInput {
  return {
    AND: [
      BASE_ORDER_WHERE,
      ...BOOKING_FILTER_CONDITIONS,
      ...(additionalWhere ? [additionalWhere] : []),
    ],
  };
}

/**
 * Helper to build complete WHERE clause for appointment (in-transit) orders
 */
export function getAppointmentWhereInput(additionalWhere?: Prisma.ConsignmentOrderWhereInput): Prisma.ConsignmentOrderWhereInput {
  return {
    AND: [
      BASE_ORDER_WHERE,
      ...APPOINTMENT_FILTER_CONDITIONS,
      ...(additionalWhere ? [additionalWhere] : []),
    ],
  };
}
