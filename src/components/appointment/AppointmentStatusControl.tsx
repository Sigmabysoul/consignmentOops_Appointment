"use client";

/**
 * The Appointment desk's status dropdown (replaces the Undelivered / RTO / Mark delivered buttons).
 * Picking a status moves the order to that status's tab:
 *   In transit · Delivered (opens Mark delivered: POD now or later) · Undelivered · RTO ·
 *   the team's own statuses · "Create new status…"
 * Every move asks once (with optional remarks) and is recorded with who and when.
 */
import React, { useState } from "react";
import { Loader2, Plus, Trash2, Upload, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import type { AppointmentOrder } from "@/lib/types";
import {
  STATUS_COLORS,
  colorClasses,
  validateStatusLabel,
  type AppointmentCustomStatus,
  type StatusColor,
} from "@/lib/appointment-status";
import { isPodPendingOrder, isRtoOrder, isUndeliveredOrder } from "@/lib/order-filters";

type Choice = "in_transit" | "delivered" | "undelivered" | "rto" | `custom:${string}`;

export function currentStatusOf(order: AppointmentOrder): Choice | "pod_pending" {
  if (isPodPendingOrder(order)) return "pod_pending";
  if (isRtoOrder(order)) return "rto";
  if (isUndeliveredOrder(order)) return "undelivered";
  if (order.customStatus) return `custom:${order.customStatus.id}`;
  return "in_transit";
}

const BUILT_IN_LABEL: Record<string, string> = {
  in_transit: "In transit",
  delivered: "Delivered",
  undelivered: "Undelivered",
  rto: "RTO",
  pod_pending: "Delivered · POD pending",
};

export function AppointmentStatusControl({
  order,
  customStatuses,
  onMarkDelivered,
  onChanged,
}: {
  order: AppointmentOrder;
  customStatuses: AppointmentCustomStatus[];
  /** Opens Mark delivered (POD now or later) / Upload POD. */
  onMarkDelivered: () => void;
  onChanged: () => void;
}) {
  const current = currentStatusOf(order);
  const [confirm, setConfirm] = useState<{ value: Choice; label: string } | null>(null);
  const [creating, setCreating] = useState(false);

  const labelOf = (v: string) =>
    BUILT_IN_LABEL[v] ?? customStatuses.find((s) => `custom:${s.id}` === v)?.label ?? order.customStatus?.label ?? v;

  if (current === "pod_pending") {
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
          Delivered · POD pending
        </span>
        <button type="button" onClick={onMarkDelivered} title="Upload the POD: the order then becomes Delivered" className="ui-btn-success ui-btn-sm">
          <Upload className="h-3.5 w-3.5" /> Upload POD
        </button>
      </div>
    );
  }

  const tone =
    current === "rto" ? "border-amber-300 bg-amber-50 text-amber-900"
    : current === "undelivered" ? "border-rose-300 bg-rose-50 text-rose-800"
    : current.startsWith("custom:") ? colorClasses(order.customStatus?.color).chip
    : "border-slate-300 bg-white text-slate-800";

  return (
    <>
      <label className="flex flex-col items-end gap-0.5">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Status</span>
        <select
          value={current}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "__new") return setCreating(true);
            if (v === "delivered") return onMarkDelivered();
            setConfirm({ value: v as Choice, label: labelOf(v) });
          }}
          className={`h-8 min-w-[150px] cursor-pointer rounded-lg border px-2 text-[12.5px] font-semibold shadow-xs focus:outline-none focus:ring-2 focus:ring-brand-200 ${tone}`}
          aria-label={`Status of ${order.roPoNumber}`}
        >
          <option value="in_transit">In transit</option>
          <option value="delivered">Delivered… (POD)</option>
          <option value="undelivered">Undelivered</option>
          <option value="rto">RTO</option>
          {customStatuses.length > 0 && (
            <optgroup label="Your statuses">
              {customStatuses.map((s) => (
                <option key={s.id} value={`custom:${s.id}`}>
                  {s.label}
                </option>
              ))}
            </optgroup>
          )}
          {/* A status that was just removed still shows on the order until it is moved */}
          {current.startsWith("custom:") && !customStatuses.some((s) => `custom:${s.id}` === current) && (
            <option value={current}>{order.customStatus?.label || "Custom status"}</option>
          )}
          <option value="__new">＋ Create new status…</option>
        </select>
      </label>

      {confirm && (
        <MoveDialog
          order={order}
          from={labelOf(current)}
          to={confirm}
          onClose={() => setConfirm(null)}
          onDone={() => {
            setConfirm(null);
            onChanged();
          }}
        />
      )}
      {creating && (
        <NewStatusDialog
          order={order}
          existing={customStatuses}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

async function moveOrder(orderId: string, status: string, remarks: string) {
  const res = await fetch(`/api/orders/${orderId}/appointment-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, remarks }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not change the status");
  return data;
}

function MoveDialog({
  order,
  from,
  to,
  onClose,
  onDone,
}: {
  order: AppointmentOrder;
  from: string;
  to: { value: Choice; label: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const { showToast } = useToast();
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await moveOrder(order.id, to.value, remarks);
      showToast(`${order.roPoNumber} moved to ${to.label}`, "success");
      onDone();
    } catch (err: any) {
      showToast(err.message, "error");
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-label="Change status">
      <div className="ui-overlay" onClick={onClose} />
      <div className="ui-dialog z-10 w-full max-w-sm space-y-3 p-5 text-left">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Move {order.roPoNumber}?</h3>
            <p className="mt-0.5 text-[12px] text-slate-500">
              <span className="font-medium text-slate-700">{from}</span> → <span className="font-semibold text-slate-900">{to.label}</span>. The order moves to the{" "}
              {to.value === "in_transit" ? "Not booked / Appointment booked" : `"${to.label}"`} tab.
            </p>
          </div>
          <button type="button" onClick={onClose} className="ui-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div>
          <label className="ui-label">Remarks (optional)</label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g. consignee refused, dock closed, rescheduled by warehouse"
            className="ui-input resize-none"
            autoFocus
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="ui-btn-secondary">
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={save} className="ui-btn-primary">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Move to {to.label}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Create a status (a new tab), and move this order into it. Empty statuses can be removed here. */
function NewStatusDialog({
  order,
  existing,
  onClose,
  onDone,
}: {
  order: AppointmentOrder;
  existing: AppointmentCustomStatus[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { showToast } = useToast();
  const [label, setLabel] = useState("");
  const [color, setColor] = useState<StatusColor>(STATUS_COLORS[existing.length % STATUS_COLORS.length]);
  const [moveIn, setMoveIn] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const problem = label ? validateStatusLabel(label) : null;

  const create = async () => {
    const err = validateStatusLabel(label);
    if (err) return showToast(err, "error");
    setSaving(true);
    try {
      const res = await fetch("/api/appointment-statuses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, color }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not create the status");
      if (moveIn) await moveOrder(order.id, `custom:${data.status.id}`, "");
      showToast(moveIn ? `"${data.status.label}" created: ${order.roPoNumber} moved there` : `"${data.status.label}" created`, "success");
      onDone();
    } catch (err: any) {
      showToast(err.message, "error");
      setSaving(false);
    }
  };

  const remove = async (s: AppointmentCustomStatus) => {
    setRemoving(s.id);
    try {
      const res = await fetch(`/api/appointment-statuses/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not remove the status");
      showToast(`"${s.label}" removed`, "success");
      onDone();
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-label="New status">
      <div className="ui-overlay" onClick={onClose} />
      <div className="ui-dialog z-10 w-full max-w-md space-y-4 p-5 text-left">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">New status</h3>
            <p className="mt-0.5 text-[12px] text-slate-500">It gets its own tab on the Appointment desk. Orders set to it move there.</p>
          </div>
          <button type="button" onClick={onClose} className="ui-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div>
          <label className="ui-label">Name</label>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !saving && create()}
            placeholder="e.g. Waiting at dock, Re-attempt booked, Hold by warehouse"
            className={`ui-input ${problem ? "border-rose-400" : ""}`}
            maxLength={40}
            autoFocus
          />
          {problem && <p className="mt-1 text-[11px] text-rose-600">{problem}</p>}
        </div>
        <div>
          <label className="ui-label">Colour</label>
          <div className="flex flex-wrap gap-1.5">
            {STATUS_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                className={`h-7 w-7 rounded-full border-2 ${color === c ? "border-slate-900" : "border-transparent"}`}
                aria-label={c}
                title={c}
              >
                <span className={`block h-full w-full rounded-full ${colorClasses(c).dot}`} />
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
          <input type="checkbox" checked={moveIn} onChange={(e) => setMoveIn(e.target.checked)} className="h-4 w-4 accent-brand-500" />
          Move {order.roPoNumber} into it now
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="ui-btn-secondary">
            Cancel
          </button>
          <button type="button" disabled={saving || !label.trim() || !!problem} onClick={create} className="ui-btn-primary">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Create status
          </button>
        </div>

        {existing.length > 0 && (
          <div className="border-t border-slate-100 pt-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Your statuses</div>
            <ul className="space-y-1">
              {existing.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-[12.5px]">
                  <span className={`h-2.5 w-2.5 rounded-full ${colorClasses(s.color).dot}`} />
                  <span className="flex-1 text-slate-800">{s.label}</span>
                  {typeof s.count === "number" && <span className="text-[11px] tabular-nums text-slate-500">{s.count} order{s.count === 1 ? "" : "s"}</span>}
                  <button
                    type="button"
                    disabled={removing === s.id}
                    onClick={() => remove(s)}
                    className="ui-btn-ghost ui-btn-sm text-rose-600"
                    title={s.count ? "Move its orders to another status first" : "Remove this status and its tab"}
                  >
                    {removing === s.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
