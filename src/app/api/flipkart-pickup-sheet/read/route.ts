import { NextRequest, NextResponse } from "next/server";
import { getSessionToken, getSessionUser } from "@/lib/auth";
import { canUseLogisticsApp } from "@/lib/permissions";
import { consignmentAppUrl } from "@/lib/order-documents";
import { buildPickupSheetProposals, type PickupSheetRow } from "@/lib/flipkart-pickup-sheet";
import { loadPickupSheetCandidates } from "@/lib/server/flipkart-pickup-sheet-orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/flipkart-pickup-sheet/read (multipart, `file` images): reads the Ekart pickup sheet
 * photo(s) and returns one proposal per row: the matched Flipkart order and what it holds now.
 * Changes nothing. The photo is read by the main app's OCR (same server tools), with the user's
 * own session.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isLogisticsAuthorized || !canUseLogisticsApp(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const token = getSessionToken(req);
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const incoming = await req.formData();
  const form = new FormData();
  let count = 0;
  for (const f of incoming.getAll("file")) {
    if (typeof f === "object" && f !== null && "arrayBuffer" in f) {
      form.append("file", f);
      count++;
    }
  }
  if (count === 0) return NextResponse.json({ error: "Upload at least one pickup sheet photo" }, { status: 400 });

  let rows: PickupSheetRow[];
  try {
    const res = await fetch(`${consignmentAppUrl()}/api/tracking/flipkart-pickup-sheet`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(180_000),
      cache: "no-store",
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data) {
      return NextResponse.json(
        { error: data?.error || `The main app could not read the photo (HTTP ${res.status})` },
        { status: res.status >= 400 && res.status < 500 ? res.status : 502 }
      );
    }
    rows = Array.isArray(data.rows) ? data.rows : [];
  } catch (err) {
    console.error("[flipkart-pickup-sheet] main app OCR unreachable:", err);
    return NextResponse.json({ error: "The main consignment app could not be reached to read the photo. Try again." }, { status: 502 });
  }

  const candidates = await loadPickupSheetCandidates(user);
  return NextResponse.json({ proposals: buildPickupSheetProposals(rows, candidates) });
}
