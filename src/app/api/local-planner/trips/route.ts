import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { bookTrip, listTrips, parseBookTripInput, type TripListFilter } from "@/lib/local-trips";

export const dynamic = "force-dynamic";

const FILTERS: TripListFilter[] = ["upcoming", "past", "cancelled"];

// GET /api/local-planner/trips?filter=upcoming|past|cancelled
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    const raw = (req.nextUrl.searchParams.get("filter") || "upcoming").toLowerCase().trim();
    if (!FILTERS.includes(raw as TripListFilter)) {
      return NextResponse.json({ error: "filter must be upcoming, past or cancelled" }, { status: 400 });
    }
    return NextResponse.json({ trips: await listTrips(user, raw as TripListFilter) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to load trips" }, { status: 500 });
  }
}

// POST /api/local-planner/trips: book a trip (re-validated on the server)
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    const body = await req.json().catch(() => null);
    const parsed = parseBookTripInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await bookTrip(user, parsed.input);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ trip: result.trip }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Failed to book the trip" }, { status: 500 });
  }
}
