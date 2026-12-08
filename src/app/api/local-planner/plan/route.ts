import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getStopPlan } from "@/lib/local-planner-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const params = req.nextUrl.searchParams;
    const stopKey = params.get("stop")?.trim();
    if (!stopKey) return NextResponse.json({ error: "stop is required" }, { status: 400 });
    const ordersParam = params.get("orders");
    const orderIds = ordersParam === null ? undefined : ordersParam.split(",").map((s) => s.trim()).filter(Boolean);

    const result = await getStopPlan(user, stopKey, orderIds);
    if (!result) return NextResponse.json({ error: "Unknown stop" }, { status: 404 });
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to plan the stop" }, { status: 500 });
  }
}
