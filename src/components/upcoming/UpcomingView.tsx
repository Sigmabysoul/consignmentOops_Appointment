"use client";

import React from "react";
import { AppointmentOrder } from "@/lib/types";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { NeedsApprovalBadge } from "@/components/ui/NeedsApprovalBadge";
import { ConsignmentStatusStack } from "@/components/booking/ConsignmentStatusStack";
import { getOrderTone } from "@/lib/order-tone";
import { formatDateDisplay } from "@/lib/date-utils";
import { Building, ExternalLink, Hourglass, Lock, Package, Eye } from "lucide-react";

interface UpcomingViewProps {
  orders: AppointmentOrder[];
  isLoading: boolean;
  page: number;
  totalOrders: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  onOpenOrderDrawer: (order: AppointmentOrder) => void;
  onQuickNoteClick?: (order: AppointmentOrder) => void;
}

/** Number of boxes known so far (order level, else summed from the item rows). */
function knownBoxCount(order: AppointmentOrder): number | null {
  if (order.boxCount && order.boxCount > 0) return order.boxCount;
  const sum = (order.items || []).reduce((n, it) => n + (it.boxCount || 0), 0);
  return sum > 0 ? sum : null;
}

/**
 * Upcoming: New and In Processing orders that are not fully packed yet. Read-only; it shows the
 * logistics team which pickups they will have to book. An order leaves this list by itself once the
 * packer scans its last box (it then appears in Ready to Pickup).
 */
export function UpcomingView({
  orders,
  isLoading,
  page,
  totalOrders,
  totalPages,
  onPageChange,
  onOpenOrderDrawer,
  onQuickNoteClick,
}: UpcomingViewProps) {
  if (isLoading) {
    return (
      <div className="ui-card flex items-center justify-center py-24">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600" />
          <span>Loading upcoming orders…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="ui-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="ui-table text-xs">
          <thead>
            <tr className="select-none">
              <th className="ui-th whitespace-nowrap">Order</th>
              <th className="ui-th whitespace-nowrap">Progress in main app</th>
              <th className="ui-th whitespace-nowrap">Boxes</th>
              <th className="ui-th whitespace-nowrap">Destination</th>
              <th className="ui-th whitespace-nowrap">Added · RO expiry</th>
              <th className="ui-th whitespace-nowrap text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <div className="ui-empty">
                    <Hourglass className="h-8 w-8 stroke-[1.5] text-slate-300" />
                    <p className="font-medium text-slate-700">Nothing upcoming</p>
                    <p className="ui-muted">New and In Processing orders show here until they are fully packed.</p>
                  </div>
                </td>
              </tr>
            ) : (
              orders.map((order) => {
                const boxes = knownBoxCount(order);
                const expiry = order.roExpiryDate ? new Date(order.roExpiryDate) : null;
                const expired = !!expiry && expiry.getTime() < Date.now();
                return (
                  <tr
                    key={order.id}
                    onClick={() => onOpenOrderDrawer(order)}
                    className="ui-tr cursor-pointer text-slate-800"
                  >
                    <td className="ui-td" style={{ boxShadow: `inset 4px 0 0 ${getOrderTone(order as any).tone.accent}` }}>
                      <div className="flex min-w-[160px] flex-col gap-1.5">
                        <span className="ui-mono text-[13px] font-semibold text-slate-900">{order.roPoNumber}</span>
                        <NeedsApprovalBadge summary={order.pendingApproval} />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ChannelBadge channel={order.channel} size="sm" />
                          {order.invoiceNo && <span className="ui-mono text-[11px] text-slate-400">Inv {order.invoiceNo}</span>}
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
                    <td className="ui-td">
                      <ConsignmentStatusStack order={order} />
                    </td>
                    <td className="ui-td">
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <Package className="h-3.5 w-3.5 text-slate-400" />
                        <span className="tabular-nums">{boxes ? `${boxes} box${boxes === 1 ? "" : "es"}` : "Not known yet"}</span>
                      </div>
                    </td>
                    <td className="ui-td">
                      <div className="flex min-w-[160px] max-w-[240px] items-start gap-1.5 font-medium text-slate-900">
                        <Building className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <div>
                          <span className="line-clamp-2">{order.warehouseName || "Destination pending"}</span>
                          {order.client?.city && <span className="text-[11px] font-normal text-slate-400">{order.client.city}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="ui-td whitespace-nowrap tabular-nums">
                      <div className="text-slate-800">{formatDateDisplay(order.createdAt)}</div>
                      {expiry && (
                        <div className={`text-[11px] ${expired ? "font-semibold text-rose-600" : "text-slate-500"}`}>
                          Expires {formatDateDisplay(order.roExpiryDate)}
                        </div>
                      )}
                    </td>
                    <td className="ui-td text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-0.5">
                        <button type="button" onClick={() => onOpenOrderDrawer(order)} className="ui-btn-ghost ui-btn-sm">
                          <Eye className="h-3 w-3" />
                          <span>Details</span>
                        </button>
                        <a
                          href={`https://consignmentops.averretail.com/?search=${encodeURIComponent(order.roPoNumber)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ui-btn-ghost ui-btn-sm"
                        >
                          <span>Consignment</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalOrders > 0 && (
        <div className="flex items-center justify-between gap-3 border-t border-slate-300 bg-slate-50/60 px-4 py-2.5">
          <div className="ui-muted tabular-nums">
            Page <span className="font-semibold text-slate-900">{page}</span> of{" "}
            <span className="font-semibold text-slate-900">{totalPages}</span> · {totalOrders} upcoming
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="ui-btn-secondary ui-btn-sm">
              Previous
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className="ui-btn-secondary ui-btn-sm">
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
