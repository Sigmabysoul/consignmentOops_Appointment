import { NextRequest, NextResponse } from "next/server";
import { channelScopeWhere } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getChannelAliases, normalizeChannelCode } from "@/lib/channel-aliases";
import {
  BOOKING_FILTER_CONDITIONS,
  UPCOMING_FILTER_CONDITIONS,
  APPOINTMENT_FILTER_CONDITIONS,
  APPOINTMENT_NO_SLIP_CONDITION,
  APPOINTMENT_HAS_SLIP_CONDITION,
  APPOINTMENT_POD_PENDING_CONDITION,
  APPOINTMENT_UNDELIVERED_CONDITION,
  APPOINTMENT_RTO_CONDITION,
  APPOINTMENT_DELIVERED_CONDITION,
  APPOINTMENT_GRN_CONDITION,
  APPOINTMENT_ARCHIVED_VISIBILITY,
  APPOINTMENT_OPEN_CONDITION,
  APPOINTMENT_APP_VISIBILITY,
  getMetricConditions,
  type MetricKey,
} from "@/lib/order-filters";
import { getIstQuickDateWindows } from "@/lib/date-utils";
import { getPlannedDatesMap } from "@/lib/pickup-plan";
import { countLocalPlannerOrders } from "@/lib/local-planner-service";
import { getCustomStatusIndex } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

