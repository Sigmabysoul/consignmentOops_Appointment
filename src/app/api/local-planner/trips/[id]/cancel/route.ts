import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { cancelTrip } from "@/lib/local-trips";

export const dynamic = "force-dynamic";

// POST /api/local-planner/trips/[id]/cancel
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    const { id } = await params;
    const result = await cancelTrip(user, id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ trip: result.trip });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to cancel the trip" }, { status: 500 });
  }
}
