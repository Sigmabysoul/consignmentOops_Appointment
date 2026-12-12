/**
 * The sidebar: one entry per page, grouped like the reference panel (a section opens to show its
 * pages; one section open at a time). Pure data + matching, no React, so it can be unit tested.
 *
 * A desk page lives on "/" (?view=…&appt=…&date=…); other pages have their own path.
 */
import type { ActiveView, AppointmentSubview, DashboardStats, QuickDatePreset } from "@/lib/types";

export type CountKey =
  | "upcomingCount"
  | "bookingCount"
  | "bookingUnplannedCount"
  | "localPlannerCount"
  | "bookingMissedCount"
  | "bookingTodayCount"
  | "appointmentCount"
  | "appointmentNoSlipCount"
  | "appointmentBookedCount"
  | "appointmentPodPendingCount"
  | "appointmentUndeliveredCount"
  | "appointmentRtoCount"
  | "appointmentDeliveredCount"
  | "appointmentGrnCount"
  | "appointmentArchivedCount"
  | "approvals";

export type ShellCounts = Partial<Pick<DashboardStats, Exclude<CountKey, "approvals">>> & { approvals?: number | null };

export interface NavTarget {
  /** A desk on "/" */
  view?: ActiveView;
  appt?: AppointmentSubview;
  date?: QuickDatePreset;
  /** Another page of this app ("/documents") or the consignment app (external). */
  href?: string;
  external?: boolean;
  /** Not a page: an action the page handles (e.g. open the rate presets window). */
  action?: "presets";
}

export interface NavItem {
  key: string;
  label: string;
  /** lucide icon name, resolved in Sidebar.tsx */
  icon?: string;
  target?: NavTarget;
  count?: CountKey;
  /** Count shown as a red alert pill when above zero (work waiting). */
  alert?: boolean;
  seniorOnly?: boolean;
  children?: NavItem[];
  /** One-line explanation (tooltip). */
  hint?: string;
}

export const CONSIGNMENT_APP_URL = "https://consignmentops.averretail.com/";

/** Opens the order in the main Consignment app, already typed into its search bar and searched. */
export function consignmentOrderUrl(roPoNumber: string | null | undefined): string {
  const ro = String(roPoNumber ?? "").trim();
  return ro ? `${CONSIGNMENT_APP_URL}?search=${encodeURIComponent(ro)}` : CONSIGNMENT_APP_URL;
}

export const NAV: NavItem[] = [
  { key: "dashboard", label: "Dashboard", icon: "home", target: { view: "dashboard" }, hint: "Overview of every open order and what needs doing today" },
  {
    key: "orders",
    label: "Orders & Pickups",
    icon: "package",
    children: [
      { key: "upcoming", label: "Upcoming orders", target: { view: "upcoming" }, count: "upcomingCount", hint: "New and In Processing orders not fully packed yet" },
      { key: "booking", label: "Ready to pickup", target: { view: "booking" }, count: "bookingCount", hint: "Fully packed: book the truck and set the planned pickup date" },
      { key: "booking-unplanned", label: "Not booked yet", target: { view: "booking", date: "unplanned" }, count: "bookingUnplannedCount", alert: true, hint: "Packed orders with no planned pickup date" },
      { key: "booking-missed", label: "Missed pickups", target: { view: "booking", date: "overdue" }, count: "bookingMissedCount", alert: true, hint: "Planned pickup day has passed and the truck didn't come" },
    ],
  },
  {
    key: "appointments",
    label: "In Transit",
    icon: "calendar",
    children: [
      { key: "appt-all", label: "All data", target: { view: "appointment", appt: "all" }, count: "appointmentCount", hint: "Every in-transit order, whatever its status (delivered left out)" },
      { key: "appt-no-slip", label: "Not booked", target: { view: "appointment", appt: "no_slip" }, count: "appointmentNoSlipCount", alert: true, hint: "Picked up, no appointment date or slip yet" },
      { key: "appt-booked", label: "Appointment booked", target: { view: "appointment", appt: "booked" }, count: "appointmentBookedCount", hint: "Appointment date entered or slip on file (slip optional)" },
      { key: "appt-pod", label: "POD pending", target: { view: "appointment", appt: "pod_pending" }, count: "appointmentPodPendingCount", alert: true, hint: "Delivered, proof of delivery still to upload" },
      { key: "appt-undelivered", label: "Undelivered", target: { view: "appointment", appt: "undelivered" }, count: "appointmentUndeliveredCount", alert: true, hint: "Delivery failed: deliver again or send RTO" },
      { key: "appt-rto", label: "RTO", target: { view: "appointment", appt: "rto" }, count: "appointmentRtoCount", hint: "Returned to origin" },
      { key: "appt-delivered", label: "Delivered", target: { view: "appointment", appt: "delivered" }, count: "appointmentDeliveredCount", hint: "Delivered with the POD: every order the team got delivered, and its full story" },
      { key: "appt-grn", label: "GRN", target: { view: "appointment", appt: "grn" }, count: "appointmentGrnCount", alert: true, hint: "Delivered, the GRN flagged an issue (shortage / damage)" },
      { key: "appt-archived", label: "Archived", target: { view: "appointment", appt: "archived" }, count: "appointmentArchivedCount", hint: "Archived after the GRN (clear or resolved)" },
    ],
  },
  {
    key: "tracking",
    label: "Tracking",
    icon: "route",
    children: [
      { key: "kanban", label: "Kanban board", target: { view: "kanban" }, hint: "Every order by stage: remaining vs gone" },
      { key: "timeline", label: "Timeline", target: { view: "timeline" }, hint: "Orders on a schedule" },
    ],
  },
  { key: "approvals", label: "Approvals", icon: "shield", target: { href: "/approvals" }, count: "approvals", alert: true, seniorOnly: true, hint: "Junior logistics changes waiting for your approval" },
  { key: "flipkart-pickup-sheet", label: "Flipkart pickup sheet", icon: "scan", target: { href: "/flipkart-pickup-sheet" }, hint: "Upload Ekart's daily pickup sheet photo: approve each CID's LR as the order's master AWB" },
  { key: "documents", label: "Documents & RO vault", icon: "folder", target: { href: "/documents" }, hint: "Invoices, labels, appointment slips, e-way bills, dockets and PODs" },
  { key: "local-planner", label: "Local planner", icon: "truck", target: { href: "/local-planner" }, count: "localPlannerCount", hint: "Plan and book local trucks for mainly-local warehouses" },
  { key: "consignment", label: "Consignment app", icon: "external", target: { href: CONSIGNMENT_APP_URL, external: true }, hint: "Open the main consignment app" },
];

