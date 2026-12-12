import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { validateStatusLabel } from "@/lib/appointment-status";
import { archiveCustomStatus, StatusError, updateCustomStatus } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

async function guard(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!user.isLogisticsAuthorized) return { error: NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 }) };
  return { user };
}

/** PATCH { label?, color? }: rename / recolour a status. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.error) return g.error;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body?.label !== undefined) {
    const problem = validateStatusLabel(body.label);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  }
  try {
    await updateCustomStatus(id, { label: body?.label, color: body?.color });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err instanceof StatusError) return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    return NextResponse.json({ error: "Could not update the status" }, { status: 500 });
  }
}

/** DELETE: removes the status and its tab (only when no order has it). */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.error) return g.error;
  const { id } = await params;
  try {
    await archiveCustomStatus(id);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err instanceof StatusError) return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    return NextResponse.json({ error: "Could not remove the status" }, { status: 500 });
  }
}
