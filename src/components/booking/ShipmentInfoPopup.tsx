"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Copy, Check, Package } from "lucide-react";
import { AppointmentOrder } from "@/lib/types";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { summarizeCartons } from "@/lib/dimension-helper";
import { formatDecimalNumber } from "@/lib/courier-defaults";
import { formatDateDisplay, formatDateTimeDisplay } from "@/lib/date-utils";
import { getOrderInvoiceValue } from "@/lib/order-logistics-autofill";
import { lrNumberOf } from "@/lib/lr-number";

/**
 * Read-only card with the basic facts of one shipment (Ready to pickup → Order column).
 * Nothing to edit here: rates, booking and documents live in their own windows.
 */
export function ShipmentInfoPopup({ order, onClose }: { order: AppointmentOrder | null; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, onClose]);

  if (!order || typeof document === "undefined") return null;

  const summary = summarizeCartons(order);
  const invoiceValue = getOrderInvoiceValue(order);
  const deliveredTo = (order.customData as any)?.deliveredTo || (order.customData as any)?.warehouseAddress || order.client?.address || "";
  const packedAt = (order.customData as any)?.packedAt as string | undefined;
  const lr = lrNumberOf(order);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  };

  const rows: Array<{ label: string; value: string; copyable?: boolean }> = [
    { label: "RO / PO", value: order.roPoNumber, copyable: true },
    { label: "Invoice no.", value: order.invoiceNo || "—", copyable: Boolean(order.invoiceNo) },
    {
      label: "Invoice value",
      value: invoiceValue > 0 ? `₹${invoiceValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—",
    },
    { label: "Warehouse", value: order.warehouseName || "—" },
    { label: "Address", value: deliveredTo || "—", copyable: Boolean(deliveredTo) },
    { label: "Boxes", value: String(summary.totalBoxes || order.boxCount || 0) },
    { label: "Weight", value: summary.totalWeightKg !== null ? `${formatDecimalNumber(summary.totalWeightKg)} kg` : "—" },
    { label: "CBM", value: summary.totalCbm !== null ? summary.totalCbm.toFixed(3) : "—" },
    { label: "Packed", value: packedAt ? formatDateTimeDisplay(packedAt) : "—" },
    { label: "Pickup date", value: order.pickupDate ? formatDateDisplay(order.pickupDate) : "—" },
    { label: "Should pick up", value: order.pickupPlan?.plannedPickupDate ? formatDateDisplay(order.pickupPlan.plannedPickupDate) : "Not booked" },
    { label: "Courier", value: order.courierPartner || "—" },
    { label: "LR no.", value: lr || "Not booked", copyable: Boolean(lr) },
  ];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3" onClick={(e) => e.stopPropagation()}>
      <div className="ui-overlay" onClick={onClose} />
      <div className="ui-dialog z-10 max-w-md animate-scale-in" role="dialog" aria-label="Shipment details">
        <div className="ui-dialog-header py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Package className="h-4 w-4 shrink-0 text-violet-600" />
            <span className="truncate font-mono text-sm font-semibold text-slate-900">{order.roPoNumber}</span>
            <ChannelBadge channel={order.channel} size="sm" />
          </div>
          <button type="button" onClick={onClose} className="ui-btn-ghost ui-btn-sm" title="Close (Esc)">
            <X className="h-4 w-4" />
          </button>
        </div>
        <dl className="divide-y divide-slate-100 overflow-y-auto px-5 py-1 text-xs">
          {rows.map((r) => (
            <div key={r.label} className="flex items-start justify-between gap-4 py-2">
              <dt className="shrink-0 text-slate-500">{r.label}</dt>
              <dd className="flex min-w-0 items-start gap-1 text-right font-medium text-slate-900">
                <span className="break-words">{r.value}</span>
                {r.copyable && (
                  <button
                    type="button"
                    onClick={() => copy(r.value, r.label)}
                    title={`Copy ${r.label}`}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {copied === r.label ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>,
    document.body
  );
}
