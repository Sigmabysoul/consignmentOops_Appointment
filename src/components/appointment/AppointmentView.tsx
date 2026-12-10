"use client";

import { DateInput } from "@/components/ui/DateInput";
import { getOrderTone } from "@/lib/order-tone";
import React, { useState } from "react";
import {
  AppointmentOrder,
  AppointmentSubview,
  CourierPresetItem,
} from "@/lib/types";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { NeedsApprovalBadge } from "@/components/ui/NeedsApprovalBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDateDisplay, formatDateInputValue, formatDateTimeDisplay } from "@/lib/date-utils";
import { useToast } from "@/components/ui/Toast";
import { DelhiveryTrackingRefresh, DelhiveryTrackingTag } from "@/components/delhivery/DelhiveryTrackingTag";
import { MarkDeliveredModal } from "@/components/delivery/MarkDeliveredModal";
import { AppointmentUploadMenu } from "@/components/appointment/AppointmentUploadMenu";
import { ShiprocketTrackingRefresh, ShiprocketTrackingTag } from "@/components/shiprocket/ShiprocketTrackingTag";
import { getPodRecord, podFileUrl } from "@/lib/pod";
import {
  Calendar,
  CheckCircle2,
  Copy,
  Check,
  Building,
  Edit2,
  ExternalLink,
  Truck,
  Lock,
  FileWarning,
  FileCheck2,
  PackageCheck,
  FileClock,
  Upload,
  PackageX,
  Undo2,
} from "lucide-react";
import { isPodPendingOrder, isRtoOrder, isUndeliveredOrder } from "@/lib/order-filters";
import { PickupDates } from "@/components/ui/PickupDates";
import { consignmentOrderUrl } from "@/components/shell/nav-config";

interface AppointmentViewProps {
  orders: AppointmentOrder[];
  isLoading: boolean;
  courierPresets: CourierPresetItem[];
  warehouses?: string[];
  page: number;
  pageSize: number;
  totalOrders: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  onOpenOrderDrawer: (order: AppointmentOrder) => void;
  onOrderUpdated: () => void;
  onQuickNoteClick?: (order: AppointmentOrder) => void;
  onOpenPresets?: () => void;
  /** Which list is shown: not booked, booked (date or slip), or POD pending. */
  subview?: AppointmentSubview;
  onSubviewChange?: (v: AppointmentSubview) => void;
  /** The page's status list already switches the three lists. */
  hideSubviewTabs?: boolean;
  noSlipCount?: number;
  bookedCount?: number;
  podPendingCount?: number;
  undeliveredCount?: number;
  rtoCount?: number;
}

