import {
  isVisibleInAppointmentApp,
  isOnAppointmentDesk,
  isClosedOrder,
  isPodPendingOrder,
  isRtoOrder,
  isUndeliveredOrder,
  POD_PENDING_STATUS,
  type OrderStageFields,
} from "@/lib/order-filters";
import { canMarkDelivered, canSeeOrder } from "@/lib/permissions";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { toClientOrder } from "@/lib/order-redaction";
import { db } from "@/lib/db";
import { parseDateInput, istDayStart } from "@/lib/date-utils";
import { extractBoxDimensionGroups } from "@/lib/dimension-helper";
import { MAX_POD_BYTES, POD_ACCEPTED_EXTENSIONS, POD_DOC_TYPE, PodRecord, isAcceptedPodFile } from "@/lib/pod";
import { ORDERED_ITEMS } from "@/lib/order-item-order";
import { withJuniorReview } from "@/lib/junior-review-route";
import { ensureAppointmentStatusTables, setOrderCustomStatus } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

/** A refusal decided on the locked row (the transaction is rolled back). */
class DeliverRefusal extends Error {
  constructor(public httpStatus: number, public payload: Record<string, unknown>) {
    super(String(payload.error || "Refused"));
  }
}

/**
 * Only an open, in-transit order (exactly the Appointment desk's rule) can be marked Delivered.
 * Returns the refusal, or null when the order may be delivered.
 */
function deliverRefusal(order: OrderStageFields & { isDeleted?: boolean | null }): DeliverRefusal | null {
  if (!isVisibleInAppointmentApp(order)) return new DeliverRefusal(404, { error: "Order not found" });
  if (isClosedOrder(order)) {
    return new DeliverRefusal(409, {
      error: `This order is already "${order.status || order.courierStatus}".`,
      code: "ORDER_CLOSED",
    });
  }
  if (isRtoOrder(order)) {
    return new DeliverRefusal(409, { error: "This order is RTO (returned to origin); it cannot be marked Delivered.", code: "RTO" });
  }
  if (!isOnAppointmentDesk(order)) {
    return new DeliverRefusal(409, {
      error: "Only in-transit orders can be marked Delivered. Dispatch happens through the BoxTrace gate in the main consignment app.",
      code: "NOT_IN_TRANSIT",
    });
  }
  return null;
}

/**
 * POST multipart { file?, deliveryDate?, remarks? }: Mark Delivered.
 * - With the POD: the order becomes Delivered (GRN starts), in one transaction.
 * - Without the POD: the order becomes "POD Pending". It stays open (Appointment desk, main app In
 *   Transit tab) with the delivery date recorded, and becomes Delivered when the POD is uploaded,
 *   here (same call with the file) or in the main app.
 */
