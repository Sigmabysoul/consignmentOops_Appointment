import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { isJuniorLogistics, isSeniorLogistics } from "@/lib/permissions";
import { approvalChannelScope, countPendingApprovals } from "@/lib/change-approvals";

export const dynamic = "force-dynamic";

// GET /api/approvals/summary: the header badge. Seniors get the pending count on their platforms.
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const level = isSeniorLogistics(user) ? "senior" : isJuniorLogistics(user) ? "junior" : "none";
  const pending = level === "senior" ? await countPendingApprovals(approvalChannelScope(user)) : null;
  return NextResponse.json({ level, pending });
}
