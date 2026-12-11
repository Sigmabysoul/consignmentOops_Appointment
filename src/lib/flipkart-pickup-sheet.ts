/**
 * Flipkart pickup sheet: the photo Ekart sends each day listing every consignment it will pick up
 * (… LR … fk_mp_<CID> … boxes …). The main app reads the photo (OCR, POST
 * /api/tracking/flipkart-pickup-sheet); this module matches each CID to an order and works out
 * every change saving it would make, for the "Flipkart pickup sheet" page to show for approval:
 *
 *   courier → Ekart · master AWB → LR · child box labels → LR + 0001, 0002, … (one per box)
 *
 * The sheet wins over whatever was there before (another courier, another LR, old labels), but
 * only for the rows a person approves. Pure (no I/O): shared by the page and its API routes.
 */

/** A sheet row as the main app's OCR returns it (after voting across several passes). */
export interface PickupSheetRow {
  cid: string;
  lr: string;
  boxes: number | null;
  readings: number;
  lrAgreement: number;
  uncertainLrDigits: number[];
  uncertainCidDigits: number[];
}

export type PickupSheetMatchKind = "exact" | "fuzzy" | "none" | "ambiguous";

/** What the page may know about the matched order. Box labels are never sent: only their count. */
export interface PickupSheetOrderSnapshot {
  id: string;
  roPoNumber: string;
  channel: string;
  status: string | null;
  courierPartner: string | null;
  trackingId: string | null;
  /** Boxes on the order; null when not set yet. */
  boxCount: number | null;
  /** How many child box labels the order has now. */
  labelCount: number;
}

export type PickupSheetField = "courierPartner" | "trackingId" | "childLabels";

export interface PickupSheetChange {
  field: PickupSheetField;
  label: string;
  from: string;
  to: string;
}

export interface PickupSheetProposal {
  key: string;
  cid: string;
  /** LR read off the sheet (the page lets the user correct it before approving). */
  lr: string;
  sheetBoxes: number | null;
  uncertainLrDigits: number[];
  uncertainCidDigits: number[];
  match: PickupSheetMatchKind;
  order: PickupSheetOrderSnapshot | null;
  /** Set when the row can't be saved at all. */
  blocked: string | null;
}

export const EKART_COURIER = "Ekart";

/** CID from any spelling: "fk_mp_205280772", "FK-MP 205280772", "205280772" → "205280772". */
export function cidFromText(value?: string | null): string {
  const s = String(value || "").trim();
  const prefixed = s.match(/fk[\s_-]*mp[\s_-]*(\d+)/i);
  return prefixed ? prefixed[1] : s.replace(/\D/g, "");
}

export function isValidLr(lr: string): boolean {
  return /^\d{8,14}$/.test(String(lr || "").trim());
}

export function isEkartCourier(name?: string | null): boolean {
  return /^\s*e-?kart(\s+logistics)?\s*$/i.test(String(name || ""));
}

/** Ekart child labels: docket + 4-digit box number (same rule as the main app's master-child-labels). */
export function ekartChildLabels(lr: string, boxCount: number): string[] {
  const m = String(lr || "").trim();
  const n = Math.max(1, Math.floor(Number(boxCount) || 1));
  return Array.from({ length: n }, (_, i) => `${m}${String(i + 1).padStart(4, "0")}`);
}

