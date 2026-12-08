"use client";

import React from "react";
import { Trash2, Truck } from "lucide-react";
import { formatCbm } from "@/lib/dimension-helper";
import type { Load, PlannedVehicle, TruckOption } from "@/modules/local-planner";
import { formatRupees } from "./planner-ui";

/** The loads of one order on one vehicle, shown as a single line. */
interface OrderOnVehicle {
  orderId: string;
  cbm: number;
  boxes: number | null;
}

function groupByOrder(loads: Load[]): OrderOnVehicle[] {
  const out: OrderOnVehicle[] = [];
  const byId = new Map<string, OrderOnVehicle>();
  for (const l of loads) {
    const hit = byId.get(l.orderId);
    if (hit) {
      hit.cbm += l.cbm;
      hit.boxes = (hit.boxes ?? 0) + (l.boxes ?? 0);
      continue;
    }
    const row = { orderId: l.orderId, cbm: l.cbm, boxes: l.boxes };
    byId.set(l.orderId, row);
    out.push(row);
  }
  return out;
}

/**
 * One truck of the plan: truck type (changeable), ₹ rate, the orders on it (each movable to another
 * vehicle), the utilisation bar and the Tight badge.
 */
export function VehicleCard({
  index,
  vehicle,
  truckId,
  trucks,
  vehicleLabels,
  orderLabel,
  over,
  onTruckChange,
  onMoveOrder,
  onRemove,
}: {
  index: number;
  vehicle: PlannedVehicle;
  truckId: string;
  trucks: TruckOption[];
  /** Labels of every vehicle of the draft, for the "move to" select. */
  vehicleLabels: string[];
  orderLabel: (orderId: string) => string;
  /** Over the usable capacity (validateAssignment flagged it). */
  over: boolean;
  onTruckChange: (truckId: string) => void;
  onMoveOrder: (orderId: string, toIndex: number) => void;
  onRemove: () => void;
}) {
  const orders = groupByOrder(vehicle.loads);
  const empty = orders.length === 0;
  const pct = vehicle.utilisationPct;
  const barClass = over ? "bg-red-500" : pct > 100 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <div className={`ui-card p-3 ${over ? "border-red-300" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-500">
            <Truck className="h-4 w-4" />
          </span>
          <span className="text-[13px] font-semibold text-[#2b2b2b]">Vehicle {index + 1}</span>
          <select
            value={truckId}
            onChange={(e) => onTruckChange(e.target.value)}
            className="ui-select h-8 w-auto py-1 text-xs"
            aria-label={`Truck type for vehicle ${index + 1}`}
          >
            {trucks.map((t) => (
              <option key={t.truckId} value={t.truckId}>
                {t.name} ({t.capacityCbm} CBM)
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          {vehicle.tight && (
            <span className="ui-chip border-amber-200 bg-amber-50 text-amber-700">Tight: overload / use cabin</span>
          )}
          <span className="ui-mono text-[13px] font-semibold text-[#121212]">{empty ? "—" : formatRupees(vehicle.ratePerTrip)}</span>
          {empty && (
            <button type="button" onClick={onRemove} className="ui-icon-btn h-7 w-7" title="Remove this empty vehicle">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-[#eff1f5]">
          <div className={`h-full rounded-full ${barClass}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        </div>
        <div className="ui-muted mt-1 flex justify-between">
          <span className="ui-mono">
            {formatCbm(vehicle.loadedCbm)} of {formatCbm(vehicle.capacityCbm)} (with buffer)
          </span>
          <span className={`ui-mono ${over ? "font-semibold text-red-600" : pct > 100 ? "font-semibold text-amber-700" : ""}`}>{pct.toFixed(1)}%</span>
        </div>
      </div>

      {empty ? (
        <p className="ui-muted mt-2">No orders: this vehicle is left out when booking.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {orders.map((o) => (
            <li key={o.orderId} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#fafafa] px-2 py-1">
              <span className="min-w-0 text-[12.5px]">
                <span className="ui-mono font-semibold text-[#121212]">{orderLabel(o.orderId)}</span>
                <span className="ui-muted ml-2 ui-mono">{formatCbm(o.cbm)}</span>
                {o.boxes !== null && <span className="ui-chip ml-2">{o.boxes} box{o.boxes === 1 ? "" : "es"} (split)</span>}
              </span>
              {vehicleLabels.length > 1 && (
                <select
                  value={index}
                  onChange={(e) => onMoveOrder(o.orderId, Number(e.target.value))}
                  className="ui-select h-7 w-auto py-0.5 text-[11px]"
                  aria-label={`Move ${orderLabel(o.orderId)} to another vehicle`}
                >
                  {vehicleLabels.map((label, i) => (
                    <option key={i} value={i}>
                      {i === index ? `On ${label}` : `Move to ${label}`}
                    </option>
                  ))}
                </select>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
