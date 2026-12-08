import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { listWarehousePresets } from "@/lib/local-planner-storage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    return NextResponse.json({ presets: await listWarehousePresets() });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to load warehouse presets" }, { status: 500 });
  }
}
