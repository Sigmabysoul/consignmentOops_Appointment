import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canUsePickupSheet } from "@/lib/permissions";
import { buildPickupSheetProposals } from "@/lib/flipkart-pickup-sheet";
import { parsePickupSheetImages } from "@/lib/server/flipkart-pickup-sheet-ocr";
import { explainMissingCids, loadPickupSheetCandidates } from "@/lib/server/flipkart-pickup-sheet-orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_IMAGES = 10;
const MAX_BYTES = 15 * 1024 * 1024;

/**
 * POST /api/flipkart-pickup-sheet/read (multipart, `file` images): reads the Ekart pickup sheet
 * photo(s) and returns one proposal per row: the matched Flipkart order and what it holds now.
 * Changes nothing. The photo is read on this server (Tesseract + ImageMagick, see the Dockerfile).
 * Open to admins, the senior / junior logistics team and logistics desk users.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canUsePickupSheet(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
  if (files.length === 0) return NextResponse.json({ error: "Upload at least one pickup sheet photo" }, { status: 400 });
  if (files.length > MAX_IMAGES) return NextResponse.json({ error: `Upload at most ${MAX_IMAGES} photos at once` }, { status: 400 });
  for (const f of files) {
    if (f.size > MAX_BYTES) return NextResponse.json({ error: `${f.name} is too large (max 15 MB)` }, { status: 413 });
    if (f.type && !f.type.startsWith("image/")) return NextResponse.json({ error: `${f.name} is not an image` }, { status: 400 });
  }

  let rows;
  try {
    const buffers = await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer())));
    rows = parsePickupSheetImages(buffers);
  } catch (err) {
    console.error("[flipkart-pickup-sheet] OCR failed:", err);
    return NextResponse.json({ error: "Could not read the photo. Try a clearer (enhanced) one." }, { status: 500 });
  }

  const candidates = await loadPickupSheetCandidates(user);
  // CIDs are matched in full; for the ones with no open order here, say whether they exist at all
  const open = new Set(candidates.map((c) => c.roPoNumber.trim()));
  const missing = rows.map((r) => r.cid).filter((cid) => !open.has(cid.trim()));
  const elsewhere = await explainMissingCids(user, missing);
  return NextResponse.json({ proposals: buildPickupSheetProposals(rows, candidates, elsewhere) });
}
