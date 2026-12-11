/**
 * Flipkart pickup sheet: the photo Ekart sends each day listing every consignment it will pick up.
 * Each row reads  … 700100   7005676085   fk_mp_205280772   1 …  (LR · fk_mp_ + CID · boxes).
 * The photo is read by OCR on this server (lib/server/flipkart-pickup-sheet-ocr.ts); this module
 * turns the text into rows (voting digits across several OCR passes, since a 9 is often read as a
 * 3), matches each CID to an order and works out every change saving it would make, for the
 * "Flipkart pickup sheet" page to show for approval:
 *
 *   courier → Ekart · master AWB → LR · child box labels → LR + 0001, 0002, … (one per box)
 *
 * The sheet wins over whatever was there before (another courier, another LR, old labels), but
 * only for the rows a person approves. Pure (no I/O): shared by the page and its API routes.
 */

/** One LR ↔ CID reading from one OCR pass. */
export interface PickupSheetReading {
  lr: string;
  cid: string;
  boxes: number | null;
}

/** A sheet row after voting across all OCR passes. */
export interface PickupSheetRow {
  cid: string;
  lr: string;
  boxes: number | null;
  readings: number;
  lrAgreement: number;
  uncertainLrDigits: number[];
  uncertainCidDigits: number[];
}

/**
 * CID (Flipkart) = RO (Blinkit) = PO: the order's roPoNumber. It is matched in full and exactly,
 * never altered or guessed: a wrong match would put another order's LR and labels on this one.
 */
export type PickupSheetMatchKind = "exact" | "none" | "ambiguous";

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

// LR: 8–14 digits · separator holding the OCR'd "fk_mp_" (fk_mp, fkmp, fimp, fe_mp, fk mp, …) ·
// CID: 7–12 digits · optional box count (1–3 digits).
const ROW_RE = /(?<!\d)(\d{8,14})[^\d\n]{1,16}?(\d{7,12})(?!\d)(?:[^\d\n]{1,6}(\d{1,3})(?!\d))?/g;

/** The separator between LR and CID must look like the fk_mp_ prefix (at least two letters). */
function looksLikeFkMpPrefix(sep: string): boolean {
  const letters = sep.replace(/[^a-z]/gi, "");
  return letters.length >= 2 && letters.length <= 6 && /[fkmp]/i.test(letters);
}

/** Every LR / CID pair in one OCR pass's text. */
export function parsePickupSheetText(text: string): PickupSheetReading[] {
  const out: PickupSheetReading[] = [];
  for (const line of String(text || "").split("\n")) {
    ROW_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = ROW_RE.exec(line)) !== null) {
      const sep = line.slice(m.index + m[1].length, line.indexOf(m[2], m.index + m[1].length));
      if (!looksLikeFkMpPrefix(sep)) continue;
      const boxes = m[3] ? Number(m[3]) : null;
      out.push({ lr: m[1], cid: m[2], boxes: boxes && boxes > 0 ? boxes : null });
    }
  }
  return out;
}

