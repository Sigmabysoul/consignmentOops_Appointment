import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { parseVehiclePatch, rescheduleTrip, updateTripVehicle } from "@/lib/local-trips";

export const dynamic = "force-dynamic";

// PATCH /api/local-planner/trips/[id]  { pickupDate: "YYYY-MM-DD" }  or  { vehicleId, vehicleNo?, driverPhone? }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    const { id } = await params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });

    let result;
    if (body.pickupDate !== undefined) {
      if (typeof body.pickupDate !== "string") {
        return NextResponse.json({ error: "pickupDate must be a valid date (YYYY-MM-DD)" }, { status: 400 });
      }
      result = await rescheduleTrip(user, id, body.pickupDate);
    } else if (typeof body.vehicleId === "string" && body.vehicleId.trim()) {
      const parsed = parseVehiclePatch(body);
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
      result = await updateTripVehicle(user, id, body.vehicleId.trim(), parsed.patch);
    } else {
      return NextResponse.json({ error: "Send pickupDate, or vehicleId with vehicleNo / driverPhone" }, { status: 400 });
    }
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ trip: result.trip });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to update the trip" }, { status: 500 });
  }
}
