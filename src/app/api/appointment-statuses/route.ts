import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { validateStatusLabel } from "@/lib/appointment-status";
import { createCustomStatus, listCustomStatuses, reorderCustomStatuses, StatusError } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

/** GET: the team's own Appointment desk statuses (one tab each). */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
  return NextResponse.json({ statuses: await listCustomStatuses() });
}

/** POST { label, color? }: a new status; a tab for it appears on the Appointment desk. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const problem = validateStatusLabel(body?.label);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  try {
    const status = await createCustomStatus(String(body.label), body?.color, user.name || user.username);
    return NextResponse.json({ status }, { status: 201 });
  } catch (err: any) {
    if (err instanceof StatusError) return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    console.error("[appointment-statuses] create failed:", err);
    return NextResponse.json({ error: "Could not create the status" }, { status: 500 });
  }
}

/** PUT { order: [statusId, …] }: the team's tabs in a new order (first to last). */
export async function PUT(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const order = Array.isArray(body?.order) ? body.order.map((x: unknown) => String(x)) : null;
  if (!order || order.length === 0 || order.length > 200) {
    return NextResponse.json({ error: "Send order: the status ids, first to last" }, { status: 400 });
  }
  try {
    return NextResponse.json({ statuses: await reorderCustomStatuses(order) });
  } catch (err: any) {
    console.error("[appointment-statuses] reorder failed:", err);
    return NextResponse.json({ error: "Could not reorder the statuses" }, { status: 500 });
  }
}
