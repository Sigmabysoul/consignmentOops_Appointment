/**
 * Permission checks for the Appointment app.
 *
 * There are no roles and no username rules. Access comes from the grants a user holds in the
 * shared database, set in the Consignment app (Admin → Users). The permission keys below are
 * the ones defined in consignment/src/config/permissions.catalog.ts ("Logistics (App 2)" group);
 * this app only reads them.
 *
 *   logistics.desk  open this app and work on that platform's orders
 *   courier.book    change courier, AWB / tracking and appointment details
 *   delivery.mark   mark an order Delivered
 *
 * Every channel action also requires order.view on the same platform, as in Consignment.
 */
import { normalizeChannelCode } from "./channel-aliases";

export type LogisticsAction = "logistics.desk" | "courier.book" | "delivery.mark";

const ORDER_VIEW = "order.view";
/** Consignment's global permission for user administration — shown as "Administrator" here. */
const USERS_MANAGE = "users.manage";

export interface PermissionRow {
  channel: string;
  actions: string[];
}

export interface PermissionHolder {
  globalPermissions?: string[] | null;
  permissions?: PermissionRow[] | null;
}

function rowAllows(row: PermissionRow, action: LogisticsAction): boolean {
  const actions = row.actions || [];
  return actions.includes(ORDER_VIEW) && actions.includes(action);
}

/** Platform codes (normalised) on which the user holds `action`. */
export function channelsWith(user: PermissionHolder | null | undefined, action: LogisticsAction): string[] {
  if (!user) return [];
  const set = new Set<string>();
  for (const row of user.permissions || []) {
    if (rowAllows(row, action)) set.add(normalizeChannelCode(row.channel));
  }
  return Array.from(set).filter(Boolean);
}

/** True when the user holds `action` on this order's platform. */
export function can(
  user: PermissionHolder | null | undefined,
  channel: string | null | undefined,
  action: LogisticsAction
): boolean {
  const code = normalizeChannelCode(channel);
  if (!code) return false;
  return channelsWith(user, action).includes(code);
}

/** May open the Appointment app at all: logistics.desk on at least one platform. */
export function canUseLogisticsDesk(user: PermissionHolder | null | undefined): boolean {
  return channelsWith(user, "logistics.desk").length > 0;
}

export function isAdministrator(user: PermissionHolder | null | undefined): boolean {
  return Boolean(user?.globalPermissions?.includes(USERS_MANAGE));
}

/** Order fields that count as courier booking (need courier.book). */
export const COURIER_BOOKING_FIELDS = [
  "courierPartner",
  "trackingId",
  "trackingLink",
  "appointmentId",
  "appointmentDate",
  "appointmentSlot",
] as const;

/**
 * Why an order update is not allowed, or null when it is.
 * `changedFields` are the columns the route is about to write (already diffed against the
 * stored order), so re-saving unchanged values never needs extra permissions.
 */
export function orderUpdateBlockReason(
  user: PermissionHolder,
  channel: string | null | undefined,
  changedFields: string[],
  newStatus: string | null
): string | null {
  if (!can(user, channel, "logistics.desk")) {
    return "Forbidden: you do not have Logistics desk access for this platform";
  }
  const booking = changedFields.some((f) => (COURIER_BOOKING_FIELDS as readonly string[]).includes(f));
  if (booking && !can(user, channel, "courier.book")) {
    return "Forbidden: changing courier, tracking or appointment details needs the 'Book couriers' permission";
  }
  if (newStatus && newStatus.trim().toLowerCase() === "delivered" && !can(user, channel, "delivery.mark")) {
    return "Forbidden: marking an order Delivered needs the 'Mark delivered' permission";
  }
  return null;
}

/**
 * Prisma `channel` condition limiting orders to the platforms the user holds logistics.desk on,
 * narrowed to `requested` when given. Returns null when nothing is visible.
 */
export function visibleChannelCondition(
  user: PermissionHolder,
  requested?: string | null,
  aliasesOf: (channel: string) => string[] = (c) => [c]
): { in: string[]; mode: "insensitive" } | null {
  let allowed = channelsWith(user, "logistics.desk");
  const wanted = requested && requested !== "ALL" ? normalizeChannelCode(requested) : "";
  if (wanted) allowed = allowed.filter((c) => c === wanted);
  if (allowed.length === 0) return null;
  const values = new Set<string>();
  for (const c of allowed) for (const a of aliasesOf(c)) values.add(a);
  return { in: Array.from(values), mode: "insensitive" };
}
