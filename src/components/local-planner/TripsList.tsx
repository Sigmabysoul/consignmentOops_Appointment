"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarClock, Loader2, Pencil, RefreshCw, XCircle } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { formatDateDisplay, formatDateInputValue } from "@/lib/date-utils";
import type { LocalTrip } from "@/lib/local-trips";
import { apiError, formatRupees } from "./planner-ui";

type Filter = "upcoming" | "past" | "cancelled";
const TABS: Array<{ key: Filter; label: string }> = [
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
  { key: "cancelled", label: "Cancelled" },
];

/** Booked local trips: Upcoming / Past / Cancelled, with reschedule, vehicle details and cancel. */
export function TripsList({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { showToast } = useToast();
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [trips, setTrips] = useState<LocalTrip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<{ id: string; date: string } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ tripId: string; vehicleId: string; vehicleNo: string; driverPhone: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/local-planner/trips?filter=${filter}`);
      if (!res.ok) throw new Error(await apiError(res, "Could not load trips"));
      const data = await res.json();
      setTrips(Array.isArray(data.trips) ? data.trips : []);
    } catch (err: any) {
      setError(err.message || "Could not load trips");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const act = async (key: string, url: string, init: RequestInit, done: string) => {
    setBusy(key);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      if (!res.ok) throw new Error(await apiError(res, "Could not update the trip"));
      showToast(done, "success");
      setRescheduling(null);
      setConfirmCancel(null);
      setEditing(null);
      onChanged(); // the page bumps refreshKey, which reloads this list
    } catch (err: any) {
      showToast(err.message || "Could not update the trip", "error");
    } finally {
      setBusy(null);
    }
  };

  const reschedule = (t: LocalTrip, date: string) =>
    act(t.id, `/api/local-planner/trips/${t.id}`, { method: "PATCH", body: JSON.stringify({ pickupDate: date }) }, `Trip T-${t.number} moved to ${formatDateDisplay(date)}`);
  const cancel = (t: LocalTrip) =>
    act(t.id, `/api/local-planner/trips/${t.id}/cancel`, { method: "POST" }, `Trip T-${t.number} cancelled; its orders are back in the planner`);
  const saveVehicle = (t: LocalTrip) =>
    editing &&
    act(
      t.id,
      `/api/local-planner/trips/${t.id}`,
      { method: "PATCH", body: JSON.stringify({ vehicleId: editing.vehicleId, vehicleNo: editing.vehicleNo, driverPhone: editing.driverPhone }) },
      `Trip T-${t.number} vehicle details saved`
    );

  return (
    <section className="ui-card">
      <div className="ui-card-header">
        <div className="ui-card-title">Trips</div>
        <div className="flex items-center gap-2">
          <div className="ui-segment">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setFilter(t.key)}
                className={`ui-segment-item ${filter === t.key ? "ui-segment-item-active" : ""}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={load} className="ui-icon-btn" title="Refresh trips">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>
      <div className="ui-card-body space-y-2">
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        {!loading && !error && trips.length === 0 && <p className="ui-muted py-4 text-center">No {filter} trips.</p>}
        {trips.map((t) => {
          const booked = t.status === "BOOKED";
          return (
            <div key={t.id} className="ui-subtle p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="ui-chip ui-mono font-semibold">T-{t.number}</span>
                  <span className="font-semibold text-[#121212]">{t.stopLabel}</span>
                  <span className="text-[#545454]">{formatDateDisplay(t.pickupDate)}</span>
                  <span className="ui-mono font-semibold">{formatRupees(t.totalCost)}</span>
                  {!booked && <span className="ui-chip border-red-200 bg-red-50 text-red-700">Cancelled</span>}
                </div>
                {booked && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {rescheduling?.id === t.id ? (
                      <>
                        <input
                          type="date"
                          min={formatDateInputValue(new Date())}
                          value={rescheduling.date}
                          onChange={(e) => setRescheduling({ id: t.id, date: e.target.value })}
                          className="ui-input h-7 w-auto py-0.5 text-xs"
                          aria-label="New pickup date"
                        />
                        <button
                          type="button"
                          disabled={!rescheduling.date || rescheduling.date < formatDateInputValue(new Date()) || busy === t.id}
                          onClick={() => reschedule(t, rescheduling.date)}
                          className="ui-btn-primary ui-btn-sm"
                        >
                          {busy === t.id && <Loader2 className="h-3 w-3 animate-spin" />} Save date
                        </button>
                        <button type="button" onClick={() => setRescheduling(null)} className="ui-btn-ghost ui-btn-sm">
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRescheduling({ id: t.id, date: formatDateInputValue(t.pickupDate) })}
                        className="ui-btn-secondary ui-btn-sm"
                      >
                        <CalendarClock className="h-3 w-3" /> Reschedule
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy === t.id}
                      onClick={() => (confirmCancel === t.id ? cancel(t) : setConfirmCancel(t.id))}
                      onBlur={() => setConfirmCancel((c) => (c === t.id ? null : c))}
                      className="ui-btn-danger ui-btn-sm"
                    >
                      <XCircle className="h-3 w-3" /> {confirmCancel === t.id ? "Click again to cancel the trip" : "Cancel trip"}
                    </button>
                  </div>
                )}
              </div>
              <ul className="mt-2 space-y-1.5">
                {t.vehicles.map((v, i) => {
                  const isEditing = editing?.vehicleId === v.id;
                  return (
                    <li key={v.id} className="rounded-md bg-white px-2 py-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-semibold text-[#2b2b2b]">
                          Vehicle {i + 1}: {v.truckName}
                        </span>
                        <span className="ui-mono">{formatRupees(v.ratePerTrip)}</span>
                        {isEditing ? (
                          <>
                            <input
                              value={editing.vehicleNo}
                              onChange={(e) => setEditing({ ...editing, vehicleNo: e.target.value })}
                              placeholder="Vehicle no."
                              maxLength={30}
                              className="ui-input h-7 w-32 py-0.5 text-xs"
                            />
                            <input
                              value={editing.driverPhone}
                              onChange={(e) => setEditing({ ...editing, driverPhone: e.target.value })}
                              placeholder="Driver phone"
                              maxLength={40}
                              className="ui-input h-7 w-32 py-0.5 text-xs"
                            />
                            <button type="button" disabled={busy === t.id} onClick={() => saveVehicle(t)} className="ui-btn-primary ui-btn-sm">
                              Save
                            </button>
                            <button type="button" onClick={() => setEditing(null)} className="ui-btn-ghost ui-btn-sm">
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="text-[#545454]">{v.vehicleNo || "No vehicle no."}</span>
                            <span className="text-[#545454]">{v.driverPhone || "No driver phone"}</span>
                            {booked && (
                              <button
                                type="button"
                                onClick={() => setEditing({ tripId: t.id, vehicleId: v.id, vehicleNo: v.vehicleNo ?? "", driverPhone: v.driverPhone ?? "" })}
                                className="ui-icon-btn h-6 w-6"
                                title="Edit vehicle no. and driver phone"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                      <div className="ui-muted mt-0.5">
                        {v.orders.map((o) => `${o.roPoNumber}${o.boxes !== null ? ` (${o.boxes} box${o.boxes === 1 ? "" : "es"})` : ""}`).join(", ")}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
