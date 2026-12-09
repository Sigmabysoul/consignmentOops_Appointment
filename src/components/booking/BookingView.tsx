"use client";

import { getOrderTone } from "@/lib/order-tone";
import React, { useState } from "react";
import Link from "next/link";
import {
  AppointmentOrder,
  CourierPresetItem,
} from "@/lib/types";
import { BoxDimensionCopyHelper } from "@/components/booking/BoxDimensionCopyHelper";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { NeedsApprovalBadge } from "@/components/ui/NeedsApprovalBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConsignmentStatusStack } from "@/components/booking/ConsignmentStatusStack";
import { useToast } from "@/components/ui/Toast";
import {
  Calendar,
  Truck,
  Copy,
  Check,
  Building,
  Layers,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Upload,
  ArrowRight,
  Lock,
  Calculator,
  ListChecks,
  X,
} from "lucide-react";
import { PlannedPickupCell } from "@/components/booking/PlannedPickupCell";
import { BookingDetailModal } from "@/components/booking/BookingDetailModal";
import { OmWhatsAppBookingModal } from "@/components/booking/OmWhatsAppBookingModal";
import { ShipmentInfoPopup } from "@/components/booking/ShipmentInfoPopup";
import { lrNumberOf } from "@/lib/lr-number";
import { isAmazonChannel, isFlipkartFbfOrFksb, getSelectableCouriersForChannel, courierOptionLabel } from "@/lib/courier-defaults";
import { consignmentOrderUrl } from "@/components/shell/nav-config";

interface BookingViewProps {
  orders: AppointmentOrder[];
  isLoading: boolean;
  courierPresets: CourierPresetItem[];
  warehouses?: string[];
  page: number;
  pageSize: number;
  totalOrders: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  /** Opens the order drawer, optionally on the Master AWB field or the Documents tab. */
  onOpenOrderDrawer: (order: AppointmentOrder, focus?: "masterAwb" | "documents") => void;
  onOrderUpdated: () => void;
  onQuickNoteClick?: (order: AppointmentOrder) => void;
  onSwitchToAppointment?: (order?: AppointmentOrder) => void;
  onOpenPresets?: () => void;
}

