import { NextRequest, NextResponse } from "next/server";
import { channelScopeWhere } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { toClientOrder } from "@/lib/order-redaction";
import { db } from "@/lib/db";
import { extractBoxDimensionGroups } from "@/lib/dimension-helper";
import { getChannelAliases } from "@/lib/channel-aliases";
import { getAppointmentNotesMap } from "@/lib/appointment-notes";
import { getEffectiveCourierPartner, getCourierSpellings, getDefaultCourierForChannel } from "@/lib/courier-defaults";
import {
  BOOKING_FILTER_CONDITIONS,
  UPCOMING_FILTER_CONDITIONS,
  APPOINTMENT_FILTER_CONDITIONS,
  APPOINTMENT_NO_SLIP_CONDITION,
  APPOINTMENT_HAS_SLIP_CONDITION,
  APPOINTMENT_POD_PENDING_CONDITION,
  IN_TRANSIT_ORDER_STATUSES,
  actualPickupInRange,
  getActualPickupDate,
  hasAppointmentSlip,
  isFullyPacked,
  APPOINTMENT_APP_VISIBILITY,
  DELIVERED_STATUSES,
  KANBAN_BOARD_STAGES,
  KANBAN_STAGE_CONDITIONS,
  getMetricConditions,
  getPastDueConditions,
  getKanbanStage,
  hasInTransitMarker,
  isDeliveredOrder,
  isGrnIssueOrder,
} from "@/lib/order-filters";
import { getIstQuickDateWindows, istDayRangeFromInput } from "@/lib/date-utils";
import { ORDER_ITEMS_ORDER_BY } from "@/lib/order-item-order";
import { getAllPlannedOrderIds, getOrderIdsWithPlanInRange, getPickupPlansMap } from "@/lib/pickup-plan";
import { getPendingApprovalsMap } from "@/lib/change-approvals";

