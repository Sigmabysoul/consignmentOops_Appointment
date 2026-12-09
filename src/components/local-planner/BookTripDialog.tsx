"use client";

import React, { useState } from "react";
import { CalendarPlus, Loader2, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import type { BookingLoad } from "@/modules/local-planner";
import { formatDateInputValue } from "@/lib/date-utils";
import { apiError, formatRupees } from "./planner-ui";

/** POST /api/local-planner/trips body (BookTripInput on the server). */
export interface BookTripRequest {
  stopKey: string;
  pickupDate: string;
  vehicles: Array<{ truckId: string; vehicleNo?: string; driverPhone?: string; loads: BookingLoad[] }>;
}

export interface VehicleDetails {
  vehicleNo: string;
  driverPhone: string;
}

/** Book trip: pickup date (required); per vehicle an optional vehicle number and driver phone. */
export function BookTripDialog({
  stopLabel,
  vehicles,
  totalCost,
  buildRequest,
  onClose,
  onBooked,
}: {
  stopLabel: string;
  /** truckNumber / driverContact come from the truck preset and pre-fill the fields (still editable). */
  vehicles: Array<{ truckName: string; orders: string[]; truckNumber?: string; driverContact?: string }>;
  totalCost: number;
  buildRequest: (pickupDate: string, details: VehicleDetails[]) => BookTripRequest;
  onClose: () => void;
  onBooked: (tripNumber: number) => void;
}) {
  const { showToast } = useToast();
  const [date, setDate] = useState("");
  const [details, setDetails] = useState<VehicleDetails[]>(() =>
    vehicles.map((v) => ({ vehicleNo: v.truckNumber ?? "", driverPhone: v.driverContact ?? "" }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = (i: number, key: keyof VehicleDetails, value: string) =>
    setDetails((d) => d.map((v, j) => (j === i ? { ...v, [key]: value } : v)));

  const submit = async () => {
    if (!date) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/local-planner/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildRequest(date, details)),
      });
      if (!res.ok) throw new Error(await apiError(res, "Could not book the trip"));
      const data = await res.json();
      const n = Number(data?.trip?.number);
      showToast(`Trip T-${n} booked for ${stopLabel}`, "success");
      onBooked(n);
    } catch (err: any) {
      setError(err.message || "Could not book the trip");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-5">
      <div className="ui-overlay" onClick={busy ? undefined : onClose} />
      <div className="ui-dialog z-10 max-w-lg" role="dialog" aria-modal="true" aria-label="Book trip">
        <div className="ui-dialog-header">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#121212]">Book trip</h3>
            <p className="ui-muted truncate">
              {stopLabel} · {vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"} · {formatRupees(totalCost)}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="ui-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <label className="ui-label" htmlFor="local-trip-date">
              Pickup date (required)
            </label>
            <input
              id="local-trip-date"
              type="date"
              min={formatDateInputValue(new Date())}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="ui-input"
            />
          </div>

          {vehicles.map((v, i) => (
            <div key={i} className="ui-subtle p-3">
              <div className="text-[13px] font-semibold text-[#2b2b2b]">
                Vehicle {i + 1}: {v.truckName}
              </div>
              <div className="ui-muted mb-2 truncate">{v.orders.join(", ")}</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="ui-label" title="The Master AWB of every order on this vehicle becomes date + vehicle no.">
                    Vehicle no. (builds the Master AWB)
                  </label>
                  <input value={details[i]?.vehicleNo ?? ""} onChange={(e) => setField(i, "vehicleNo", e.target.value)} maxLength={30} className="ui-input" />
                </div>
                <div>
                  <label className="ui-label">Driver phone (optional)</label>
                  <input value={details[i]?.driverPhone ?? ""} onChange={(e) => setField(i, "driverPhone", e.target.value)} maxLength={40} className="ui-input" />
                </div>
              </div>
            </div>
          ))}

          {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        </div>

        <div className="ui-dialog-footer">
          <span className="ui-muted">The orders get courier Local and this planned pickup date.</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="ui-btn-secondary">
              Cancel
            </button>
            <button type="button" onClick={submit} disabled={busy || !date || date < formatDateInputValue(new Date())} className="ui-btn-primary">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarPlus className="h-3.5 w-3.5" />}
              Book trip
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
