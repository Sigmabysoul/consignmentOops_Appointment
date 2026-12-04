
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
  docketId?: string | null;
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
  bookingCount?: number;
  bookingChannelCounts?: Record<string, number>;
  appointmentCount?: number;
  appointmentChannelCounts?: Record<string, number>;
  activeTotalCount?: number;
  activeChannelCounts?: Record<string, number>;
  warehouses?: string[];
}

export type ActiveView = "booking" | "appointment" | "kanban" | "timeline";
export type QuickDatePreset = "all" | "yesterday" | "today" | "tomorrow" | "this_week" | "overdue";

