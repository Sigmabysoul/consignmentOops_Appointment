import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canMarkDelivered, canSeeOrder } from "@/lib/permissions";
import { toClientOrder } from "@/lib/order-redaction";
import { extractBoxDimensionGroups } from "@/lib/dimension-helper";
import { ORDERED_ITEMS } from "@/lib/order-item-order";
import { withJuniorReview } from "@/lib/junior-review-route";
import {
  isClosedOrder,
  isOnAppointmentDesk,
  isPodPendingOrder,
  isRtoOrder,
  isUndeliveredOrder,
  isVisibleInAppointmentApp,
  RTO_STATUS,
  UNDELIVERED_STATUS,
} from "@/lib/order-filters";
import { customStatusIdOf, isCustomSubview } from "@/lib/appointment-status";
import { ensureAppointmentStatusTables, setOrderCustomStatus } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

class Refusal extends Error {
  constructor(public httpStatus: number, public payload: Record<string, unknown>) {
    super(String(payload.error || "Refused"));
  }
}

const BUILT_IN = ["in_transit", "undelivered", "rto"] as const;

/**
 * POST { status: "in_transit" | "undelivered" | "rto" | "custom:<id>", remarks? }
 * The Appointment desk's status dropdown: the order moves to that status's tab. Delivered is not
 * set here (it needs Mark delivered, with the POD now or later).
 *
 * - Undelivered / RTO: the shipment milestone (courierStatus), as the main app shows it; the
 *   milestone it replaced is kept in customData.deliveryException to restore it later.
 * - In transit: back on its way (Not booked / Appointment booked by its appointment date).
 * - custom:<id>: one of the team's own statuses (this app's table; the main app keeps In Transit).
 * Every move is written to the audit log (field "appointmentStatus") with who and when.
 */
