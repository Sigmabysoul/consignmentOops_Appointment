import { NextRequest, NextResponse } from "next/server";
import { canSeeOrder, type PermissionHolder } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import {
  getSingleAppointmentNote,
  saveSingleAppointmentNote,
  deleteSingleAppointmentNote,
} from "@/lib/appointment-notes";
import { db } from "@/lib/db";
import { isVisibleInAppointmentApp } from "@/lib/order-filters";
import { isJuniorLogistics } from "@/lib/permissions";
import { recordJuniorChanges } from "@/lib/change-approvals";

/** Junior logistics manager: a note change is kept as "Needs approval". Never fails the request. */
async function recordNoteChange(user: Parameters<typeof recordJuniorChanges>[0], id: string, before: string | null, after: string | null) {
  if ((before || null) === (after || null)) return;
  try {
    const order = await db.consignmentOrder.findUnique({ where: { id }, select: { id: true, channel: true, roPoNumber: true } });
    if (order) await recordJuniorChanges(user, order, [{ kind: "NOTE", field: "personalNote", oldValue: before, newValue: after }]);
  } catch (err: any) {
    console.warn("[ChangeApproval] note record failed:", err?.message || err);
  }
}

/** Notes exist only for orders this app can see (hidden orders → 404, like every order route). */
async function isOrderVisible(id: string, user: PermissionHolder): Promise<boolean> {
  const order = await db.consignmentOrder.findUnique({
    where: { id },
    select: { status: true, courierStatus: true, isDeleted: true, isArchived: true, channel: true },
  });
  return isVisibleInAppointmentApp(order) && canSeeOrder(user, order!.channel);
}

export const dynamic = "force-dynamic";

// GET /api/orders/[id]/note — fetch isolated personal note
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    if (!(await isOrderVisible(id, user))) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const note = await getSingleAppointmentNote(id);

    return NextResponse.json({
      orderId: id,
      note: note?.note || "",
      updatedAt: note?.updatedAt || null,
      updatedBy: note?.updatedBy || null,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to fetch personal note" },
      { status: 500 }
    );
  }
}

// POST /api/orders/[id]/note — save or update isolated personal note
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    if (!(await isOrderVisible(id, user))) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const body = await req.json();
    const noteContent = body.note !== undefined ? String(body.note).trim() : "";
    const before = isJuniorLogistics(user) ? (await getSingleAppointmentNote(id))?.note ?? null : null;

    if (!noteContent) {
      await deleteSingleAppointmentNote(id);
      if (isJuniorLogistics(user)) await recordNoteChange(user, id, before, null);
      return NextResponse.json({
        success: true,
        orderId: id,
        note: "",
        message: "Personal note cleared",
      });
    }

    const saved = await saveSingleAppointmentNote(
      id,
      noteContent,
      user.name || user.username
    );
    if (isJuniorLogistics(user)) await recordNoteChange(user, id, before, saved?.note || noteContent);

    return NextResponse.json({
      success: true,
      orderId: id,
      note: saved?.note || noteContent,
      updatedAt: saved?.updatedAt || new Date(),
      updatedBy: saved?.updatedBy || (user.name || user.username),
      message: "Personal note saved successfully",
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to save personal note" },
      { status: 500 }
    );
  }
}

// DELETE /api/orders/[id]/note — clear isolated note
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    if (!(await isOrderVisible(id, user))) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const before = isJuniorLogistics(user) ? (await getSingleAppointmentNote(id))?.note ?? null : null;
    await deleteSingleAppointmentNote(id);
    if (isJuniorLogistics(user)) await recordNoteChange(user, id, before, null);

    return NextResponse.json({ success: true, message: "Personal note removed" });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to delete note" },
      { status: 500 }
    );
  }
}