export interface NavLocation {
  path: string;
  view?: ActiveView;
  appt?: AppointmentSubview;
  date?: QuickDatePreset | string;
}

/** Items the user may see (Approvals only for the senior logistics manager). */
export function visibleNav(isSenior: boolean, nav: NavItem[] = NAV): NavItem[] {
  return nav
    .filter((i) => !i.seniorOnly || isSenior)
    .map((i) => (i.children ? { ...i, children: visibleNav(isSenior, i.children) } : i));
}

/** How well an item matches where the user is: -1 = not at all, higher = more specific. */
function matchScore(t: NavTarget | undefined, loc: NavLocation): number {
  if (!t || t.action || t.external) return -1;
  if (t.href) return loc.path === t.href ? 10 : -1;
  if (loc.path !== "/" || !t.view || t.view !== loc.view) return -1;
  let score = 1;
  if (t.appt) {
    if (t.appt !== (loc.appt || "no_slip")) return -1;
    score++;
  }
  if (t.date) {
    if (t.date !== loc.date) return -1;
    score++;
  }
  return score;
}

/** Key of the most specific item matching the location (e.g. "Missed pickups" over "Ready to pickup"). */
export function findActiveKey(loc: NavLocation, nav: NavItem[] = NAV): string | null {
  let best: { key: string; score: number } | null = null;
  const walk = (items: NavItem[]) => {
    for (const i of items) {
      const s = matchScore(i.target, loc);
      if (s >= 0 && (!best || s > best.score)) best = { key: i.key, score: s };
      if (i.children) walk(i.children);
    }
  };
  walk(nav);
  return (best as { key: string } | null)?.key ?? null;
}

/** The section (parent) holding an item, for opening it and for the breadcrumb. */
export function findParent(key: string | null, nav: NavItem[] = NAV): NavItem | null {
  if (!key) return null;
  return nav.find((i) => i.children?.some((c) => c.key === key)) ?? null;
}

export function findItem(key: string | null, nav: NavItem[] = NAV): NavItem | null {
  if (!key) return null;
  for (const i of nav) {
    if (i.key === key) return i;
    const c = i.children?.find((x) => x.key === key);
    if (c) return c;
  }
  return null;
}

/** URL for a desk target ("/?view=booking&date=overdue"); other targets keep their href. */
export function targetHref(t: NavTarget | undefined): string {
  if (!t) return "/";
  if (t.href) return t.href;
  if (t.action === "presets") return "/?presets=1";
  const p = new URLSearchParams();
  if (t.view && t.view !== "dashboard") p.set("view", t.view);
  if (t.appt && t.appt !== "no_slip") p.set("appt", t.appt);
  if (t.date && t.date !== "all") p.set("date", t.date);
  const qs = p.toString();
  return qs ? `/?${qs}` : "/";
}
