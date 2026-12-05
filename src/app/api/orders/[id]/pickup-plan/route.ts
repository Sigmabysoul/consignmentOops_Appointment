import { NextRequest, NextResponse } from "next/server";
import { canBookCourier, canSeeOrder, FORBIDDEN_PLATFORM } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { hasInTransitMarker, isClosedOrder, isVisibleInAppointmentApp } from "@/lib/order-filters";
import { getPickupPlansMap, parsePlannedPickupInput, setPlannedPickupDate } from "@/lib/pickup-plan";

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

    const result = await setPlannedPickupDate(id, date, {
      reason: typeof body?.reason === "string" ? body.reason : null,
      changedBy: user.name || user.username,
    });
    return NextResponse.json({ orderId: id, ...result });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to save planned pickup date" }, { status: 500 });
  }
}
