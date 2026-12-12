import type { PickupPlan } from "@/lib/pickup-plan-state";
import type { ChangeApproval, PendingApprovalSummary } from "@/lib/change-approvals-state";


export interface SessionUser {
  id: string;
  username: string;
  name: string;
  department: string | null;
  /** True when the user holds "Logistics app desks" on at least one platform. */
  isLogisticsAuthorized: boolean;
  globalPermissions: string[];
  permissions: { channel: string; actions: string[] }[];
}

export type ShipmentStatus =
  | "Pending"
  | "Tracking Assigned"
  | "In Transit"
  | "Appointment Scheduled"
  | "Delivered"
  | "GRN Issue"
  | "Cancelled";

export interface BoxDimensionGroup {
  id: string;
  boxCount: number;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  weightKg: number | null;
  dimensionUnit: string;
  weightUnit: string;
  isRemainder?: boolean;
  label?: string;
  key: string;
}

export interface AppointmentOrder {
  id: string;
  channel: string;
  roPoNumber: string;
  warehouseName: string | null;
  invoiceNo: string | null;
  status: string | null;
  courierStatus: string | null;
  trackingStatus: string | null;
  trackingId: string | null;
  courierPartner: string | null;
  trackingLink: string | null;
  /** Courier docket / CN number: entered only in this app (read-only in the main app). */
  appointmentId: string | null;
  appointmentDate: string | null;
  appointmentSlot: string | null;
  deliveryDate: string | null;
  pickupDate: string | null;
  pickupDone: boolean;
  docsPrinted?: boolean | null;
  boxesPacked?: boolean | null;
  dimensionConfirmed?: boolean | null;
  boxCount: number | null;
  boxDimensions: string | null;
  weightKg: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  dimensionUnit?: string | null;
  weightUnit?: string | null;
  remainderQty?: number | null;
  remainderLengthCm?: number | null;
  remainderWidthCm?: number | null;
  remainderHeightCm?: number | null;
  remainderWeightKg?: number | null;
  boxName?: string | null;
  boxDimensionGroups?: BoxDimensionGroup[];
  comment: string | null;
  grnStatus: string | null;
  grnReport: string | null;
  orderDate: string | null;
  roExpiryDate?: string | null;
  customData?: any;
  createdAt: string;
  updatedAt: string;
  lastUpdatedBy?: string | null;
  deliveryStatus?: string | null;
  personalNote?: string | null;
  personalNoteUpdatedAt?: string | null;
  personalNoteUpdatedBy?: string | null;
  /** Plan v3: fully packed in the main app (Ready to Pickup). */
  isFullyPacked?: boolean;
  /** Plan v3: an appointment slip document is on file. */
  hasAppointmentSlip?: boolean;
  /** Plan v3: when the order was actually picked up (main app dispatch event); null if unknown / not yet. */
  actualPickupDate?: string | null;
  /** Plan v3: planned pickup date kept by this app only (never the main app's pickupDate). */
  pickupPlan?: PickupPlan | null;
  /** Junior logistics changes on this order waiting for the senior ("Needs approval"). */
  pendingApproval?: PendingApprovalSummary | null;
  /** The team's own appointment status set on this order, if any. */
  customStatus?: import("./appointment-status").OrderCustomStatus | null;
  /** Who changed what and how often (Appointment desk lists). */
  journey?: import("./appointment-status").OrderJourney | null;
  /** The active local planner trip this order is booked on ("Trip T-<n>" tag), else null. */
  localTrip?: { id: string; number: number } | null;
  /** Drawer only: the pending changes themselves. */
  pendingApprovals?: ChangeApproval[];
  client?: {
    id: string;
    name: string;
    code: string;
    city: string | null;
    address?: string | null;
  } | null;
  items?: Array<{
    id: string;
    itemName: string | null;
    totalQty: number | null;
    boxCount: number | null;
  }>;
  statusHistory?: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    userName: string | null;
    userRole: string | null;
    reason: string | null;
    timestamp: string;
  }>;
  auditLogs?: Array<{
    id: string;
    action: string;
    fieldChanged: string | null;
    oldValue: string | null;
    newValue: string | null;
    userName: string | null;
    timestamp: string;
  }>;
}

export interface CourierPresetItem {
  id: string;
  name: string;
  urlName: string;
  trackingUrlPattern: string | null;
  isActive: boolean;
  sortOrder: number;
}

export interface DashboardStats {
  totalOrders: number;
  trackingMissing: number;
  inTransit: number;
  appointmentScheduled: number;
  scheduledToday: number;
  delivered: number;
  grnIssues: number;
  pending: number;
  cancelled: number;
  channelCounts?: Record<string, number>;
  upcomingCount?: number;
  upcomingChannelCounts?: Record<string, number>;
  /** Upcoming split by the main app's pickup date (sidebar rail). */
  upcomingMissedCount?: number;
  upcomingYesterdayCount?: number;
  upcomingTodayCount?: number;
  upcomingTomorrowCount?: number;
  upcomingNoPickupDateCount?: number;
  upcomingRoExpiredCount?: number;
  appointmentNoSlipCount?: number;
  appointmentBookedCount?: number;
  appointmentPodPendingCount?: number;
  appointmentUndeliveredCount?: number;
  appointmentRtoCount?: number;
  appointmentDeliveredCount?: number;
  appointmentGrnCount?: number;
  appointmentArchivedCount?: number;
  /** The team's own appointment statuses, each with its order count (one tab each). */
  appointmentCustomStatuses?: import("./appointment-status").AppointmentCustomStatus[];
  bookingCount?: number;
  /** Ready to Pickup split by planned pickup date (sidebar / dashboard / status rail). */
  bookingUnplannedCount?: number;
  /** Ready-to-pickup orders at local stops with no planned pickup date (Local planner badge). */
  localPlannerCount?: number;
  bookingMissedCount?: number;
  bookingTodayCount?: number;
  bookingTomorrowCount?: number;
  bookingLaterCount?: number;
  bookingChannelCounts?: Record<string, number>;
  appointmentCount?: number;
  appointmentChannelCounts?: Record<string, number>;
  activeTotalCount?: number;
  activeChannelCounts?: Record<string, number>;
  warehouses?: string[];
}

/** "booking" is the Ready to Pickup desk (id kept so existing links still work). */
export type ActiveView = "dashboard" | "upcoming" | "booking" | "appointment" | "kanban" | "timeline";
export type QuickDatePreset = "all" | "yesterday" | "today" | "tomorrow" | "this_week" | "overdue" | "unplanned" | "ro_expired";
/** Appointment desk lists: the built-in ones, Delivered, and the team's own statuses ("custom:<id>"). */
export type AppointmentSubview = import("./appointment-status").BuiltinApptSubview | import("./appointment-status").CustomApptSubview;

