import { NextRequest, NextResponse } from "next/server";
import { channelScopeWhere } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { normalizeChannelCode } from "@/lib/channel-aliases";
import {
  BOOKING_FILTER_CONDITIONS,
  UPCOMING_FILTER_CONDITIONS,
  APPOINTMENT_FILTER_CONDITIONS,
  APPOINTMENT_NO_SLIP_CONDITION,
  APPOINTMENT_HAS_SLIP_CONDITION,
  APPOINTMENT_APP_VISIBILITY,
  getMetricConditions,
  type MetricKey,
} from "@/lib/order-filters";
import { getIstQuickDateWindows } from "@/lib/date-utils";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    }

    // "Today" is the IST business day (servers run in UTC)
    const { todayStart, tomorrowStart } = getIstQuickDateWindows();

    // Drafts, New, cancelled and archived orders never count in the Appointment app
    const baseWhere = {
      AND: [...APPOINTMENT_APP_VISIBILITY, channelScopeWhere(user)],
    };

    // Upcoming: New / In Processing, not fully packed yet
    const upcomingWhere = { AND: [...baseWhere.AND, ...UPCOMING_FILTER_CONDITIONS] };

    // Ready to Pickup (booking desk): fully packed, not yet picked up
    const bookingWhere = {
      AND: [
        ...baseWhere.AND,
        ...BOOKING_FILTER_CONDITIONS,
      ],
    };

    // Each metric card counts exactly what its drill-down list (GET /api/orders?metric=…) shows
    const metricWhere = (key: MetricKey) => ({
      AND: [...baseWhere.AND, ...(getMetricConditions(key, { todayStart, tomorrowStart }) || [])],
    });

    // Appointment Desk specific query filter:
    // Only orders that are in transit / dispatched, not delivered / cancelled
    const appointmentWhere = {
      AND: [
        ...baseWhere.AND,
        ...APPOINTMENT_FILTER_CONDITIONS,
      ],
    };

    // Calculate metrics using parallel queries for optimal speed
    const [
      totalOrders,
      trackingMissing,
      inTransit,
      appointmentScheduled,
      scheduledToday,
      delivered,
      grnIssues,
      pending,
      cancelled,
      channelGroups,
      bookingCount,
      bookingGroups,
      appointmentCount,
      appointmentGroups,
      warehousesRaw,
      upcomingCount,
      upcomingGroups,
      appointmentNoSlipCount,
      appointmentBookedCount,
    ] = await Promise.all([
      // Total orders
      db.consignmentOrder.count({
        where: { AND: baseWhere.AND },
      }),

      // Tracking missing (not cancelled, not delivered, missing trackingId)
      db.consignmentOrder.count({ where: metricWhere("tracking_missing") }),

      // In transit (Appointment Desk)
      db.consignmentOrder.count({ where: metricWhere("in_transit") }),

      // Appointment scheduled
      db.consignmentOrder.count({ where: metricWhere("appointment_scheduled") }),

      // Scheduled today (appointment date on today's IST day)
      db.consignmentOrder.count({ where: metricWhere("scheduled_today") }),

      // Delivered
      db.consignmentOrder.count({ where: metricWhere("delivered") }),

      // GRN Issues
      db.consignmentOrder.count({ where: metricWhere("grn_issues") }),

      // Pending
      db.consignmentOrder.count({ where: metricWhere("pending") }),

      // Cancelled
      db.consignmentOrder.count({ where: metricWhere("cancelled") }),

      // Channels breakdown (All Data)
      db.consignmentOrder.groupBy({
        by: ["channel"],
        where: { AND: baseWhere.AND },
        _count: { id: true },
      }),

      // Booking Desk: Total count
      db.consignmentOrder.count({
        where: bookingWhere,
      }),

      // Booking Desk: Channels breakdown
      db.consignmentOrder.groupBy({
        by: ["channel"],
        where: bookingWhere,
        _count: { id: true },
      }),

      // Appointment Desk: Total count (same as inTransit)
      db.consignmentOrder.count({
        where: appointmentWhere,
      }),

      // Appointment Desk: Channels breakdown
      db.consignmentOrder.groupBy({
        by: ["channel"],
        where: appointmentWhere,
        _count: { id: true },
      }),

      // Distinct warehouse names
      db.consignmentOrder.findMany({
        where: {
          AND: [
            ...baseWhere.AND,
            { warehouseName: { not: null } },
          ],
        },
        select: { warehouseName: true },
        distinct: ["warehouseName"],
      }),

      // Upcoming: total + channels
      db.consignmentOrder.count({ where: upcomingWhere }),
      db.consignmentOrder.groupBy({ by: ["channel"], where: upcomingWhere, _count: { id: true } }),

      // Appointment desk split: picked up without an appointment slip / slip on file
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_NO_SLIP_CONDITION] } }),
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_HAS_SLIP_CONDITION] } }),
    ]);

    const upcomingChannelCounts: Record<string, number> = {};
    for (const g of (upcomingGroups as Array<{ channel: string; _count: { id: number } }>)) {
      if (g.channel) {
        const key = normalizeChannelCode(g.channel) || g.channel.toUpperCase();
        upcomingChannelCounts[key] = (upcomingChannelCounts[key] || 0) + g._count.id;
      }
    }

    // Channel counts for All Data
    const channelCounts: Record<string, number> = {};
    for (const g of (channelGroups as Array<{ channel: string; _count: { id: number } }>)) {
      if (g.channel) {
        const canonical = normalizeChannelCode(g.channel);
        const key = canonical || g.channel.toUpperCase();
        channelCounts[key] = (channelCounts[key] || 0) + g._count.id;
      }
    }

    // Channel counts for Booking Desk
    const bookingChannelCounts: Record<string, number> = {};
    for (const g of (bookingGroups as Array<{ channel: string; _count: { id: number } }>)) {
      if (g.channel) {
        const canonical = normalizeChannelCode(g.channel);
        const key = canonical || g.channel.toUpperCase();
        bookingChannelCounts[key] = (bookingChannelCounts[key] || 0) + g._count.id;
      }
    }

    // Channel counts for Appointment Desk
    const appointmentChannelCounts: Record<string, number> = {};
    for (const g of (appointmentGroups as Array<{ channel: string; _count: { id: number } }>)) {
      if (g.channel) {
        const canonical = normalizeChannelCode(g.channel);
        const key = canonical || g.channel.toUpperCase();
        appointmentChannelCounts[key] = (appointmentChannelCounts[key] || 0) + g._count.id;
      }
    }

    const warehouseList = (warehousesRaw as Array<{ warehouseName: string | null }>)
      .map((w) => w.warehouseName?.trim())
      .filter((w): w is string => Boolean(w && w.length > 0))
      .sort();

    const tabParam = req.nextUrl.searchParams.get("tab")?.toLowerCase()?.trim() || "";
    let activeTotalCount = totalOrders;
    let activeChannelCounts = channelCounts;

    if (tabParam === "upcoming") {
      activeTotalCount = upcomingCount;
      activeChannelCounts = upcomingChannelCounts;
    } else if (tabParam === "booking") {
      activeTotalCount = bookingCount;
      activeChannelCounts = bookingChannelCounts;
    } else if (tabParam === "appointment") {
      activeTotalCount = appointmentCount;
      activeChannelCounts = appointmentChannelCounts;
    }

    return NextResponse.json({
      stats: {
        totalOrders,
        upcomingCount,
        upcomingChannelCounts,
        bookingCount,
        appointmentCount,
        appointmentNoSlipCount,
        appointmentBookedCount,
        bookingChannelCounts,
        appointmentChannelCounts,
        activeTotalCount,
        activeChannelCounts,
        trackingMissing,
        inTransit,
        appointmentScheduled,
        scheduledToday,
        delivered,
        grnIssues,
        pending,
        cancelled,
        channelCounts,
        warehouses: Array.from(new Set(warehouseList)),
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to load dashboard statistics" },
      { status: 500 }
    );
  }
}