function hamming(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/**
 * The order for a CID read off the sheet. Exact first (digits of the RO/PO number); otherwise the
 * one order whose CID is within 2 digits (OCR noise), flagged "fuzzy" for review.
 */
export function matchPickupSheetCid<O extends { roPoNumber?: string | null }>(
  cid: string,
  orders: O[]
): { kind: PickupSheetMatchKind; order: O | null } {
  const want = cidFromText(cid);
  if (!want) return { kind: "none", order: null };
  const exact = orders.filter((o) => cidFromText(o.roPoNumber) === want);
  if (exact.length === 1) return { kind: "exact", order: exact[0] };
  if (exact.length > 1) return { kind: "ambiguous", order: null };
  let best: O[] = [];
  let bestD = 3;
  for (const o of orders) {
    const d = hamming(cidFromText(o.roPoNumber), want);
    if (d < bestD) {
      bestD = d;
      best = [o];
    } else if (d === bestD) best.push(o);
  }
  if (best.length === 1) return { kind: "fuzzy", order: best[0] };
  return { kind: best.length > 1 ? "ambiguous" : "none", order: null };
}

/** Boxes the child labels are made for: the order's count, else the sheet's, else 1. */
export function labelBoxCount(order: Pick<PickupSheetOrderSnapshot, "boxCount">, sheetBoxes: number | null): number {
  if (order.boxCount && order.boxCount > 0) return order.boxCount;
  if (sheetBoxes && sheetBoxes > 0) return sheetBoxes;
  return 1;
}

/** Every change approving `lr` for this order makes (empty when it is already up to date). */
export function pickupSheetChanges(order: PickupSheetOrderSnapshot, lr: string, sheetBoxes: number | null): PickupSheetChange[] {
  const next = String(lr || "").trim();
  const changes: PickupSheetChange[] = [];
  if (!isEkartCourier(order.courierPartner)) {
    changes.push({ field: "courierPartner", label: "Courier", from: order.courierPartner || "(none)", to: EKART_COURIER });
  }
  const trackingChanged = (order.trackingId || "").trim() !== next;
  if (trackingChanged) {
    changes.push({ field: "trackingId", label: "Master AWB / LR", from: order.trackingId || "(none)", to: next });
  }
  const n = labelBoxCount(order, sheetBoxes);
  if (trackingChanged || order.labelCount !== n) {
    const labels = ekartChildLabels(next, n);
    changes.push({
      field: "childLabels",
      label: "Child box labels",
      from: order.labelCount > 0 ? `${order.labelCount} label${order.labelCount === 1 ? "" : "s"}` : "(none)",
      to: n === 1 ? labels[0] : `${n} labels: ${labels[0]} … ${labels[n - 1]}`,
    });
  }
  return changes;
}

/** Things the approver should look at before approving this row. */
export function pickupSheetWarnings(p: PickupSheetProposal, lr: string): string[] {
  const out: string[] = [];
  if (!p.order) return out;
  if (p.match === "fuzzy") out.push(`CID only nearly matches RO ${p.order.roPoNumber}: check it is the same order`);
  if (lr === p.lr && p.uncertainLrDigits.length > 0) out.push("Some LR digits were hard to read: compare with the photo");
  if (p.uncertainCidDigits.length > 0) out.push("Some CID digits were hard to read");
  if (p.sheetBoxes && p.order.boxCount && p.sheetBoxes !== p.order.boxCount) {
    out.push(`Sheet says ${p.sheetBoxes} box${p.sheetBoxes === 1 ? "" : "es"}, order has ${p.order.boxCount}`);
  }
  if (!p.order.boxCount) out.push(`Order has no box count yet: ${labelBoxCount(p.order, p.sheetBoxes)} label(s) will be made`);
  const prev = (p.order.trackingId || "").trim();
  if (prev && prev !== lr.trim()) out.push(`Replaces the saved master AWB ${prev}`);
  if (p.order.courierPartner && !isEkartCourier(p.order.courierPartner)) out.push(`Replaces the courier ${p.order.courierPartner}`);
  return out;
}

/**
 * One proposal per sheet row. A row is blocked when no single order matches, or when a second row
 * matches an order already claimed by an earlier row (the first reading keeps it).
 */
export function buildPickupSheetProposals(rows: PickupSheetRow[], orders: PickupSheetOrderSnapshot[]): PickupSheetProposal[] {
  const claimed = new Map<string, string>();
  return rows.map((row, i) => {
    const { kind, order } = matchPickupSheetCid(row.cid, orders);
    let blocked: string | null = null;
    if (kind === "none") blocked = "No open Flipkart order with this CID";
    else if (kind === "ambiguous") blocked = "More than one order matches this CID";
    else if (!isValidLr(row.lr)) blocked = "LR could not be read (8–14 digits)";
    if (order && !blocked) {
      const prior = claimed.get(order.id);
      if (prior) blocked = `Same order as CID ${prior} above`;
      else claimed.set(order.id, row.cid);
    }
    return {
      key: `${row.cid}-${i}`,
      cid: row.cid,
      lr: row.lr,
      sheetBoxes: row.boxes,
      uncertainLrDigits: row.uncertainLrDigits || [],
      uncertainCidDigits: row.uncertainCidDigits || [],
      match: kind,
      order: kind === "ambiguous" ? null : order,
      blocked,
    };
  });
}
