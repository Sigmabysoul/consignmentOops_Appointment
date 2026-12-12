/**
 * Which tab of this app an order is in (pure): the search bar finds an RO even when it sits in
 * another tab, and offers to jump there. Same predicates as the lists, so the answer matches
 * what the tab shows.
 */
import type { ActiveView, AppointmentSubview } from "@/lib/types";
import {
  hasAppointmentSlip,
  isClosedOrder,
  isDeliveredOrder,
  isOnAppointmentDesk,
  isOnBookingDesk,
  isOnUpcomingDesk,
  isPodPendingOrder,
  isRtoOrder,
  isUndeliveredOrder,
  isVisibleInAppointmentApp,
  type OrderStageFields,
} from "@/lib/order-filters";

export interface OrderLocation {
  /** Where to jump; null when the order is in no tab of this app. */
  view: ActiveView | null;
  appt?: AppointmentSubview;
  /** "In Transit › Appointment booked", or why it is not shown here. */
  label: string;
}

type Locatable = OrderStageFields & {
  isDeleted?: boolean | null;
  appointmentDate?: string | Date | null;
};

export function locateOrder(o: Locatable, customStatus?: { id: string; label: string } | null): OrderLocation {
  if (!isVisibleInAppointmentApp(o as any)) {
    return { view: null, label: `Not in this app (${o.isDeleted ? "deleted" : o.isArchived ? "archived" : o.status || "no status"})` };
  }
  if (isDeliveredOrder(o)) return { view: "appointment", appt: "delivered", label: "In Transit › Delivered" };
  if (isClosedOrder(o)) return { view: null, label: `Closed (${o.status || o.courierStatus})` };
  if (isOnAppointmentDesk(o)) {
    if (isRtoOrder(o)) return { view: "appointment", appt: "rto", label: "In Transit › RTO" };
    if (isUndeliveredOrder(o)) return { view: "appointment", appt: "undelivered", label: "In Transit › Undelivered" };
    if (isPodPendingOrder(o)) return { view: "appointment", appt: "pod_pending", label: "In Transit › POD pending" };
    if (customStatus) return { view: "appointment", appt: `custom:${customStatus.id}`, label: `In Transit › ${customStatus.label}` };
    if (o.appointmentDate || hasAppointmentSlip(o)) return { view: "appointment", appt: "booked", label: "In Transit › Appointment booked" };
    return { view: "appointment", appt: "no_slip", label: "In Transit › Not booked" };
  }
  if (isOnBookingDesk(o)) return { view: "booking", label: "Orders & Pickups › Ready to pickup" };
  if (isOnUpcomingDesk(o)) return { view: "upcoming", label: "Orders & Pickups › Upcoming orders" };
  return { view: null, label: `Not on any desk (${o.status || "no status"})` };
}

/** True when the location is the tab on screen (no need to point at it). */
export function isSameTab(loc: OrderLocation, view: ActiveView, appt: AppointmentSubview): boolean {
  if (!loc.view || loc.view !== view) return false;
  return view !== "appointment" || loc.appt === appt;
}
