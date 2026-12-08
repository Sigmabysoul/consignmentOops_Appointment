import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { isSeniorLogistics } from "@/lib/permissions";
import { approvalChannelScope, approveChanges, listApprovals, rejectChange } from "@/lib/change-approvals";

export const dynamic = "force-dynamic";

const FORBIDDEN = "Forbidden: only the senior logistics manager can review changes";

async function seniorOrRefusal(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized || !isSeniorLogistics(user)) return NextResponse.json({ error: FORBIDDEN }, { status: 403 });
  return user;
}

// GET /api/approvals?status=PENDING|REVIEWED: junior changes on the senior's platforms
export async function GET(req: NextRequest) {
  try {
    const user = await seniorOrRefusal(req);
    if (user instanceof NextResponse) return user;
    const status = req.nextUrl.searchParams.get("status") === "REVIEWED" ? "REVIEWED" : "PENDING";
    const items = await listApprovals({ status, channels: approvalChannelScope(user) });
    return NextResponse.json({ status, items });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to load approvals" }, { status: 500 });
  }
}

/**
 * POST /api/approvals
 *   { action: "approve", ids: string[], note? }  approve one or many pending changes
 *   { action: "reject",  id: string,   note? }   reject one change (rolled back where possible)
 */
export async function POST(req: NextRequest) {
  try {
    const user = await seniorOrRefusal(req);
    if (user instanceof NextResponse) return user;
    const body = await req.json().catch(() => ({}));
    const channels = approvalChannelScope(user);
    const reviewer = { id: user.id, name: user.name || user.username };
    const note = typeof body?.note === "string" ? body.note : null;

    if (body?.action === "approve") {
      const ids = Array.isArray(body.ids) ? body.ids.filter((x: unknown) => typeof x === "string").slice(0, 2000) : [];
      if (!ids.length) return NextResponse.json({ error: "Nothing selected to approve." }, { status: 400 });
      const approved = await approveChanges(ids, reviewer, channels, note);
      return NextResponse.json({ success: true, approved });
    }
    if (body?.action === "reject") {
      if (typeof body.id !== "string" || !body.id) return NextResponse.json({ error: "Missing change id." }, { status: 400 });
      const result = await rejectChange(body.id, reviewer, channels, note);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
      return NextResponse.json({
        success: true,
        reverted: result.reverted,
        notReverted: result.notReverted ?? null,
        ...(result.removedFromTrips ? { removedFromTrips: result.removedFromTrips } : {}),
      });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to review changes" }, { status: 500 });
  }
}