async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    }

    const { id } = await params;
    // Fast pre-check before reading the upload; re-checked on the locked row below
    const precheck = await db.consignmentOrder.findUnique({ where: { id } });
    if (!precheck || !canSeeOrder(user, precheck.channel)) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    if (!canMarkDelivered(user, precheck.channel)) {
      return NextResponse.json({ error: `Forbidden: needs the 'Mark delivered' permission on ${precheck.channel}` }, { status: 403 });
    }
    const early = deliverRefusal(precheck);
    if (early) return NextResponse.json(early.payload, { status: early.httpStatus });

    const form = await req.formData();
    const file = form.get("file");
    const hasFile = !!file && typeof file !== "string" && (file as File).size !== undefined;
    if (!hasFile && isPodPendingOrder(precheck)) {
      return NextResponse.json(
        { error: "This order is already marked delivered and waiting for its POD. Upload the POD to complete it.", code: "POD_PENDING" },
        { status: 409 }
      );
    }
    const f = hasFile ? (file as File) : null;
    const fileName = f ? (f.name || "POD").replace(/[^a-zA-Z0-9._-]/g, "_") : "";
    if (f) {
      if (f.size === 0) return NextResponse.json({ error: "The POD file is empty." }, { status: 400 });
      if (f.size > MAX_POD_BYTES) {
        return NextResponse.json({ error: `POD is too large. Maximum size is ${MAX_POD_BYTES / (1024 * 1024)} MB.` }, { status: 413 });
      }
      if (!isAcceptedPodFile(fileName)) {
        return NextResponse.json({ error: `POD must be one of: ${POD_ACCEPTED_EXTENSIONS.join(", ")}` }, { status: 415 });
      }
    }

    const rawDate = form.get("deliveryDate");
    let deliveryDate = new Date();
    let dateGiven = false;
    if (rawDate && String(rawDate).trim()) {
      dateGiven = true;
      const parsed = parseDateInput(String(rawDate));
      if (!parsed) return NextResponse.json({ error: "Invalid delivery date." }, { status: 400 });
      // At most the end of today in IST (business dates are Asia/Kolkata; servers run in UTC)
      if (parsed.getTime() >= istDayStart(new Date(), 1).getTime()) {
        return NextResponse.json({ error: "Delivery date cannot be in the future." }, { status: 400 });
      }
      deliveryDate = parsed;
    }
    const remarks = String(form.get("remarks") || "").trim();
    const buffer = f ? Buffer.from(await f.arrayBuffer()) : null;
    // A delivered / Undelivered / RTO order leaves the team's own status tab
    await ensureAppointmentStatusTables();
    const actor = user.name || user.username;

    const updated = await db.$transaction(async (tx) => {
      // Lock the row and re-read it: two concurrent Mark Delivered calls cannot both pass, and
      // customData written meanwhile by the main app / Delhivery / Delhivery Enterprise is kept.
      await tx.$queryRaw`SELECT id FROM "ConsignmentOrder" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.consignmentOrder.findUnique({ where: { id } });
      if (!existing) throw new DeliverRefusal(404, { error: "Order not found" });
      const refusal = deliverRefusal(existing);
      if (refusal) throw refusal;
      const custom = (existing.customData as any) || {};
      const wasPodPending = isPodPendingOrder(existing);
      await setOrderCustomStatus(tx, id, null, user.name || user.username);

      if (!f || !buffer) {
        // Delivered without the POD: "POD Pending" until the POD is uploaded
        if (wasPodPending) throw new DeliverRefusal(409, { error: "This order is already waiting for its POD.", code: "POD_PENDING" });
        const order = await tx.consignmentOrder.update({
          where: { id },
          data: {
            status: POD_PENDING_STATUS,
            deliveryDate,
            // Undelivered, then delivered after all: back to the milestone it had before
            ...(isUndeliveredOrder(existing) ? { courierStatus: custom.deliveryException?.previousCourierStatus ?? null } : {}),
            customData: { ...custom, podPending: { markedAt: new Date().toISOString(), markedBy: actor, remarks: remarks || null } },
            updatedAt: new Date(),
          },
          include: { client: true, items: ORDERED_ITEMS },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: id,
            fromStatus: existing.status || existing.courierStatus || "Pending",
            toStatus: POD_PENDING_STATUS,
            userId: user.id,
            userName: actor,
            userRole: null,
            department: user.department || "Logistics",
            reason: remarks || "Marked delivered from Appointment Desk; POD to follow",
            metadata: { source: "Appointment Desk", deliveryDate: deliveryDate.toISOString() },
          },
        });
        await tx.auditLog.create({
          data: {
            orderId: id,
            userId: user.id,
            userName: actor,
            userRole: null,
            action: "STATUS_CHANGE",
            fieldChanged: "status",
            oldValue: existing.status || "(none)",
            newValue: POD_PENDING_STATUS,
            metadata: { app: "Appointment Management", channel: existing.channel, roPoNumber: existing.roPoNumber },
          },
        });
        return order;
      }

      const doc = await tx.orderDocument.create({
        data: {
          orderId: id,
          roPoNumber: existing.roPoNumber,
          channel: existing.channel,
          docType: POD_DOC_TYPE,
          fileName,
          fileUrl: "pending",
          fileSize: buffer.length,
          mimeType: f.type || null,
          uploadedById: user.id,
          uploadedByName: actor,
          blob: { create: { data: buffer } },
        },
      });
      // Served by the main app at this path; this app serves it at /api/orders/:id/pod
      await tx.orderDocument.update({ where: { id: doc.id }, data: { fileUrl: `/api/documents/${doc.id}/file` } });

      const pod: PodRecord = {
        documentId: doc.id,
        fileName,
        mimeType: f.type || null,
        uploadedAt: new Date().toISOString(),
        uploadedBy: actor,
        source: "APPOINTMENT_APP",
      };

      const order = await tx.consignmentOrder.update({
        where: { id },
        data: {
          status: "Delivered",
          courierStatus: "Delivered",
          // pickupDone is never written here: only the main app's BoxTrace gate sets it
          // A POD Pending order keeps the delivery date entered when it was marked, unless a new one is given
          deliveryDate: wasPodPending && !dateGiven && existing.deliveryDate ? existing.deliveryDate : deliveryDate,
          grnStatus: "Awaiting GRN",
          customData: { ...custom, fulfilmentStatus: "Delivered", pod, podPending: undefined },
          updatedAt: new Date(),
        },
        include: { client: true, items: ORDERED_ITEMS },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: id,
          fromStatus: existing.status || existing.courierStatus || "Pending",
          toStatus: "Delivered",
          userId: user.id,
          userName: actor,
          userRole: null,
          department: user.department || "Logistics",
          reason: remarks || (wasPodPending ? "POD uploaded from Appointment Desk (was POD Pending)" : "Marked Delivered from Appointment Desk with POD"),
          metadata: { source: "Appointment Desk", podDocumentId: doc.id, podFileName: fileName },
        },
      });
      for (const entry of [
        { field: "status", oldVal: existing.status || "(none)", newVal: "Delivered" },
        { field: "pod", oldVal: custom.pod?.fileName || "(none)", newVal: fileName },
      ]) {
        await tx.auditLog.create({
          data: {
            orderId: id,
            userId: user.id,
            userName: actor,
            userRole: null,
            action: "UPDATE",
            fieldChanged: entry.field,
            oldValue: entry.oldVal,
            newValue: entry.newVal,
            metadata: { app: "Appointment Management", channel: existing.channel, roPoNumber: existing.roPoNumber },
          },
        });
      }
      return order;
    });

    return NextResponse.json({
      success: true,
      order: { ...toClientOrder(updated), boxDimensionGroups: extractBoxDimensionGroups(updated) },
    });
  } catch (error: any) {
    if (error instanceof DeliverRefusal) {
      return NextResponse.json(error.payload, { status: error.httpStatus });
    }
    console.error("[deliver] failed:", error);
    return NextResponse.json({ error: "Failed to mark delivered" }, { status: 500 });
  }
}

/** Junior logistics manager: recorded as "Needs approval" once it succeeds. */
export const POST = withJuniorReview(postHandler, (body) => ({
  label: "Marked delivered",
  detail: body?.order?.status ? `Status: ${body.order.status}` : null,
}));