export function AppointmentView({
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
  onOpenPresets,
  subview = "no_slip",
  onSubviewChange,
  hideSubviewTabs = false,
  noSlipCount,
  bookedCount,
  podPendingCount,
  undeliveredCount,
  rtoCount,
}: AppointmentViewProps) {
  const { showToast } = useToast();

  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [editingCnOrderId, setEditingCnOrderId] = useState<string | null>(null);
  const [cnVal, setCnVal] = useState<string>("");

  const [editingDateOrderId, setEditingDateOrderId] = useState<string | null>(null);
  const [dateVal, setDateVal] = useState<string>("");
  const [slotVal, setSlotVal] = useState<string>("");

  const [isUpdating, setIsUpdating] = useState(false);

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

  // Save inline Master AWB Number (trackingId)
  const handleSaveCn = async (orderId: string) => {
    setIsUpdating(true);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trackingId: cnVal,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update Master AWB Number");

      showToast("Master AWB Number updated", "success");
      setEditingCnOrderId(null);
      onOrderUpdated();
    } catch (err: any) {
      showToast(err.message || "Failed to update Master AWB Number", "error");
    } finally {
      setIsUpdating(false);
    }
  };

  // Save Inline Appointment Date & Slot
  const handleSaveAppointmentDate = async (orderId: string) => {
    setIsUpdating(true);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appointmentDate: dateVal || null,
          appointmentSlot: slotVal || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update appointment");

      showToast("Appointment date & slot updated", "success");
      if (Array.isArray(data.warnings)) data.warnings.forEach((w: string) => showToast(w, "info"));
      setEditingDateOrderId(null);
      onOrderUpdated();
    } catch (err: any) {
      showToast(err.message || "Failed to update appointment", "error");
    } finally {
      setIsUpdating(false);
    }
  };

  // Manual Status Action: Mark Delivered (POD now or later: without it the order is "POD Pending")
  const [deliverOrder, setDeliverOrder] = useState<AppointmentOrder | null>(null);
  const handleMarkDelivered = (order: AppointmentOrder) => setDeliverOrder(order);

  // Undelivered / RTO: the order moves to that list (Undelivered can still be delivered or go RTO)
  const [movingOrderId, setMovingOrderId] = useState<string | null>(null);
  const handleMoveOutcome = async (order: AppointmentOrder, outcome: "UNDELIVERED" | "RTO") => {
    setMovingOrderId(order.id);
    try {
      const res = await fetch(`/api/orders/${order.id}/delivery-outcome`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outcome }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not move the order");
      showToast(`${order.roPoNumber} moved to ${outcome === "RTO" ? "RTO" : "Undelivered"}`, "success");
      onOrderUpdated();
    } catch (err: any) {
      showToast(err.message || "Could not move the order", "error");
    } finally {
      setMovingOrderId(null);
    }
  };

  const subTabs = (
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Appointment lists">
      {([
        { key: "no_slip", label: "Appointment Pending", count: noSlipCount, icon: FileWarning, tone: "rose" },
        { key: "booked", label: "In-Transit", count: bookedCount, icon: FileCheck2, tone: "emerald" },
        { key: "pod_pending", label: "Delivered · POD pending", count: podPendingCount, icon: FileClock, tone: "amber" },
        { key: "undelivered", label: "Undelivered", count: undeliveredCount, icon: PackageX, tone: "rose" },
        { key: "rto", label: "RTO", count: rtoCount, icon: Undo2, tone: "amber" },
      ] as const).map(({ key, label, count, icon: Icon, tone }) => {
        const active = subview === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSubviewChange?.(key)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              active
                ? tone === "rose"
                  ? "border-rose-300 bg-rose-50 text-rose-800 shadow-sm"
                  : tone === "amber"
                  ? "border-amber-300 bg-amber-50 text-amber-900 shadow-sm"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800 shadow-sm"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
            {typeof count === "number" && (
              <span
                className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${
                  (key === "no_slip" || key === "pod_pending") && count > 0
                    ? key === "no_slip" ? "bg-rose-600 text-white" : "bg-amber-500 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (isLoading) {
    return (
      <div className="space-y-3">
      {!hideSubviewTabs && subTabs}
      <div className="ui-card flex items-center justify-center py-24">
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-violet-600" />
          <span>Loading appointment manifest…</span>
        </div>
      </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!hideSubviewTabs && subTabs}
      <DelhiveryTrackingRefresh orders={orders} onRefreshed={onOrderUpdated} />
      <ShiprocketTrackingRefresh orders={orders} onRefreshed={onOrderUpdated} />

      {/* Appointment table */}
      <div className="ui-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ui-table">
            <thead>
              <tr className="select-none">
                <th className="ui-th">Order</th>
                <th className="ui-th">Master AWB · Appointment</th>
                <th className="ui-th">Destination</th>
                <th className="ui-th">Status</th>
                <th className="ui-th text-right">Actions</th>
              </tr>
            </thead>

            <tbody>
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="ui-empty">
                      <Calendar className="h-8 w-8 text-slate-300" />
                      <p className="font-medium text-slate-700">
                        {subview === "no_slip"
                          ? "Every picked-up order has an appointment booked"
                          : subview === "pod_pending"
                          ? "No POD is pending"
                          : subview === "undelivered"
                          ? "No undelivered orders"
                          : subview === "rto"
                          ? "No RTO orders"
                          : "No booked appointments"}
                      </p>
                      <p className="ui-muted">
                        {subview === "no_slip"
                          ? "Orders land here the moment they are picked up (In Transit) until an appointment date is entered or a slip is uploaded."
                          : subview === "pod_pending"
                          ? "Orders marked delivered without a POD wait here. Uploading the POD marks them Delivered."
                          : subview === "undelivered"
                          ? "Orders moved here from Appointment booked when the delivery failed. Mark them delivered or send them RTO."
                          : subview === "rto"
                          ? "Orders returned to origin are listed here."
                          : "Orders move here once an appointment date is entered or a slip is uploaded (the slip is optional)."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const isCopiedRo = copiedText === order.roPoNumber;
                  const isCopiedCn = copiedText === (order.trackingId || "");
                  const isEditingCn = editingCnOrderId === order.id;
                  const isEditingDate = editingDateOrderId === order.id;

                  const isDelivered = (order.status || "").toLowerCase() === "delivered" || (order.courierStatus || "").toLowerCase() === "delivered";
                  const isGrnIssue = (order.status || "").toLowerCase().includes("issue") || (order.grnStatus || "").toLowerCase().includes("issue");
                  const address =
                    (order.customData as any)?.deliveredTo || (order.customData as any)?.warehouseAddress || order.client?.address;

                  return (
                    <tr key={order.id} className="ui-tr group text-slate-800">
                      {/* Order: RO / PO, channel, carrier, private note — stage colour edge */}
                      <td className="ui-td" style={{ boxShadow: `inset 4px 0 0 ${getOrderTone(order as any).tone.accent}` }}>
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1">
                            <span className="ui-mono text-[13px] font-semibold text-slate-900">{order.roPoNumber}</span>
                            <NeedsApprovalBadge summary={order.pendingApproval} />
                            <button
                              type="button"
                              onClick={() => handleCopy(order.roPoNumber, "RO/PO Number")}
                              title="Copy RO/PO Number"
                              className="ui-icon-btn h-6 w-6"
                            >
                              {isCopiedRo ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          </div>

                          <ChannelBadge channel={order.channel} size="sm" />

                          <div
                            className="flex items-center gap-1 whitespace-nowrap text-[11px] text-slate-600"
                            title={
                              order.pickupPlan
                                ? `Planned ${formatDateDisplay(order.pickupPlan.plannedPickupDate)}${order.pickupPlan.rescheduleCount ? ` · moved ${order.pickupPlan.rescheduleCount}×` : ""}`
                                : undefined
                            }
                          >
                            <PackageCheck className="h-3.5 w-3.5 text-violet-500" />
                            <span className="text-slate-400">Picked up</span>
                            <span className="font-medium tabular-nums text-slate-800">
                              {order.actualPickupDate ? formatDateTimeDisplay(order.actualPickupDate) : "time n/a"}
                            </span>
                          </div>

                          <PickupDates order={order} />

                          {order.courierPartner && (
                            <div className="flex items-center gap-1 text-xs text-slate-600">
                              <Truck className="h-3.5 w-3.5 text-slate-400" />
                              <span>{order.courierPartner}</span>
                            </div>
                          )}

                          {order.personalNote && (
                            <button
                              type="button"
                              onClick={() => onQuickNoteClick?.(order)}
                              className="flex max-w-[160px] cursor-pointer items-center gap-1 truncate rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100"
                            >
                              <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                              <span className="truncate">{order.personalNote}</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Master AWB Number (trackingId) + appointment date & slot, stacked */}
                      <td className="ui-td">
                        <div className="space-y-2">
                        {isEditingCn ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={cnVal}
                              onChange={(e) => setCnVal(e.target.value)}
                              placeholder="Enter Master AWB Number"
                              className="ui-input ui-mono py-1 text-xs"
                              autoFocus
                            />
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => handleSaveCn(order.id)} className="ui-btn-primary ui-btn-sm">
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingCnOrderId(null)} className="ui-btn-ghost ui-btn-sm">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              {order.trackingId ? (
                                <div className="flex items-center gap-0.5">
                                  <span className="ui-mono text-[13px] font-medium text-slate-900">{order.trackingId}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(order.trackingId || "", "Master AWB Number")}
                                    title="Copy Master AWB Number"
                                    className="ui-icon-btn h-6 w-6"
                                  >
                                    {isCopiedCn ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-medium text-rose-600">Master AWB missing</span>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCnOrderId(order.id);
                                  setCnVal(order.trackingId || "");
                                }}
                                title="Edit"
                                className="ui-btn-ghost ui-btn-sm px-1.5 text-violet-700 hover:text-violet-800"
                              >
                                {order.trackingId ? (
                                  <>
                                    <Edit2 className="h-3 w-3" />
                                    <span className="sr-only">Edit</span>
                                  </>
                                ) : (
                                  <span>+ Enter Master AWB</span>
                                )}
                              </button>
                            </div>

                            {/* Custom tracking link (only if manually provided by user) */}
                            {order.trackingLink && /^https?:\/\//i.test(order.trackingLink) && (
                              <a
                                href={order.trackingLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex w-fit items-center gap-1 text-[11px] font-medium text-violet-700 hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Tracking link</span>
                              </a>
                            )}
                          </div>
                        )}
                        <div className="border-t border-dashed border-slate-200 pt-2">
                        {isEditingDate ? (
                          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                            <div>
                              <label className="ui-label">Date</label>
                              <DateInput
                                value={dateVal}
                                onChange={(e) => setDateVal(e.target.value)}
                                className="ui-input py-1 text-xs"
                              />
                            </div>

                            <div>
                              <label className="ui-label">Slot</label>
                              <input
                                type="text"
                                value={slotVal}
                                onChange={(e) => setSlotVal(e.target.value)}
                                placeholder="e.g. 10:00 - 13:00"
                                className="ui-input py-1 text-xs"
                              />
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleSaveAppointmentDate(order.id)}
                                className="ui-btn-primary ui-btn-sm"
                              >
                                Save slot
                              </button>
                              <button type="button" onClick={() => setEditingDateOrderId(null)} className="ui-btn-ghost ui-btn-sm">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              {order.appointmentDate ? (
                                <span className="text-[13px] font-medium tabular-nums text-slate-900">
                                  {formatDateDisplay(order.appointmentDate)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-500">Not set</span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDateOrderId(order.id);
                                  setDateVal(formatDateInputValue(order.appointmentDate));
                                  setSlotVal(order.appointmentSlot || "");
                                }}
                                title="Edit"
                                className="ui-btn-ghost ui-btn-sm px-1.5 text-violet-700 hover:text-violet-800"
                              >
                                {order.appointmentDate ? (
                                  <>
                                    <Edit2 className="h-3 w-3" />
                                    <span className="sr-only">Edit</span>
                                  </>
                                ) : (
                                  <span>+ Set date</span>
                                )}
                              </button>
                            </div>

                            {order.appointmentSlot && (
                              <div className="text-xs text-slate-600">
                                <span className="text-slate-400">Slot</span> {order.appointmentSlot}
                              </div>
                            )}

                            {order.appointmentId && (
                              <div className="ui-mono text-[11px] text-slate-500">ID {order.appointmentId}</div>
                            )}
                          </div>
                        )}
                        </div>
                        </div>
                      </td>

                      {/* Destination */}
                      <td className="ui-td">
                        <div className="max-w-[200px] space-y-1">
                          <div className="flex items-start gap-1.5 text-xs font-medium text-slate-800">
                            <Building className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="line-clamp-2">{order.warehouseName || "Destination pending"}</span>
                          </div>

                          {address && (
                            <p className="line-clamp-2 pl-5 text-[11px] leading-snug text-slate-500" title={address}>
                              {address}
                            </p>
                          )}

                          {order.client?.name && (
                            <div className="truncate pl-5 text-[11px] text-slate-500">Client: {order.client.name}</div>
                          )}
                        </div>
                      </td>

                      {/* Status (read-only badges) */}
                      <td className="ui-td">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={order.status || order.courierStatus} size="sm" />
                          <DelhiveryTrackingTag order={order} />
                          <ShiprocketTrackingTag order={order} />

                          {isDelivered && order.deliveryDate && (
                            <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span className="tabular-nums">Delivered {formatDateDisplay(order.deliveryDate)}</span>
                            </div>
                          )}

                          {isDelivered && getPodRecord(order.customData) && (
                            <a
                              href={podFileUrl(order.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>View POD</span>
                            </a>
                          )}

                          {isGrnIssue && (
                            <div className="max-w-[200px] rounded-md border border-rose-200 bg-rose-50 px-1.5 py-1 text-[11px] text-rose-800">
                              <span className="font-semibold">GRN issue:</span> {order.grnReport || order.comment || "Discrepancy flagged"}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="ui-td text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          {isRtoOrder(order) ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
                              <Undo2 className="h-3 w-3" /> RTO
                            </span>
                          ) : null}
                          {!isDelivered && !isRtoOrder(order) && (subview === "booked" || isUndeliveredOrder(order)) && (
                            <div className="flex flex-wrap justify-end gap-1">
                              {!isUndeliveredOrder(order) && (
                                <button
                                  type="button"
                                  disabled={movingOrderId === order.id}
                                  onClick={() => void handleMoveOutcome(order, "UNDELIVERED")}
                                  title="Delivery failed: move to Undelivered"
                                  className="ui-btn-secondary ui-btn-sm text-rose-700"
                                >
                                  <PackageX className="h-3.5 w-3.5" />
                                  <span>Undelivered</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={movingOrderId === order.id}
                                onClick={() => void handleMoveOutcome(order, "RTO")}
                                title="Returned to origin: move to RTO"
                                className="ui-btn-secondary ui-btn-sm text-amber-800"
                              >
                                <Undo2 className="h-3.5 w-3.5" />
                                <span>RTO</span>
                              </button>
                            </div>
                          )}
                          {isRtoOrder(order) ? null : !isDelivered && isPodPendingOrder(order) ? (
                            <button
                              type="button"
                              onClick={() => handleMarkDelivered(order)}
                              title="Upload the POD: the order then becomes Delivered"
                              className="ui-btn-success"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <span>Upload POD</span>
                            </button>
                          ) : !isDelivered ? (
                            <button
                              type="button"
                              onClick={() => handleMarkDelivered(order)}
                              title="Mark delivered (attach the POD now, or later: it shows as POD Pending until then)"
                              className="ui-btn-success"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Mark delivered</span>
                            </button>
                          ) : null}

                          <div className="flex flex-wrap items-center justify-end gap-0.5">
                            <button
                              type="button"
                              onClick={() => onOpenOrderDrawer(order)}
                              className="ui-btn-ghost ui-btn-sm"
                            >
                              <Edit2 className="h-3 w-3" />
                              <span>Details</span>
                            </button>

                            <AppointmentUploadMenu
                              order={order}
                              isDelivered={isDelivered}
                              onMarkDelivered={() => handleMarkDelivered(order)}
                              onOrderUpdated={onOrderUpdated}
                            />

                            {/* Direct link to Main Consignment App */}
                            <a
                              href={consignmentOrderUrl(order.roPoNumber)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open in Main Consignment Operations App"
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

        {/* Pagination footer */}
        {totalOrders > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-600">
            <div className="tabular-nums">
              Page <span className="font-semibold text-slate-900">{page}</span> of{" "}
              <span className="font-semibold text-slate-900">{totalPages}</span>
              <span className="text-slate-400"> · </span>
              {totalOrders} appointments
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                className="ui-btn-secondary ui-btn-sm"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
                className="ui-btn-secondary ui-btn-sm"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <MarkDeliveredModal
        key={deliverOrder?.id || "none"}
        order={deliverOrder}
        onClose={() => setDeliverOrder(null)}
        onDelivered={() => {
          setDeliverOrder(null);
          onOrderUpdated();
        }}
      />
    </div>
  );
}
