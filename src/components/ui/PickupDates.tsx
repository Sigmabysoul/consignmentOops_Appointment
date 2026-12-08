"use client";

import React from "react";
import type { AppointmentOrder } from "@/lib/types";
import { formatDateDisplay } from "@/lib/date-utils";
import { CalendarClock, Truck } from "lucide-react";

type PickupDatesOrder = Pick<AppointmentOrder, "pickupDate" | "pickupPlan">;

/**
 * The two pickup dates, side by side, everywhere in the app:
 * - "Pickup date": the main app's pickupDate (read-only here, never written by this app)
 * - "Should pick up": this app's planned pickup date (LogisticsPickupPlan), moved when the truck doesn't come
 */
export function PickupDates({
  order,
  hideShould = false,
  className = "",
}: {
  order: PickupDatesOrder;
  /** Hide the "should pick up" line (e.g. where PlannedPickupCell already shows it). */
  hideShould?: boolean;
  className?: string;
}) {
  const plan = order.pickupPlan;
  return (
    <div className={`flex flex-col gap-0.5 text-[11px] tabular-nums ${className}`}>
      <div className="flex items-center gap-1 whitespace-nowrap" title="Pickup date from the main consignment app">
        <Truck className="h-3 w-3 shrink-0 text-slate-400" />
        <span className="text-slate-500">Pickup date</span>
        <span className={order.pickupDate ? "font-medium text-slate-800" : "text-slate-400"}>
          {order.pickupDate ? formatDateDisplay(order.pickupDate) : "—"}
        </span>
      </div>
      {!hideShould && (
        <div
          className="flex items-center gap-1 whitespace-nowrap"
          title="Should pickup date: kept by this app, moved when the truck doesn't come"
        >
          <CalendarClock className="h-3 w-3 shrink-0 text-violet-500" />
          <span className="text-slate-500">Should pick up</span>
          <span className={plan ? "font-medium text-slate-800" : "text-slate-400"}>
            {plan ? formatDateDisplay(plan.plannedPickupDate) : "Not booked"}
          </span>
          {plan && plan.rescheduleCount > 0 && <span className="text-slate-400">· moved {plan.rescheduleCount}×</span>}
        </div>
      )}
    </div>
  );
}
