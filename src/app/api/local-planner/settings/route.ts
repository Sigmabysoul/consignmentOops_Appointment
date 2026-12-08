import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canManageCouriers } from "@/lib/permissions";
import { getPlannerConfig, savePlannerConfig, PlannerValidationError } from "@/lib/local-planner-storage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const config = await getPlannerConfig();
    return NextResponse.json({ config, canEdit: canManageCouriers(user) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to load planner settings" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    if (!canManageCouriers(user)) {
      return NextResponse.json({ error: "Forbidden: needs the 'Courier settings & rate cards' permission" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid payload" }, { status: 400 });

    const config = await savePlannerConfig(
      { settings: body.settings, trucks: body.trucks, rates: body.rates },
      user.name || user.username || "Operator"
    );
    return NextResponse.json({ config });
  } catch (error: any) {
    if (error instanceof PlannerValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: error?.message || "Failed to save planner settings" }, { status: 500 });
  }
}
