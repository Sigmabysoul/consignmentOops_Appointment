"use client";

import React, { useState } from "react";
import { AppointmentOrder } from "@/lib/types";
import { DateInput } from "@/components/ui/DateInput";
import { useToast } from "@/components/ui/Toast";
import { formatDateDisplay, formatDateInputValue, formatDateTimeDisplay, istDayStart } from "@/lib/date-utils";
import { getPickupPlanState } from "@/lib/pickup-plan-state";
import { PickupDates } from "@/components/ui/PickupDates";
import { AlertTriangle, CalendarClock, CalendarPlus, Edit2, History, PackageCheck, X } from "lucide-react";

interface PlannedPickupCellProps {
  order: AppointmentOrder;
  onSaved: () => void;
}

const STATE_STYLE = {
  unplanned: "border-amber-300 bg-amber-50 text-amber-900",
  upcoming: "border-slate-200 bg-white text-slate-900",
  today: "border-emerald-300 bg-emerald-50 text-emerald-900",
  missed: "border-rose-300 bg-rose-50 text-rose-900",
} as const;

/**
 * Planned pickup date (app-only, never the main app's pickupDate). Setting it the first time
 * books the pickup; changing it later counts as a reschedule (the truck didn't come) and asks why.
 */
export function PlannedPickupCell({ order, onSaved }: PlannedPickupCellProps) {
  const { showToast } = useToast();
  const plan = order.pickupPlan || null;
  const state = getPickupPlanState(plan?.plannedPickupDate, istDayStart());
  const [editing, setEditing] = useState(false);
  const [dateVal, setDateVal] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const packedAt = (order.customData as any)?.packedAt as string | undefined;

  const open = () => {
    setDateVal(formatDateInputValue(plan?.plannedPickupDate) || formatDateInputValue(new Date()));
    setReason(state === "missed" ? "Truck did not come" : "");
    setEditing(true);
  };

  const save = async (value: string | null) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/orders/${order.id}/pickup-plan`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plannedPickupDate: value, reason: plan ? reason : null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the planned pickup date");
      showToast(
        (value === null ? "Planned pickup cleared" : plan ? `Pickup moved to ${formatDateDisplay(value)}` : `Pickup booked for ${formatDateDisplay(value)}`) +
          (data.tripNote ? `. ${data.tripNote}` : "") +
          (data.needsApproval ? ": needs senior approval" : ""),
        data.needsApproval ? "info" : "success"
      );
      setEditing(false);
      onSaved();
    } catch (err: any) {
      showToast(err.message || "Could not save the planned pickup date", "error");
    } finally {
      setSaving(false);
    }
  };

  const historyTitle = (plan?.history || [])
    .map((h) => `${formatDateTimeDisplay(h.changedAt)}: ${h.fromDate ? formatDateDisplay(h.fromDate) : "—"} → ${h.toDate ? formatDateDisplay(h.toDate) : "cleared"}${h.reason ? ` (${h.reason})` : ""}${h.changedBy ? ` · ${h.changedBy}` : ""}`)
    .join("\n");

  if (editing) {
    return (
      <div className="w-[210px] space-y-1.5 rounded-lg border border-violet-200 bg-violet-50/50 p-2" onClick={(e) => e.stopPropagation()}>
        <label className="ui-label">{plan ? "Move pickup to" : "Planned pickup date"}</label>
        <DateInput value={dateVal} onChange={(e) => setDateVal(e.target.value)} className="ui-input py-1 text-xs" autoFocus />
        {plan && (
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why? e.g. truck did not come"
            className="ui-input py-1 text-xs"
            maxLength={500}
          />
        )}
        <div className="flex items-center gap-1">
          <button type="button" disabled={saving || !dateVal} onClick={() => save(dateVal)} className="ui-btn-primary ui-btn-sm">
            {saving ? "Saving…" : "Save"}
          </button>
          {plan && (
            <button type="button" disabled={saving} onClick={() => save(null)} className="ui-btn-ghost ui-btn-sm text-rose-600">
              Clear
            </button>
          )}
          <button type="button" onClick={() => setEditing(false)} title="Cancel" className="ui-icon-btn ml-auto h-6 w-6">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-[170px] flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={open}
        className={`group/pp inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold transition hover:shadow-sm ${STATE_STYLE[state]}`}
        title={plan ? "Change the planned pickup date (truck didn't come?)" : "Book the pickup: set the day the truck should collect it"}
      >
        {state === "unplanned" ? (
          <>
            <CalendarPlus className="h-3.5 w-3.5" />
            <span>Book pickup</span>
          </>
        ) : (
          <>
            {state === "missed" ? <AlertTriangle className="h-3.5 w-3.5" /> : <CalendarClock className="h-3.5 w-3.5" />}
            <span className="tabular-nums">{formatDateDisplay(plan!.plannedPickupDate)}</span>
            {state === "today" && <span className="text-[10px] font-bold uppercase">Today</span>}
            <Edit2 className="h-3 w-3 opacity-50 group-hover/pp:opacity-100" />
          </>
        )}
      </button>

      {state === "missed" && <span className="text-[11px] font-medium text-rose-700">Not picked up: move the date</span>}

      {/* The main app's pickup date, shown beside the "should pick up" date above. */}
      <PickupDates order={order} hideShould />

      {plan && plan.rescheduleCount > 0 && (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500" title={historyTitle}>
          <History className="h-3 w-3" />
          Moved {plan.rescheduleCount}×
        </span>
      )}

      {packedAt && (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
          <PackageCheck className="h-3 w-3 text-emerald-600" />
          Packed {formatDateTimeDisplay(packedAt)}
        </span>
      )}
    </div>
  );
}
