import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canMarkDelivered, canSeeOrder } from "@/lib/permissions";
import { toClientOrder } from "@/lib/order-redaction";
import { extractBoxDimensionGroups } from "@/lib/dimension-helper";
import { ORDERED_ITEMS } from "@/lib/order-item-order";
import { withJuniorReview } from "@/lib/junior-review-route";
import { ensureAppointmentStatusTables, setOrderCustomStatus } from "@/lib/server/appointment-statuses";
import {
  deliveryOutcomeRefusal,
  isUndeliveredOrder,
  isVisibleInAppointmentApp,
  RTO_STATUS,
  UNDELIVERED_STATUS,
  type DeliveryOutcomeTarget,
} from "@/lib/order-filters";

export const dynamic = "force-dynamic";

class OutcomeRefusal extends Error {
  constructor(public httpStatus: number, public payload: Record<string, unknown>) {
    super(String(payload.error || "Refused"));
  }
}

/**
 * POST { outcome: "UNDELIVERED" | "RTO", remarks? }: moves a picked-up order on the Appointment
 * desk to Undelivered or RTO (Undelivered → RTO too). The shipment milestone (courierStatus)
 * carries it, so the main app shows the same; the milestone it replaced is kept in
 * customData.deliveryException so a later delivery can restore it.
 */
async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const outcome = String(body?.outcome || "").toUpperCase() as DeliveryOutcomeTarget;
    if (outcome !== "UNDELIVERED" && outcome !== "RTO") {
      return NextResponse.json({ error: 'outcome must be "UNDELIVERED" or "RTO".' }, { status: 400 });
    }
    const remarks = String(body?.remarks || "").trim().slice(0, 500);
    const target = outcome === "RTO" ? RTO_STATUS : UNDELIVERED_STATUS;
    const actor = user.name || user.username;

    const precheck = await db.consignmentOrder.findUnique({ where: { id } });
    if (!precheck || !canSeeOrder(user, precheck.channel)) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    if (!canMarkDelivered(user, precheck.channel)) {
      return NextResponse.json({ error: `Forbidden: needs the 'Mark delivered' permission on ${precheck.channel}` }, { status: 403 });
    }

    // The order leaves the team's own status tab (if it had one)
    await ensureAppointmentStatusTables();
    const updated = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ConsignmentOrder" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.consignmentOrder.findUnique({ where: { id } });
      if (!existing || !isVisibleInAppointmentApp(existing)) throw new OutcomeRefusal(404, { error: "Order not found" });
      const refusal = deliveryOutcomeRefusal(existing, outcome);
      if (refusal) throw new OutcomeRefusal(409, { error: refusal, code: "OUTCOME_REFUSED" });

      const custom = (existing.customData as Record<string, any>) || {};
      await setOrderCustomStatus(tx, id, null, user.name || user.username);
      const previous = custom.deliveryException;
      // Undelivered → RTO keeps the milestone from before Undelivered
      const previousCourierStatus = isUndeliveredOrder(existing)
        ? previous?.previousCourierStatus ?? null
        : existing.courierStatus || null;
      const now = new Date().toISOString();

      const order = await tx.consignmentOrder.update({
        where: { id },
        data: {
          courierStatus: target,
          customData: {
            ...custom,
            deliveryException: {
              outcome: target,
              at: now,
              by: actor,
              remarks: remarks || null,
              previousCourierStatus,
              history: [...(Array.isArray(previous?.history) ? previous.history : []), { outcome: target, at: now, by: actor, remarks: remarks || null }],
            },
          },
          updatedAt: new Date(),
        },
        include: { client: true, items: ORDERED_ITEMS },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: id,
          fromStatus: existing.courierStatus || existing.status || "Pending",
          toStatus: target,
          userId: user.id,
          userName: actor,
          userRole: null,
          department: user.department || "Logistics",
          reason: remarks || `Moved to ${target} from Appointment Desk`,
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
          oldValue: existing.courierStatus || "(none)",
          newValue: target,
          metadata: { app: "Appointment Management", channel: existing.channel, roPoNumber: existing.roPoNumber, remarks: remarks || null },
        },
      });
      return order;
    });

    return NextResponse.json({
      success: true,
      order: { ...toClientOrder(updated), boxDimensionGroups: extractBoxDimensionGroups(updated) },
    });
  } catch (error: any) {
    if (error instanceof OutcomeRefusal) return NextResponse.json(error.payload, { status: error.httpStatus });
    console.error("[delivery-outcome] failed:", error);
    return NextResponse.json({ error: "Failed to update the delivery outcome" }, { status: 500 });
  }
}

/** Junior logistics manager: recorded as "Needs approval" once it succeeds. */
export const POST = withJuniorReview(postHandler, (body) => ({
  label: body?.order?.courierStatus === RTO_STATUS ? "Moved to RTO" : "Moved to Undelivered",
  detail: body?.order?.courierStatus ? `Shipment: ${body.order.courierStatus}` : null,
}));
