import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * "Local" (own transport, no AWB) is a system courier: it must be offered for every
 * platform. The Consignment app seeds it at boot, but this app cannot rely on that
 * having run, so it applies the same idempotent guarantee: create it if absent,
 * reactivate it if disabled. Mirrors SYSTEM_COURIER_PRESETS in the Consignment app.
 */
const LOCAL_COURIER = {
  name: "Local",
  urlName: "direct",
  sortOrder: 99,
  trackingUrlPattern: "https://trackcourier.io/track-and-trace/{urlName}/{trackingId}",
};

async function ensureLocalCourier() {
  const existing = await db.courierPreset.findFirst({
    where: { name: { equals: LOCAL_COURIER.name, mode: "insensitive" } },
    select: { id: true, isActive: true },
  });
  if (!existing) {
    await db.courierPreset.createMany({
      data: [{ ...LOCAL_COURIER, isActive: true }],
      skipDuplicates: true,
    });
  } else if (!existing.isActive) {
    await db.courierPreset.update({ where: { id: existing.id }, data: { isActive: true } });
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!user.isLogisticsAuthorized) {
      return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    }

    try {
      await ensureLocalCourier();
    } catch (e) {
      console.error("[couriers] Could not ensure Local courier preset:", e);
    }

    const couriers = await db.courierPreset.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });

    return NextResponse.json(couriers);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to load courier presets" },
      { status: 500 }
    );
  }
}
