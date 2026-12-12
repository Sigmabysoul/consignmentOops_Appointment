import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { channelScopeWhere } from "@/lib/permissions";
import { locateOrder } from "@/lib/order-location";
import { getOrderCustomStatusMap } from "@/lib/server/appointment-statuses";

export const dynamic = "force-dynamic";

const MAX_RESULTS = 8;

/**
 * GET /api/orders/locate?search=…: the orders matching a search (RO / PO, master AWB, invoice,
 * appointment ID), each with the tab it is in, so the search bar can point at an RO that is in
 * another tab. Only the user's own platforms. Changes nothing.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
  const search = (req.nextUrl.searchParams.get("search") || "").trim();
  if (search.length < 3) return NextResponse.json({ matches: [] });

  const rows = await db.consignmentOrder.findMany({
    where: {
      AND: [
        channelScopeWhere(user) as any,
        { OR: [{ isDeleted: false }, { isDeleted: null }] },
        {
          OR: [
            { roPoNumber: { contains: search, mode: "insensitive" } },
            { trackingId: { contains: search, mode: "insensitive" } },
            { appointmentId: { contains: search, mode: "insensitive" } },
            { invoiceNo: { contains: search, mode: "insensitive" } },
          ],
        },
      ],
    },
    include: { documents: { select: { docType: true } } },
    orderBy: { updatedAt: "desc" },
    take: 40,
  });

  // One entry per order number (a multi-product RO is several rows): exact RO matches first
  const seen = new Set<string>();
  const picked = rows
    .sort((a, b) => Number(b.roPoNumber === search) - Number(a.roPoNumber === search))
    .filter((r) => {
      const k = `${r.channel}:${r.roPoNumber}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, MAX_RESULTS);
  const custom = await getOrderCustomStatusMap(picked.map((r) => r.id));
  return NextResponse.json({
    matches: picked.map((r) => ({
      id: r.id,
      roPoNumber: r.roPoNumber,
      channel: r.channel,
      status: r.status,
      location: locateOrder(r as any, custom.get(r.id) ?? null),
    })),
  });
}