/** Kanban loads each column separately (no 100-row page cap); each column shows at most this many cards. */
const KANBAN_COLUMN_LIMIT = 200;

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

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(10, parseInt(searchParams.get("pageSize") || "25", 10)));
    const search = searchParams.get("search")?.trim() || "";
    const tab = (searchParams.get("tab") || "all").toLowerCase().trim();
    const channel = searchParams.get("channel")?.trim();
    const courier = searchParams.get("courier")?.trim();
    const warehouse = searchParams.get("warehouse")?.trim();
    const quickDate = searchParams.get("quickDate")?.trim();
    const statusFilter = searchParams.get("courierStatus")?.trim();
    const deliveryFilter = searchParams.get("deliveryStatus")?.trim();
    const metric = searchParams.get("metric")?.trim() || "";
    const dateType = (searchParams.get("dateType") || "appointmentDate").trim();
    const startDate = searchParams.get("startDate")?.trim();
    const endDate = searchParams.get("endDate")?.trim();
    const sortBy = searchParams.get("sortBy") || "createdAt";
    const sortDir = (searchParams.get("sortDir") || "desc").toLowerCase() === "asc" ? "asc" : "desc";
    // Appointment desk split: "no_slip" = not booked (no appointment date, no slip), "booked" (date entered or slip on file)
    // or "pod_pending" (marked delivered, POD still to upload)
    const apptParam = (searchParams.get("appt") || "no_slip").toLowerCase();
    const apptView = apptParam === "booked" || apptParam === "pod_pending" ? apptParam : "no_slip";

    // Drafts, New, cancelled and archived orders never reach the Appointment app
    const whereConditions: any = {
      // ...and only for the platforms where the user holds "Logistics app desks".
      AND: [...APPOINTMENT_APP_VISIBILITY, channelScopeWhere(user)] as any[],
    };

    const quickWindows = getIstQuickDateWindows();
    const metricWindow = { todayStart: quickWindows.todayStart, tomorrowStart: quickWindows.tomorrowStart };

    // Tab filter conditions. The metric-style tabs use exactly the dashboard card's conditions.
    const TAB_METRIC_ALIASES: Record<string, string> = {
      pending: "pending",
      tracking_missing: "tracking_missing",
      missing_tracking: "tracking_missing",
      in_transit: "in_transit",
      appointments: "appointment_scheduled",
      appointment_scheduled: "appointment_scheduled",
      delivered: "delivered",
      grn_issues: "grn_issues",
      grn_issue: "grn_issues",
      cancelled: "cancelled",
    };
    if (tab === "upcoming") {
      whereConditions.AND.push(...UPCOMING_FILTER_CONDITIONS);
    } else if (tab === "booking") {
      whereConditions.AND.push(...BOOKING_FILTER_CONDITIONS);
    } else if (tab === "appointment") {
      whereConditions.AND.push(
        ...APPOINTMENT_FILTER_CONDITIONS,
        apptView === "booked"
          ? APPOINTMENT_HAS_SLIP_CONDITION
          : apptView === "pod_pending"
          ? APPOINTMENT_POD_PENDING_CONDITION
          : APPOINTMENT_NO_SLIP_CONDITION
      );
    } else if (TAB_METRIC_ALIASES[tab]) {
      whereConditions.AND.push(...(getMetricConditions(TAB_METRIC_ALIASES[tab], metricWindow) || []));
    }

    // Dashboard metric card drill-down: the list uses the very conditions its count uses
    if (metric) {
      const metricConditions = getMetricConditions(metric, metricWindow);
      if (metricConditions) whereConditions.AND.push(...metricConditions);
    }

    // Channel filter (with multi-alias and legacy platform support)
    if (channel && channel !== "ALL") {
      const aliases = getChannelAliases(channel);
      whereConditions.channel = { in: aliases, mode: "insensitive" };
    }

    // Courier filter (any stored spelling: "Delhivery" / "Delhivery One", "Om Logistics" / "OM Logistics" …)
    if (courier && courier !== "ALL") {
      whereConditions.courierPartner = { in: getCourierSpellings(courier), mode: "insensitive" };
    }

    // Warehouse filter
    if (warehouse && warehouse !== "ALL") {
      whereConditions.warehouseName = { contains: warehouse, mode: "insensitive" };
    }

    // Specific shipment-status filter (ANDed, so it combines with the delivery-state filter)
    if (statusFilter && statusFilter !== "ALL") {
      if (statusFilter.toLowerCase() === "pending") {
        whereConditions.AND.push({
          OR: [
            { courierStatus: null },
            { courierStatus: "" },
            { courierStatus: { in: ["Pending", "pending", "PENDING"] } },
            { status: null },
            { status: "" },
            { status: { in: ["Draft", "draft", "DRAFT", "Pending", "pending", "New", "new"] } },
          ],
        });
      } else {
        whereConditions.AND.push({ courierStatus: { equals: statusFilter, mode: "insensitive" } });
      }
    }

    // Delivery-state filter. Delivered comes from the status written with the POD, never deliveryDate alone.
    if (deliveryFilter && deliveryFilter !== "ALL") {
      const df = deliveryFilter.toUpperCase();
      if (df === "DELIVERED") {
        whereConditions.AND.push(...(getMetricConditions("delivered", metricWindow) || []));
      } else if (df === "IN_TRANSIT" || df === "IN TRANSIT") {
        whereConditions.AND.push(...APPOINTMENT_FILTER_CONDITIONS);
      } else if (df === "PENDING") {
        whereConditions.AND.push(
          { OR: [{ status: null }, { status: { notIn: DELIVERED_STATUSES } }] },
          { OR: [{ courierStatus: null }, { courierStatus: { notIn: DELIVERED_STATUSES } }] }
        );
      }
    }

    /*
     * Date each section works on (plan v3). The main app's pickupDate is never used:
     * - Ready to Pickup ("booking"): the planned pickup date kept by this app (LogisticsPickupPlan)
     * - Appointment, "no slip" list: the actual pickup (dispatch) date
     * - Appointment, "booked" list: the appointment date
     * - Upcoming: created date (order date is no longer used)
     */
    const w = quickWindows;
    const quickRange =
      quickDate === "yesterday"
        ? { gte: w.yesterdayStart, lt: w.todayStart }
        : quickDate === "today"
        ? { gte: w.todayStart, lt: w.tomorrowStart }
        : quickDate === "tomorrow"
        ? { gte: w.tomorrowStart, lt: w.dayAfterTomorrowStart }
        : quickDate === "this_week"
        ? { gte: w.weekStart, lt: w.weekEnd }
        : null;

    // Explicit From / To bounds: whole IST days, end inclusive
    const customRange: { gte?: Date; lt?: Date } = {};
    const startDay = istDayRangeFromInput(startDate);
    if (startDay) customRange.gte = startDay.start;
    const endDay = istDayRangeFromInput(endDate);
    if (endDay) customRange.lt = endDay.end;
    const hasCustomRange = Boolean(customRange.gte || customRange.lt);

    const CLOSED_ORDER = ["Delivered", "delivered", "DELIVERED", "Cancelled", "CANCELLED", "Archive", "ARCHIVED"];
    const CLOSED_COURIER = ["Delivered", "delivered", "DELIVERED", "Cancelled", "CANCELLED"];

    if (tab === "booking") {
      const idRanges: Array<{ gte?: Date; lt?: Date }> = [];
      if (quickRange) idRanges.push(quickRange);
      if (quickDate === "overdue") idRanges.push({ lt: w.todayStart }); // missed: planned day passed, still not picked up
      if (hasCustomRange && (!dateType || dateType === "pickupDate" || dateType === "plannedPickupDate")) idRanges.push(customRange);
      for (const r of idRanges) whereConditions.AND.push({ id: { in: await getOrderIdsWithPlanInRange(r) } });
      if (quickDate === "unplanned") whereConditions.AND.push({ id: { notIn: await getAllPlannedOrderIds() } });
      if (hasCustomRange && ["appointmentDate", "deliveryDate", "createdAt"].includes(dateType)) {
        whereConditions.AND.push({ [dateType]: customRange });
      }
    } else if (tab === "appointment") {
      if (apptView === "pod_pending") {
        // Works on the delivery date entered when it was marked delivered
        if (quickRange) whereConditions.AND.push({ deliveryDate: quickRange });
        else if (quickDate === "overdue") whereConditions.AND.push({ deliveryDate: { lt: w.todayStart } });
        if (hasCustomRange) {
          whereConditions.AND.push(
            dateType === "actualPickupDate" ? actualPickupInRange(customRange) : { [dateType === "appointmentDate" ? "appointmentDate" : "deliveryDate"]: customRange }
          );
        }
      } else if (apptView === "no_slip") {
        if (quickRange) whereConditions.AND.push(actualPickupInRange(quickRange));
        else if (quickDate === "overdue") whereConditions.AND.push(actualPickupInRange({ lt: w.todayStart }));
        if (hasCustomRange) {
          whereConditions.AND.push(
            dateType === "appointmentDate" ? { appointmentDate: customRange } : actualPickupInRange(customRange)
          );
        }
      } else {
        if (quickRange) whereConditions.AND.push({ appointmentDate: quickRange });
        else if (quickDate === "overdue") {
          whereConditions.AND.push(
            { appointmentDate: { lt: w.todayStart } },
            { OR: [{ status: null }, { status: "" }, { status: { notIn: CLOSED_ORDER } }] },
            { OR: [{ courierStatus: null }, { courierStatus: "" }, { courierStatus: { notIn: CLOSED_COURIER } }] }
          );
        }
        if (hasCustomRange) {
          whereConditions.AND.push(
            dateType === "actualPickupDate" ? actualPickupInRange(customRange) : { appointmentDate: customRange }
          );
        }
      }
    } else if (tab === "upcoming") {
      if (quickRange) whereConditions.AND.push({ createdAt: quickRange });
      else if (quickDate === "overdue") whereConditions.AND.push({ roExpiryDate: { lt: w.todayStart } });
      if (hasCustomRange) {
        const field = ["createdAt", "roExpiryDate"].includes(dateType) ? dateType : "createdAt";
        whereConditions.AND.push({ [field]: customRange });
      }
    } else {
      // General / Kanban / Timeline views
      if (quickRange) {
        whereConditions.AND.push({
          OR: [{ appointmentDate: quickRange }, { deliveryDate: quickRange }],
        });
      } else if (quickDate === "overdue") {
        whereConditions.AND.push(...getPastDueConditions(w.todayStart));
      }
      if (hasCustomRange) {
        const field = ["appointmentDate", "deliveryDate", "createdAt"].includes(dateType) ? dateType : "appointmentDate";
        whereConditions.AND.push({ [field]: customRange });
      }
    }

    // Text Search
    if (search) {
      whereConditions.AND.push({
        OR: [
          { id: { equals: search } },
          { roPoNumber: { contains: search, mode: "insensitive" } },
          { trackingId: { contains: search, mode: "insensitive" } },
          { appointmentId: { contains: search, mode: "insensitive" } },
          { invoiceNo: { contains: search, mode: "insensitive" } },
          { warehouseName: { contains: search, mode: "insensitive" } },
          { itemName: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    // Sorting definition: include all sortable columns
    const validSortFields = [
      "createdAt",
      "updatedAt",
      "roPoNumber",
      "appointmentDate",
      "deliveryDate",
      "pickupDate",
      "channel",
      "courierPartner",
      "warehouseName",
      "trackingId",
      "appointmentId",
      "invoiceNo",
      "boxCount",
      "courierStatus",
      "status",
    ];
    const orderField = validSortFields.includes(sortBy) ? sortBy : "createdAt";

    const orderInclude = {
      client: {
        select: {
          id: true,
          name: true,
          code: true,
          city: true,
          address: true,
        },
      },
      items: {
        orderBy: ORDER_ITEMS_ORDER_BY,
        select: {
          id: true,
          itemName: true,
          totalQty: true,
          boxCount: true,
          lengthCm: true,
          widthCm: true,
          heightCm: true,
          weightKg: true,
          remainderQty: true,
          remainderLengthCm: true,
          remainderWidthCm: true,
          remainderHeightCm: true,
          remainderWeightKg: true,
          boxDimensions: true,
        },
      },
      auditLogs: {
        orderBy: { timestamp: "desc" as const },
        take: 1,
        select: { userName: true, timestamp: true },
      },
      documents: { select: { docType: true } },
      statusHistory: {
        orderBy: { timestamp: "desc" as const },
        take: 1,
        select: { userName: true, timestamp: true },
      },
    };

    let total: number;
    let orders: Awaited<ReturnType<typeof fetchPage>>;
    let kanban: { counts: Record<string, number>; columnLimit: number } | null = null;
    function fetchPage(where: any, skip: number, take: number) {
      return db.consignmentOrder.findMany({
        where,
        orderBy: { [orderField]: sortDir },
        skip,
        take,
        include: orderInclude,
      });
    }

    if (tab === "kanban") {
      // Kanban: one count + one capped query per column, using the same stage partition the board
      // renders (getKanbanStage), so counts are exact and no column is starved by a page cap.
      const perStage = await Promise.all(
        KANBAN_BOARD_STAGES.map(async (stage) => {
          const where = { AND: [whereConditions, KANBAN_STAGE_CONDITIONS[stage]] };
          const [count, rows] = await Promise.all([
            db.consignmentOrder.count({ where }),
            fetchPage(where, 0, KANBAN_COLUMN_LIMIT),
          ]);
          return { stage, count, rows };
        })
      );
      const counts: Record<string, number> = {};
      for (const p of perStage) counts[p.stage] = p.count;
      kanban = { counts, columnLimit: KANBAN_COLUMN_LIMIT };
      total = perStage.reduce((sum, p) => sum + p.count, 0);
      orders = perStage.flatMap((p) => p.rows);
    } else {
      // Query DB in parallel for count and rows
      [total, orders] = await Promise.all([
        db.consignmentOrder.count({ where: whereConditions }),
        fetchPage(whereConditions, (page - 1) * pageSize, pageSize),
      ]);
    }

    // The desks show a channel's only carrier (Amazon → Amazon ATS) as already chosen. Save it, so
    // the main app and BoxTrace see the same courier instead of a blank (choosing the value the
    // picker already shows never fired a save).
    await persistDefaultCouriers(orders);

    // Speed: notes, planned pickups and dispatch events are independent lookups, so they run in
    // parallel. Planned pickups only matter before pickup (not on the Appointment desk); actual
    // pickup only for dispatched orders.
    const orderIds = orders.map((o) => o.id);
    const dispatchedIds = orders.filter((o) => hasInTransitMarker(o)).map((o) => o.id);
    const planIds = tab === "appointment" ? [] : orders.filter((o) => !hasInTransitMarker(o)).map((o) => o.id);
    const [notesMap, plansMap, dispatchHistory, dispatchAudits, approvalsMap] = await Promise.all([
      getAppointmentNotesMap(orderIds),
      planIds.length ? getPickupPlansMap(planIds) : Promise.resolve(new Map() as Awaited<ReturnType<typeof getPickupPlansMap>>),
      // Actual pickup = the dispatch event recorded by the main app (status -> In Transit, or pickupDone)
      dispatchedIds.length
        ? db.orderStatusHistory.findMany({
            where: { orderId: { in: dispatchedIds }, toStatus: { in: IN_TRANSIT_ORDER_STATUSES, mode: "insensitive" } },
            select: { orderId: true, toStatus: true, timestamp: true },
          })
        : Promise.resolve([] as Array<{ orderId: string; toStatus: string | null; timestamp: Date }>),
      dispatchedIds.length
        ? db.auditLog.findMany({
            where: {
              orderId: { in: dispatchedIds },
              OR: [
                { fieldChanged: "pickupDone", newValue: { in: ["true", "1"] } },
                { action: "STATUS_CHANGE", newValue: { in: IN_TRANSIT_ORDER_STATUSES, mode: "insensitive" } },
              ],
            },
            select: { orderId: true, action: true, fieldChanged: true, newValue: true, timestamp: true },
          })
        : Promise.resolve([] as Array<{ orderId: string | null; action: string; fieldChanged: string | null; newValue: string | null; timestamp: Date }>),
      // Junior changes waiting for the senior logistics manager ("Needs approval")
      getPendingApprovalsMap(orderIds),
    ]);
    const actualPickupById = new Map<string, Date | null>();
    for (const id of dispatchedIds) {
      actualPickupById.set(
        id,
        getActualPickupDate({
          statusHistory: dispatchHistory.filter((h) => h.orderId === id),
          auditLogs: dispatchAudits.filter((a) => a.orderId === id),
        })
      );
    }

    // Enrich orders with boxDimensionGroups, audit info, and isolated personal notes
    const enrichedOrders = orders.map((order) => {
      const boxDimensionGroups = extractBoxDimensionGroups(order);

      const latestUser =
        order.auditLogs?.[0]?.userName || order.statusHistory?.[0]?.userName || null;

      // Same classifier as the desks / Kanban; a deliveryDate alone never means Delivered
      const isDelivered = isDeliveredOrder(order);
      const isInTransit = hasInTransitMarker(order);
      const isGrnIssue = isGrnIssueOrder(order);

      const computedDeliveryStatus = isGrnIssue
        ? "GRN Issue"
        : isDelivered
        ? "Delivered"
        : isInTransit
        ? "In Transit"
        : "Pending";

      const noteItem = notesMap.get(order.id);
      const effectiveCourier = getEffectiveCourierPartner(order.channel, order.courierPartner);
      const { documents, ...orderFields } = order;
      const actualPickup = actualPickupById.get(order.id) ?? null;

      return {
        ...toClientOrder(orderFields),
        isFullyPacked: isFullyPacked(order),
        hasAppointmentSlip: hasAppointmentSlip({ documents }),
        actualPickupDate: actualPickup ? actualPickup.toISOString() : null,
        pickupPlan: plansMap.get(order.id) ?? null,
        pendingApproval: approvalsMap.get(order.id) ?? null,
        courierPartner: effectiveCourier,
        boxDimensionGroups,
        trackingLink: order.trackingLink || null, // No automatic external URL generation
        lastUpdatedBy: latestUser,
        deliveryStatus: computedDeliveryStatus,
        kanbanStage: getKanbanStage(order),
        personalNote: noteItem?.note || null,
        personalNoteUpdatedAt: noteItem?.updatedAt ? noteItem.updatedAt.toISOString() : null,
        personalNoteUpdatedBy: noteItem?.updatedBy || null,
      };
    });

    return NextResponse.json({
      orders: enrichedOrders,
      pagination: kanban
        ? { page: 1, pageSize: orders.length, total, totalPages: 1 }
        : {
            page,
            pageSize,
            total,
            totalPages: Math.ceil(total / pageSize),
          },
      ...(kanban ? { kanban } : {}),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to fetch orders" },
      { status: 500 }
    );
  }
}

async function persistDefaultCouriers(orders: Array<{ id: string; channel: string; roPoNumber: string; courierPartner: string | null }>) {
  const byCourier = new Map<string, typeof orders>();
  for (const o of orders) {
    if (o.courierPartner && o.courierPartner.trim()) continue;
    const def = getDefaultCourierForChannel(o.channel);
    if (!def) continue;
    byCourier.set(def, [...(byCourier.get(def) || []), o]);
  }
  for (const [courier, rows] of byCourier) {
    try {
      const saved = await db.$transaction(async (tx) => {
        // Re-checked inside the transaction so a courier set meanwhile (in either app) is never overwritten
        const stillEmpty = await tx.consignmentOrder.findMany({
          where: { id: { in: rows.map((r) => r.id) }, OR: [{ courierPartner: null }, { courierPartner: "" }] },
          select: { id: true, channel: true, roPoNumber: true },
        });
        if (stillEmpty.length === 0) return [];
        await tx.consignmentOrder.updateMany({
          where: { id: { in: stillEmpty.map((r) => r.id) }, OR: [{ courierPartner: null }, { courierPartner: "" }] },
          data: { courierPartner: courier, updatedAt: new Date() },
        });
        await tx.auditLog.createMany({
          data: stillEmpty.map((r) => ({
            orderId: r.id,
            userId: null,
            userName: "System",
            userRole: null,
            action: "UPDATE",
            fieldChanged: "courierPartner",
            oldValue: "(none)",
            newValue: courier,
            metadata: { app: "Appointment Management", source: "channel default courier", channel: r.channel, roPoNumber: r.roPoNumber },
          })),
        });
        return stillEmpty.map((r) => r.id);
      });
      const savedIds = new Set(saved);
      for (const r of rows) if (savedIds.has(r.id)) r.courierPartner = courier;
    } catch (e) {
      console.error("[orders] could not save default courier:", e);
    }
  }
}