/** Most common string of one length; per-position majority, plus the positions that disagreed. */
function voteDigits(values: string[]): { value: string; uncertain: number[] } {
  const byLen = new Map<number, string[]>();
  for (const v of values) byLen.set(v.length, [...(byLen.get(v.length) || []), v]);
  const same = [...byLen.values()].sort((a, b) => b.length - a.length)[0] || [];
  const len = same[0]?.length || 0;
  let value = "";
  const uncertain: number[] = [];
  for (let i = 0; i < len; i++) {
    const counts = new Map<string, number>();
    for (const v of same) counts.set(v[i], (counts.get(v[i]) || 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    value += ranked[0][0];
    if (ranked.length > 1) uncertain.push(i);
  }
  // A different length from some passes means the whole value is in doubt
  if (byLen.size > 1 && uncertain.length === 0 && len) uncertain.push(...Array.from({ length: len }, (_, i) => i));
  return { value, uncertain };
}

/**
 * Merges the readings of several OCR passes (and several photos) into one row per CID.
 * Readings whose CIDs differ by at most 2 digits (OCR noise) are treated as the same row.
 */
export function mergePickupSheetReadings(readings: PickupSheetReading[]): PickupSheetRow[] {
  // Neighbouring sheet rows have near-identical CIDs and LRs, so a reading joins a row only when
  // CID + LR together differ from the row's most common reading by at most 2 digits (no chaining).
  // Exact repeats are grouped first so the most common spelling leads each row.
  const freq = new Map<string, number>();
  for (const r of readings) freq.set(`${r.cid}|${r.lr}`, (freq.get(`${r.cid}|${r.lr}`) || 0) + 1);
  const ordered = [...readings].sort((a, b) => (freq.get(`${b.cid}|${b.lr}`) || 0) - (freq.get(`${a.cid}|${a.lr}`) || 0));
  const clusters: PickupSheetReading[][] = [];
  for (const r of ordered) {
    let home: PickupSheetReading[] | undefined;
    let bestD = 3;
    for (const c of clusters) {
      const d = hamming(c[0].cid, r.cid) + hamming(c[0].lr, r.lr);
      if (d < bestD) {
        bestD = d;
        home = c;
      }
    }
    if (home) home.push(r);
    else clusters.push([r]);
  }
  const merged = clusters.map((c): PickupSheetRow => {
    const cid = voteDigits(c.map((r) => r.cid));
    const lr = voteDigits(c.map((r) => r.lr));
    const boxCounts = new Map<number, number>();
    for (const r of c) if (r.boxes) boxCounts.set(r.boxes, (boxCounts.get(r.boxes) || 0) + 1);
    const boxes = [...boxCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      cid: cid.value,
      lr: lr.value,
      boxes,
      readings: c.length,
      lrAgreement: c.filter((r) => r.lr === lr.value).length,
      uncertainLrDigits: lr.uncertain,
      uncertainCidDigits: cid.uncertain,
    };
  });
  // A clipped CID (a digit dropped) forms its own row with the same LR: the better-read row wins.
  const rows = merged.filter(
    (r) => !merged.some((o) => o !== r && o.lr === r.lr && (o.readings > r.readings || (o.readings === r.readings && o.cid.length > r.cid.length)))
  );
  return rows.sort((a, b) => a.cid.localeCompare(b.cid));
}

/**
 * The order whose CID / RO / PO number is exactly the CID read off the sheet (full value, no
 * near matches, nothing stripped from the order's number).
 */
export function matchPickupSheetCid<O extends { roPoNumber?: string | null }>(
  cid: string,
  orders: O[]
): { kind: PickupSheetMatchKind; order: O | null } {
  const want = String(cid || "").trim();
  if (!/^\d+$/.test(want)) return { kind: "none", order: null };
  const exact = orders.filter((o) => String(o.roPoNumber || "").trim() === want);
  if (exact.length === 1) return { kind: "exact", order: exact[0] };
  if (exact.length > 1) return { kind: "ambiguous", order: null };
  return { kind: "none", order: null };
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
  if (lr === p.lr && p.uncertainLrDigits.length > 0) out.push("Some LR digits were hard to read: compare with the photo");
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
 * One proposal per sheet row. A row is blocked when:
 * - the CID was not read clearly (OCR passes disagreed on a digit): it is never guessed;
 * - no order has exactly this CID: "This order doesn't exist in the app", or, when it exists but
 *   is not an open Flipkart order the user may update, why (`elsewhere`: CID → reason);
 * - a second row matches an order already claimed by an earlier row.
 */
export function buildPickupSheetProposals(
  rows: PickupSheetRow[],
  orders: PickupSheetOrderSnapshot[],
  elsewhere: Map<string, string> = new Map()
): PickupSheetProposal[] {
  const claimed = new Map<string, string>();
  return rows.map((row, i) => {
    const cidUnclear = (row.uncertainCidDigits || []).length > 0;
    const { kind, order } = cidUnclear ? { kind: "none" as const, order: null } : matchPickupSheetCid(row.cid, orders);
    let blocked: string | null = null;
    if (cidUnclear) blocked = "CID not clear in the photo: enhance the photo and read it again (a CID is never guessed)";
    else if (kind === "none") blocked = elsewhere.get(row.cid.trim()) || "This order doesn't exist in the app";
    else if (kind === "ambiguous") blocked = "More than one order has this CID";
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