/** Warehouse names change rarely; cache them per permission scope for a minute. */
const WAREHOUSE_TTL_MS = 60_000;
const warehouseCache = new Map<string, { at: number; rows: Array<{ warehouseName: string | null }> }>();
function getCachedWarehouses(scope: string) {
  const hit = warehouseCache.get(scope);
  return hit && Date.now() - hit.at < WAREHOUSE_TTL_MS ? hit.rows : null;
}
function setCachedWarehouses(scope: string, rows: Array<{ warehouseName: string | null }>) {
  if (warehouseCache.size > 200) warehouseCache.clear();
  warehouseCache.set(scope, { at: Date.now(), rows });
}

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
    const windows = getIstQuickDateWindows();
    const { todayStart, tomorrowStart } = windows;

    // The platform picked in the top bar: desk totals and every date split count only that platform.
    // The per-platform groups (the platform menu's own counts) are still counted across all platforms.
    const channelParam = req.nextUrl.searchParams.get("channel")?.trim() || "";
    const channelAliases = channelParam && channelParam.toUpperCase() !== "ALL" ? getChannelAliases(channelParam) : [];
    const channelAliasSet = new Set(channelAliases.map((a) => a.toLowerCase()));
    const channelWhere = channelAliases.length ? [{ channel: { in: channelAliases, mode: "insensitive" as const } }] : [];
    const inSelectedChannel = (ch: string | null | undefined) =>
      channelAliases.length === 0 || channelAliasSet.has(String(ch || "").toLowerCase());

    // Drafts, cancelled and archived orders never count in the Appointment app
    const allPlatformsWhere = {
      AND: [...APPOINTMENT_APP_VISIBILITY, channelScopeWhere(user)],
    };
    const baseWhere = {
      AND: [...allPlatformsWhere.AND, ...channelWhere],
    };
    // Same desks across every platform: only for the per-platform groups
    const withoutChannel = (where: { AND: any[] }) => ({ AND: where.AND.filter((c) => !channelWhere.includes(c as any)) });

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

    // Speed: the screens only need per-desk platform counts, the appointment split and the
    // warehouse list. Each desk total is the sum of its per-platform groups (one query, not two),
    // the warehouse list is cached briefly, and the legacy metric counts (no screen shows them) are
    // only computed on request (?metrics=1).
    const wantMetrics = req.nextUrl.searchParams.get("metrics") === "1";
    const zero = Promise.resolve(0);
    const groupCount = (where: any) =>
      db.consignmentOrder.groupBy({ by: ["channel"], where, _count: { id: true } });
    const warehouseScope = JSON.stringify(baseWhere.AND);
    const cachedWarehouses = getCachedWarehouses(warehouseScope);
    // The team's own appointment statuses: their orders leave Not booked / Appointment booked
    const customIndex = await getCustomStatusIndex();
    const noCustom = customIndex.allOrderIds.length ? [{ id: { notIn: customIndex.allOrderIds } }] : [];

    const [
      trackingMissing,
      inTransit,
      appointmentScheduled,
      scheduledToday,
      delivered,
      grnIssues,
      pending,
      cancelled,
      channelGroups,
      bookingGroups,
      appointmentGroups,
      warehousesRaw,
      upcomingGroups,
      appointmentNoSlipCount,
      appointmentBookedCount,
      appointmentPodPendingCount,
      appointmentUndeliveredCount,
      appointmentRtoCount,
    ] = await Promise.all([
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("tracking_missing") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("in_transit") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("appointment_scheduled") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("scheduled_today") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("delivered") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("grn_issues") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("pending") }) : zero,
      wantMetrics ? db.consignmentOrder.count({ where: metricWhere("cancelled") }) : zero,

      // Per-platform groups (the desk totals are their sums)
      groupCount(allPlatformsWhere),
      groupCount(withoutChannel(bookingWhere)),
      groupCount(withoutChannel(appointmentWhere)),

      // Distinct warehouse names (cached for a minute per permission scope)
      cachedWarehouses
        ? Promise.resolve(cachedWarehouses)
        : db.consignmentOrder.findMany({
            where: { AND: [...baseWhere.AND, { warehouseName: { not: null } }] },
            select: { warehouseName: true },
            distinct: ["warehouseName"],
          }),

      groupCount(withoutChannel(upcomingWhere)),

      // Appointment desk split: not booked (no date, no slip) / booked (date or slip) / POD pending
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_NO_SLIP_CONDITION, ...noCustom] } }),
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_HAS_SLIP_CONDITION, ...noCustom] } }),
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_POD_PENDING_CONDITION] } }),
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_UNDELIVERED_CONDITION] } }),
      db.consignmentOrder.count({ where: { AND: [...appointmentWhere.AND, APPOINTMENT_RTO_CONDITION] } }),
    ]);
    const [appointmentDeliveredCount, appointmentGrnCount, appointmentArchivedCount, ...customCounts] = await Promise.all([
      db.consignmentOrder.count({ where: { AND: [...baseWhere.AND, APPOINTMENT_DELIVERED_CONDITION] } }),
      db.consignmentOrder.count({ where: { AND: [...baseWhere.AND, APPOINTMENT_GRN_CONDITION] } }),
      // Archived after the GRN: outside the usual visibility, same platform scope
      db.consignmentOrder.count({ where: { AND: [...APPOINTMENT_ARCHIVED_VISIBILITY, channelScopeWhere(user), ...channelWhere] } }),
      ...customIndex.statuses.map((st) =>
        db.consignmentOrder.count({
          where: { AND: [...appointmentWhere.AND, APPOINTMENT_OPEN_CONDITION, { id: { in: customIndex.byStatus.get(st.id) || [] } }] },
        })
      ),
    ]);
    const appointmentCustomStatuses = customIndex.statuses.map((st, i) => ({ ...st, count: customCounts[i] }));
    if (!cachedWarehouses) setCachedWarehouses(warehouseScope, warehousesRaw as any);

    // Ready to Pickup split by planned pickup date (same rules as the desk's quick filters:
    // not booked = no planned date, missed = planned day passed, today, tomorrow).
    const bookingIds = (await db.consignmentOrder.findMany({ where: bookingWhere, select: { id: true } })).map((o) => o.id);
    const planned = await getPlannedDatesMap(bookingIds);
    const dayAfterTomorrow = windows.dayAfterTomorrowStart;
    const pickupSplit = { unplanned: 0, missed: 0, today: 0, tomorrow: 0, later: 0 };
    for (const id of bookingIds) {
      const d = planned.get(id);
      if (!d) pickupSplit.unplanned++;
      else if (d < todayStart) pickupSplit.missed++;
      else if (d < tomorrowStart) pickupSplit.today++;
      else if (d < dayAfterTomorrow) pickupSplit.tomorrow++;
      else pickupSplit.later++;
    }

    // Upcoming split by the main app's pickup date (same rules as the desk's quick filters)
    const upcomingDates = await db.consignmentOrder.findMany({
      where: upcomingWhere,
      select: { pickupDate: true, roExpiryDate: true },
    });
    const upcomingSplit = { missed: 0, yesterday: 0, today: 0, tomorrow: 0, noDate: 0, roExpired: 0 };
    for (const o of upcomingDates) {
      const d = o.pickupDate;
      if (!d) upcomingSplit.noDate++;
      else {
        if (d < todayStart) upcomingSplit.missed++;
        if (d >= windows.yesterdayStart && d < todayStart) upcomingSplit.yesterday++;
        else if (d >= todayStart && d < tomorrowStart) upcomingSplit.today++;
        else if (d >= tomorrowStart && d < windows.dayAfterTomorrowStart) upcomingSplit.tomorrow++;
      }
      if (o.roExpiryDate && o.roExpiryDate < todayStart) upcomingSplit.roExpired++;
    }

    const localPlannerCount = await countLocalPlannerOrders(user);

    // Desk totals: the selected platform's groups only (every group when All platforms)
    const sumGroups = (groups: unknown) =>
      (groups as Array<{ channel: string; _count: { id: number } }>).reduce((n, g) => (inSelectedChannel(g.channel) ? n + g._count.id : n), 0);
    const totalOrders = sumGroups(channelGroups);
    const bookingCount = sumGroups(bookingGroups);
    const appointmentCount = sumGroups(appointmentGroups);
    const upcomingCount = sumGroups(upcomingGroups);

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
        upcomingMissedCount: upcomingSplit.missed,
        upcomingYesterdayCount: upcomingSplit.yesterday,
        upcomingTodayCount: upcomingSplit.today,
        upcomingTomorrowCount: upcomingSplit.tomorrow,
        upcomingNoPickupDateCount: upcomingSplit.noDate,
        upcomingRoExpiredCount: upcomingSplit.roExpired,
        bookingCount,
        appointmentCount,
        appointmentNoSlipCount,
        appointmentBookedCount,
        appointmentPodPendingCount,
        appointmentUndeliveredCount,
        appointmentRtoCount,
        appointmentDeliveredCount,
        appointmentGrnCount,
        appointmentArchivedCount,
        appointmentCustomStatuses,
        bookingUnplannedCount: pickupSplit.unplanned,
        bookingMissedCount: pickupSplit.missed,
        bookingTodayCount: pickupSplit.today,
        bookingTomorrowCount: pickupSplit.tomorrow,
        bookingLaterCount: pickupSplit.later,
        localPlannerCount,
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
