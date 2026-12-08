import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getPlannerOverview } from "@/lib/local-planner-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    return NextResponse.json(await getPlannerOverview(user));
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to load the local planner" }, { status: 500 });
  }
}
