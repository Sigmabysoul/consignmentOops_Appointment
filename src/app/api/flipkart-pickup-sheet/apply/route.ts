import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canUseLogisticsApp } from "@/lib/permissions";
import { applyPickupSheetItem, type ApplyItem, type ApplyResult } from "@/lib/server/flipkart-pickup-sheet-orders";

export const dynamic = "force-dynamic";

const MAX_ITEMS = 200;

/**
 * POST /api/flipkart-pickup-sheet/apply  { items: [{ orderId, lr, sheetBoxes?, expectedCourier?, expectedTrackingId? }] }
 * Saves the rows a person approved on the Flipkart pickup sheet page: courier → Ekart, master
 * AWB → LR and the Ekart child box labels, whatever the order held before. Each row is its own
 * transaction; the result says which were saved and why the others were not.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized || !canUseLogisticsApp(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => null);
  const items: ApplyItem[] = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0) return NextResponse.json({ error: "Nothing to save" }, { status: 400 });
  if (items.length > MAX_ITEMS) return NextResponse.json({ error: `At most ${MAX_ITEMS} rows at once` }, { status: 400 });
  const ids = items.map((i) => String(i?.orderId || ""));
  if (new Set(ids).size !== ids.length) return NextResponse.json({ error: "The same order is in the list twice" }, { status: 400 });

  const results: ApplyResult[] = [];
  for (const item of items) results.push(await applyPickupSheetItem(user as any, item));
  return NextResponse.json({ results });
}
