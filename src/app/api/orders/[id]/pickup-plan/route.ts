import { NextRequest, NextResponse } from "next/server";
import { canBookCourier, canSeeOrder, FORBIDDEN_PLATFORM } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { hasInTransitMarker, isClosedOrder, isVisibleInAppointmentApp } from "@/lib/order-filters";
import { getPickupPlansMap, parsePlannedPickupInput, setPlannedPickupDate } from "@/lib/pickup-plan";
import { isJuniorLogistics } from "@/lib/permissions";
import { recordJuniorChanges } from "@/lib/change-approvals";
import { changeLocalOrderPickupDate, getActiveTripsMap } from "@/lib/local-trips";

export const dynamic = "force-dynamic";

async function loadOrder(id: string) {
  return db.consignmentOrder.findUnique({
    where: { id },
    select: {
      id: true, channel: true, roPoNumber: true, status: true, courierStatus: true, pickupDone: true,
      isDeleted: true, isArchived: true, customData: true, grnStatus: true,
    },
  });
}

// GET /api/orders/[id]/pickup-plan: planned pickup date + reschedule history (Appointment app only)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  const order = await loadOrder(id);
  if (!order || !isVisibleInAppointmentApp(order) || !canSeeOrder(user, order.channel)) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }
  const plan = (await getPickupPlansMap([id])).get(id) ?? null;
  return NextResponse.json({ orderId: id, plan });
}

// PUT /api/orders/[id]/pickup-plan  { plannedPickupDate: "YYYY-MM-DD" | null, reason?: string }
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const order = await loadOrder(id);
    if (!order || !isVisibleInAppointmentApp(order) || !canSeeOrder(user, order.channel)) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    if (!canBookCourier(user, order.channel)) {
      return NextResponse.json({ error: FORBIDDEN_PLATFORM }, { status: 403 });
    }
    if (hasInTransitMarker(order) || isClosedOrder(order)) {
      return NextResponse.json(
        { error: "This order has already been picked up; its planned pickup date can no longer change.", code: "ALREADY_PICKED_UP" },
        { status: 409 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const raw = body?.plannedPickupDate;
    const date = parsePlannedPickupInput(raw);
    if (raw !== null && raw !== undefined && String(raw).trim() !== "" && !date) {
      return NextResponse.json({ error: "Planned pickup date is not a valid date." }, { status: 400 });
    }

    const junior = isJuniorLogistics(user);
    const reason = typeof body?.reason === "string" ? body.reason : null;

    // An order on a local trip is changed the normal way too: the trip follows (it moves when this
    // is its only order, otherwise the order leaves it). See changeLocalOrderPickupDate.
    const trip = (await getActiveTripsMap([id])).get(id);
    if (trip) {
      const moved = await changeLocalOrderPickupDate(user, id, trip, date, reason);
      if (!moved.ok) return NextResponse.json({ error: moved.error }, { status: moved.status });
      if (junior && moved.changed && !moved.juniorRecorded) {
        try {
          await recordJuniorChanges(user, order, [
            { kind: "PICKUP_PLAN", field: "plannedPickupDate", label: "Planned pickup date (taken off local trip)", oldValue: moved.previous, newValue: date },
          ]);
        } catch (err: any) {
          console.warn("[ChangeApproval] pickup plan record failed:", err?.message || err);
        }
      }
      const plan = (await getPickupPlansMap([id])).get(id) ?? null;
      return NextResponse.json({
        orderId: id,
        plan,
        changed: moved.changed,
        tripNote: moved.note || null,
        ...(junior && moved.changed ? { needsApproval: true } : {}),
      });
    }

    const before = junior ? (await getPickupPlansMap([id])).get(id)?.plannedPickupDate ?? null : null;
    const result = await setPlannedPickupDate(id, date, { reason, changedBy: user.name || user.username });
    if (junior && result.changed) {
      // Junior logistics manager: the new date stands, marked "Needs approval" for the senior.
      try {
        await recordJuniorChanges(user, order, [
          {
            kind: "PICKUP_PLAN",
            field: "plannedPickupDate",
            label: before ? "Planned pickup date (rescheduled)" : "Planned pickup date",
            oldValue: before,
            newValue: date,
          },
        ]);
      } catch (err: any) {
        console.warn("[ChangeApproval] pickup plan record failed:", err?.message || err);
      }
    }
    return NextResponse.json({ orderId: id, ...result, ...(junior && result.changed ? { needsApproval: true } : {}) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to save planned pickup date" }, { status: 500 });
  }
}
