/**
 * Shareable URL state for the Logistics WorkHub page (src/app/page.tsx).
 *
 * The address bar carries the desk, platform, quick date filter and the open order drawer, so a
 * reload keeps the screen and the link can be sent to a colleague:
 *   /?view=appointment&channel=BLINKIT_STO&date=today&order=<orderId>
 * "/" alone is the Dashboard; every desk has its own ?view= (old ?view=booking links still work).
 *
 * Pure helpers only (no React, no window) so they can be unit tested.
 */
import type { ActiveView, AppointmentSubview, QuickDatePreset } from "@/lib/types";
import { isCustomSubview } from "@/lib/appointment-status";

export const URL_VIEWS: readonly ActiveView[] = ["dashboard", "upcoming", "booking", "appointment", "kanban", "timeline"];
/** The screen "/" opens on (the panel's home page). */
export const DEFAULT_VIEW: ActiveView = "dashboard";
export const URL_DATES: readonly QuickDatePreset[] = ["all", "yesterday", "today", "tomorrow", "this_week", "overdue", "unplanned", "ro_expired"];
export const URL_APPT_VIEWS: readonly AppointmentSubview[] = ["all", "no_slip", "booked", "pod_pending", "undelivered", "rto", "delivered", "grn", "archived"];

export interface UrlViewState {
  view?: ActiveView;
  /** Platform code or "ALL"; access is checked by the server for every list. */
  channel?: string;
  date?: QuickDatePreset;
  /** Appointment desk list: "no_slip" (default), "booked", "pod_pending", "undelivered" or "rto". */
  appt?: AppointmentSubview;
  /** Order whose details drawer is open. */
  order?: string;
}

const CHANNEL_RE = /^(?:ALL|[A-Z][A-Z0-9_]{1,40})$/;
const ORDER_RE = /^[A-Za-z0-9_-]{6,64}$/;

export function parseUrlViewState(search: string | URLSearchParams | null | undefined): UrlViewState {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(String(search || ""));
  const state: UrlViewState = {};
  const view = (params.get("view") || "").trim().toLowerCase();
  if ((URL_VIEWS as readonly string[]).includes(view)) state.view = view as ActiveView;
  const channel = (params.get("channel") || "").trim().toUpperCase();
  if (CHANNEL_RE.test(channel)) state.channel = channel;
  const date = (params.get("date") || "").trim().toLowerCase();
  if ((URL_DATES as readonly string[]).includes(date)) state.date = date as QuickDatePreset;
  const appt = (params.get("appt") || "").trim().toLowerCase();
  if ((URL_APPT_VIEWS as readonly string[]).includes(appt) || isCustomSubview(appt)) state.appt = appt as AppointmentSubview;
  const order = (params.get("order") || "").trim();
  if (ORDER_RE.test(order)) state.order = order;
  return state;
}

/** Query string for a screen; unrelated params are kept, defaults (dashboard / ALL / all) left out. */
export function buildUrlViewSearch(state: UrlViewState, currentSearch = ""): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of ["view", "channel", "date", "appt", "order"]) params.delete(key);
  if (state.view && state.view !== DEFAULT_VIEW) params.set("view", state.view);
  if (state.channel && state.channel !== "ALL") params.set("channel", state.channel);
  if (state.date && state.date !== "all") params.set("date", state.date);
  if (state.appt && state.appt !== "no_slip" && state.view === "appointment") params.set("appt", state.appt);
  if (state.order) params.set("order", state.order);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** Desk / platform changes add a history entry; date filter and drawer changes only replace it. */
export function isNavigationChange(prev: UrlViewState, next: UrlViewState): boolean {
  return (
    (prev.view || DEFAULT_VIEW) !== (next.view || DEFAULT_VIEW) ||
    (prev.channel || "ALL") !== (next.channel || "ALL") ||
    (prev.appt || "no_slip") !== (next.appt || "no_slip")
  );
}