async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const target = String(body?.status || "").trim();
    if (!(BUILT_IN as readonly string[]).includes(target) && !isCustomSubview(target)) {
      return NextResponse.json({ error: 'status must be "in_transit", "undelivered", "rto" or "custom:<id>"' }, { status: 400 });
    }
    const remarks = String(body?.remarks || "").trim().slice(0, 500);
    const actor = user.name || user.username;

    const precheck = await db.consignmentOrder.findUnique({ where: { id } });
    if (!precheck || !canSeeOrder(user, precheck.channel)) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    if (!canMarkDelivered(user, precheck.channel)) {
      return NextResponse.json({ error: `Forbidden: needs the 'Mark delivered' permission on ${precheck.channel}` }, { status: 403 });
    }
    await ensureAppointmentStatusTables();

    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ConsignmentOrder" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.consignmentOrder.findUnique({ where: { id } });
      if (!existing || !isVisibleInAppointmentApp(existing)) throw new Refusal(404, { error: "Order not found" });
      if (isClosedOrder(existing)) throw new Refusal(409, { error: `This order is already "${existing.status || existing.courierStatus}".`, code: "ORDER_CLOSED" });
      if (!isOnAppointmentDesk(existing)) {
        throw new Refusal(409, { error: "Only picked-up (in transit) orders take an appointment status.", code: "NOT_IN_TRANSIT" });
      }
      if (isPodPendingOrder(existing)) {
        throw new Refusal(409, { error: "This order is marked delivered (POD pending): upload the POD to complete it.", code: "POD_PENDING" });
      }

      const currentCustom: any[] = await tx.$queryRawUnsafe(
        `SELECT s."statusId", c."label" FROM "AppointmentOrderStatus" s JOIN "AppointmentCustomStatus" c ON c."id" = s."statusId"
          WHERE s."orderId" = $1 AND c."archived" = false`,
        id
      );
      const custom = (existing.customData as Record<string, any>) || {};
      const exception = isRtoOrder(existing) ? "rto" : isUndeliveredOrder(existing) ? "undelivered" : null;
      const current = exception || (currentCustom[0] ? `custom:${currentCustom[0].statusId}` : "in_transit");
      const currentLabel = exception === "rto" ? RTO_STATUS : exception === "undelivered" ? UNDELIVERED_STATUS : currentCustom[0]?.label || "In transit";
      if (current === target) throw new Refusal(409, { error: `This order is already "${currentLabel}".`, code: "SAME_STATUS" });

      let targetLabel = target === "rto" ? RTO_STATUS : target === "undelivered" ? UNDELIVERED_STATUS : "In transit";
      let targetCustomId: string | null = null;
      if (isCustomSubview(target)) {
        targetCustomId = customStatusIdOf(target);
        const found: any[] = await tx.$queryRawUnsafe(
          `SELECT "label" FROM "AppointmentCustomStatus" WHERE "id" = $1 AND "archived" = false`,
          targetCustomId
        );
        if (!found.length) throw new Refusal(404, { error: "That status no longer exists. Refresh the page.", code: "NO_SUCH_STATUS" });
        targetLabel = found[0].label;
      }

      const now = new Date();
      const data: Record<string, any> = { updatedAt: now };
      let courierFrom: string | null = existing.courierStatus || null;
      let courierTo: string | null | undefined; // undefined = unchanged
      if (target === "undelivered" || target === "rto") {
        const milestone = target === "rto" ? RTO_STATUS : UNDELIVERED_STATUS;
        const previous = custom.deliveryException;
        // Undelivered → RTO keeps the milestone from before Undelivered
        const previousCourierStatus = exception ? previous?.previousCourierStatus ?? null : existing.courierStatus || null;
        courierTo = milestone;
        data.courierStatus = milestone;
        data.customData = {
          ...custom,
          deliveryException: {
            outcome: milestone,
            at: now.toISOString(),
            by: actor,
            remarks: remarks || null,
            previousCourierStatus,
            history: [...(Array.isArray(previous?.history) ? previous.history : []), { outcome: milestone, at: now.toISOString(), by: actor, remarks: remarks || null }],
          },
        };
      } else if (exception) {
        // Back on its way (or into a custom status): restore the milestone from before the exception
        const ex = custom.deliveryException || {};
        courierTo = ex.previousCourierStatus ?? null;
        data.courierStatus = courierTo;
        data.customData = {
          ...custom,
          deliveryException: {
            ...ex,
            clearedAt: now.toISOString(),
            clearedBy: actor,
            history: [...(Array.isArray(ex.history) ? ex.history : []), { outcome: targetLabel, at: now.toISOString(), by: actor, remarks: remarks || null }],
          },
        };
      }

      await setOrderCustomStatus(tx, id, targetCustomId, actor);
      const order = await tx.consignmentOrder.update({ where: { id }, data, include: { client: true, items: ORDERED_ITEMS } });

      if (courierTo !== undefined) {
        await tx.orderStatusHistory.create({
          data: {
            orderId: id,
            fromStatus: courierFrom || existing.status || "Pending",
            toStatus: courierTo || existing.status || "In Transit",
            userId: user.id,
            userName: actor,
            userRole: null,
            department: user.department || "Logistics",
            reason: remarks || `Status set to ${targetLabel} from Appointment Desk`,
            metadata: { source: "Appointment Desk", field: "courierStatus" },
          },
        });
        await tx.auditLog.create({
          data: {
            orderId: id,
            userId: user.id,
            userName: actor,
            userRole: null,
            action: "UPDATE",
            fieldChanged: "courierStatus",
            oldValue: courierFrom || "(none)",
            newValue: courierTo || "(none)",
            metadata: { app: "Appointment Management", channel: existing.channel, roPoNumber: existing.roPoNumber, remarks: remarks || null },
          },
        });
      }
      await tx.auditLog.create({
        data: {
          orderId: id,
          userId: user.id,
          userName: actor,
          userRole: null,
          action: "UPDATE",
          fieldChanged: "appointmentStatus",
          oldValue: currentLabel,
          newValue: targetLabel,
          metadata: { app: "Appointment Management", channel: existing.channel, roPoNumber: existing.roPoNumber, status: target, remarks: remarks || null },
        },
      });
      return { order, targetLabel };
    });

    return NextResponse.json({
      success: true,
      statusLabel: result.targetLabel,
      order: { ...toClientOrder(result.order), boxDimensionGroups: extractBoxDimensionGroups(result.order) },
    });
  } catch (error: any) {
    if (error instanceof Refusal) return NextResponse.json(error.payload, { status: error.httpStatus });
    console.error("[appointment-status] failed:", error);
    return NextResponse.json({ error: "Failed to change the status" }, { status: 500 });
  }
}

/** Junior logistics manager: recorded as "Needs approval" once it succeeds. */
export const POST = withJuniorReview(postHandler, (body) => ({
  label: `Status set to ${body?.statusLabel || "?"}`,
  detail: body?.order?.roPoNumber ? `Order ${body.order.roPoNumber}` : null,
}));