export function BookingView({
  orders,
  isLoading,
  courierPresets,
  warehouses = [],
  page,
  pageSize,
  totalOrders,
  totalPages,
  onPageChange,
  onOpenOrderDrawer,
  onOrderUpdated,
  onQuickNoteClick,
  onSwitchToAppointment,
  onOpenPresets,
}: BookingViewProps) {
  const { showToast } = useToast();

  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [selectedBookingDetailOrder, setSelectedBookingDetailOrder] = useState<AppointmentOrder | null>(null);
  const [whatsAppModalOrder, setWhatsAppModalOrder] = useState<AppointmentOrder | null>(null);
  // Order column click: a small read-only card with the shipment basics (not the rates window).
  const [infoOrder, setInfoOrder] = useState<AppointmentOrder | null>(null);

  // Quick Copy Helper
  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      showToast(`${label} copied to clipboard`, "success");
      setTimeout(() => setCopiedText(null), 1800);
    } catch {
      showToast("Failed to copy", "error");
    }
  };

  // Quick Courier Assignment
  const handleCourierChange = async (orderId: string, courierName: string) => {
    if (courierName === "OM Logistics") {
      const target = orders.find((o) => o.id === orderId);
      if (target) {
        setWhatsAppModalOrder(target);
        return;
      }
    }

    setIsUpdating(true);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courierPartner: courierName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update courier");

      showToast(`Courier set to ${courierName}`, "success");
      onOrderUpdated();
    } catch (err: any) {
      showToast(err.message || "Failed to update courier", "error");
    } finally {
      setIsUpdating(false);
    }
  };

  if (isLoading) {
    return (
      <div className="ui-card flex items-center justify-center py-24">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600" />
          <span>Loading ready-to-pickup orders…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Booking sheet ── */}
      <div className="ui-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ui-table text-xs">
            <thead>
              <tr className="select-none">
                <th className="ui-th whitespace-nowrap">Order</th>
                <th className="ui-th whitespace-nowrap">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    <span>Planned pickup</span>
                  </div>
                </th>
                <th className="ui-th whitespace-nowrap">
                  <div className="flex items-center gap-1.5">
                    <ListChecks className="h-3.5 w-3.5 text-slate-400" />
                    <span>Statuses</span>
                  </div>
                </th>
                <th className="ui-th min-w-[200px] whitespace-nowrap">
                  <div className="flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-slate-400" />
                    <span>Boxes · click to copy</span>
                  </div>
                </th>
                <th className="ui-th whitespace-nowrap">Destination</th>
                <th className="ui-th whitespace-nowrap">Courier</th>
                <th className="ui-th whitespace-nowrap" title="LR / Master AWB Number">LR No.</th>
                <th className="ui-th whitespace-nowrap text-right">Actions</th>
              </tr>
            </thead>

            <tbody>
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="ui-empty">
                      <Truck className="h-8 w-8 stroke-[1.5] text-slate-300" />
                      <p className="font-medium text-slate-700">No fully packed orders waiting for pickup</p>
                      <p className="ui-muted">Orders appear here as soon as the packer scans the last box in the main app.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const isCopiedRo = copiedText === order.roPoNumber;
                  const deliveredTo = (order.customData as any)?.deliveredTo || (order.customData as any)?.warehouseAddress || order.client?.address;
                  const destToCopy = deliveredTo || order.warehouseName || "";
                  const isCopiedDest = copiedText === destToCopy;
                  const lrNumber = lrNumberOf(order);

                  // Channel Default Courier Logic (Rules 4, 5, 6)
                  const isAmz = isAmazonChannel(order.channel);
                  const isFk = isFlipkartFbfOrFksb(order.channel);
                  const selectableCouriers = getSelectableCouriersForChannel(order.channel);
                  const selectedCourierVal = order.courierPartner || (isAmz ? "Amazon ATS" : "");

                  return (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedBookingDetailOrder(order)}
                      className="ui-tr group cursor-pointer text-slate-800"
                      title="Click anywhere on row to view order details & compare carrier rates"
                    >
                      {/* Column 1: RO / PO & platform — stage colour edge */}
                      <td
                        className="ui-td"
                        style={{ boxShadow: `inset 4px 0 0 ${getOrderTone(order as any).tone.accent}` }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setInfoOrder(order);
                        }}
                        title="Click for the shipment basics"
                      >
                        <div className="flex min-w-[170px] flex-col gap-1.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInfoOrder(order);
                              }}
                              className="cursor-pointer text-left font-mono text-[13px] font-semibold text-violet-700 hover:text-violet-900 hover:underline"
                              title="Show the shipment basics"
                            >
                              {order.roPoNumber}
                            </button>
                            <NeedsApprovalBadge summary={order.pendingApproval} />
                            {order.localTrip && (
                              <Link
                                href="/local-planner"
                                onClick={(e) => e.stopPropagation()}
                                className="ui-chip hover:bg-ink-50"
                                title="Booked on a local planner trip"
                              >
                                Trip T-{order.localTrip.number}
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopy(order.roPoNumber, "RO/PO Number");
                              }}
                              title="Copy RO/PO Number"
                              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                            >
                              {isCopiedRo ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <ChannelBadge channel={order.channel} size="sm" />
                            {order.invoiceNo && (
                              <span className="ui-mono text-[11px] text-slate-400">Inv {order.invoiceNo}</span>
                            )}
                          </div>

                          {order.personalNote && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickNoteClick?.(order);
                              }}
                              className="flex max-w-[180px] cursor-pointer items-center gap-1 truncate rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-900 hover:bg-amber-100"
                            >
                              <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                              <span className="truncate">{order.personalNote}</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Planned pickup date (this app only; moving it records a reschedule) */}
                      <td className="ui-td cursor-default" onClick={(e) => e.stopPropagation()}>
                        <PlannedPickupCell order={order} onSaved={onOrderUpdated} />
                      </td>

                      {/* Column 2: statuses mirrored from the Consignment app (read-only badges) */}
                      <td className="ui-td">
                        <ConsignmentStatusStack order={order} />
                      </td>

                      {/* Column 3: box dimensions (1-click copy wizard) */}
                      <td className="ui-td cursor-default" onClick={(e) => e.stopPropagation()}>
                        <BoxDimensionCopyHelper
                          groups={order.boxDimensionGroups || []}
                          compact={true}
                          orderNumber={order.roPoNumber}
                        />
                      </td>

                      {/* Column 4: warehouse destination */}
                      <td className="ui-td">
                        <div className="flex min-w-[180px] max-w-[240px] flex-col gap-1">
                          <div className="flex items-start gap-1.5 font-medium text-slate-900">
                            <Building className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="line-clamp-2">{order.warehouseName || "Destination pending"}</span>
                          </div>

                          {deliveredTo && (
                            <p className="line-clamp-2 pl-5 text-[11px] leading-snug text-slate-500" title={deliveredTo}>
                              {deliveredTo}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-x-2 pl-5">
                            {order.client?.city && (
                              <span className="text-[11px] text-slate-400">{order.client.city}</span>
                            )}
                            {destToCopy && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCopy(destToCopy, deliveredTo ? "Destination Address" : "Warehouse Name");
                                }}
                                className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-[11px] font-medium text-slate-500 hover:text-violet-700"
                              >
                                {isCopiedDest ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-600" />
                                    <span className="text-emerald-700">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    <span>{deliveredTo ? "Copy address" : "Copy destination"}</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Column 5: carrier partner */}
                      <td className="ui-td cursor-default" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-col items-start gap-1.5">
                          <select
                            value={selectedCourierVal}
                            onChange={(e) => handleCourierChange(order.id, e.target.value)}
                            className="ui-select w-[160px] py-1 text-xs font-medium"
                          >
                            <option value="">Select courier…</option>
                            {/* A courier spelling stored elsewhere that this list does not offer stays selectable as-is */}
                            {selectedCourierVal && !selectableCouriers.includes(selectedCourierVal) && (
                              <option value={selectedCourierVal}>{selectedCourierVal}</option>
                            )}
                            {selectableCouriers.map((courierName) => {
                              const isRecommended = isFk && courierName === "Ekart";
                              return (
                                <option key={courierName} value={courierName}>
                                  {courierOptionLabel(courierName)}{isRecommended ? " (Recommended)" : ""}
                                </option>
                              );
                            })}
                          </select>

                          <StatusBadge status={order.courierStatus || order.status} size="sm" />
                        </div>
                      </td>

                      {/* LR number (Master AWB), visible without opening the order */}
                      <td className="ui-td cursor-default" onClick={(e) => e.stopPropagation()}>
                        {lrNumber ? (
                          <div className="flex items-center gap-1">
                            <span className="ui-mono text-[12px] font-semibold text-slate-900" title="LR / Master AWB Number">
                              {lrNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(lrNumber, "LR Number")}
                              title="Copy LR Number"
                              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                            >
                              {copiedText === lrNumber ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Not booked</span>
                        )}
                      </td>

                      {/* Column 6: booking actions */}
                      <td className="ui-td cursor-default text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-col items-end gap-1.5">
                          {/* The Master AWB can be entered as soon as the truck is booked */}
                          <button
                            type="button"
                            onClick={() => onOpenOrderDrawer(order, "masterAwb")}
                            className="ui-btn-primary"
                            title="Opens the order with the cursor in the Master AWB Number field: type it and press Enter to save"
                          >
                            <span>{lrNumber ? "Edit LR / Master AWB" : "Enter LR / Master AWB"}</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>

                          {/* Compare rates & cost estimator */}
                          <button
                            type="button"
                            onClick={() => setSelectedBookingDetailOrder(order)}
                            className="ui-btn-secondary"
                            title="Compare shipping rates between OM Logistics & partner carriers"
                          >
                            <Calculator className="h-3.5 w-3.5 text-slate-500" />
                            <span>Compare rates</span>
                          </button>

                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => onOpenOrderDrawer(order, "documents")}
                              className="ui-btn-ghost ui-btn-sm"
                              title="Open this order's Documents section to upload a file"
                            >
                              <Upload className="h-3 w-3" />
                              <span>Upload document</span>
                            </button>

                            {/* Direct link to open in Main Consignment App */}
                            <a
                              href={consignmentOrderUrl(order.roPoNumber)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open this consignment in the Main Consignment App"
                              className="ui-btn-ghost ui-btn-sm"
                            >
                              <span>Consignment</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* ── Pagination footer ── */}
        {totalOrders > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-slate-300 bg-slate-50/60 px-4 py-2.5">
            <div className="ui-muted tabular-nums">
              Page <span className="font-semibold text-slate-900">{page}</span> of{" "}
              <span className="font-semibold text-slate-900">{totalPages}</span> · {totalOrders} orders total
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                className="ui-btn-secondary"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
                className="ui-btn-secondary"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Order Detail & Multi-Carrier Price Comparison Window ── */}
      <BookingDetailModal
        order={selectedBookingDetailOrder}
        isOpen={Boolean(selectedBookingDetailOrder)}
        onClose={() => setSelectedBookingDetailOrder(null)}
        courierPresets={courierPresets}
        onOrderUpdated={() => {
          onOrderUpdated();
          setSelectedBookingDetailOrder(null);
        }}
        onOpenPresets={onOpenPresets}
        onSwitchToAppointment={(ord) => {
          setSelectedBookingDetailOrder(null);
          onSwitchToAppointment?.(ord);
        }}
      />

      {/* ── Shipment basics (Order column) ── */}
      <ShipmentInfoPopup order={infoOrder} onClose={() => setInfoOrder(null)} />

      {/* ── OM Logistics WhatsApp Pickup Booking Window ── */}
      <OmWhatsAppBookingModal
        order={whatsAppModalOrder}
        isOpen={Boolean(whatsAppModalOrder)}
        onClose={() => setWhatsAppModalOrder(null)}
        onOrderUpdated={onOrderUpdated}
      />
    </div>
  );
}
