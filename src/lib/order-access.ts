import { NextResponse } from "next/server";
import { db } from "./db";
import { can } from "./permissions";
import type { SessionUser } from "./types";

/**
 * Null when the user holds logistics.desk on the order's platform; otherwise the response to send
 * (404 when the order does not exist, 403 when its platform is not granted).
 */
export async function orderAccessDenied(orderId: string, user: SessionUser): Promise<NextResponse | null> {
  const order = await db.consignmentOrder.findUnique({ where: { id: orderId }, select: { channel: true } });
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (!can(user, order.channel, "logistics.desk")) {
    return NextResponse.json(
      { error: "Forbidden: you do not have Logistics desk access for this platform" },
      { status: 403 }
    );
  }
  return null;
}
