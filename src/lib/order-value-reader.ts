/**
 * Order value before a tax invoice exists, read from the RO / PO (or another order document) so the
 * logistics team can compare courier rates early. Only an estimate: the tax invoice replaces it, and
 * carrier bookings still need the invoice. Pure (client-safe).
 */

export interface DocumentTotal {
  value: number;
  /** The printed line it came from, e.g. "Net amount", "Grand Total". */
  label: string;
}

/** "3,54,490.88" / "516181.00" / "₹ 10166" → number (null when not a positive amount). */
export function parseAmount(raw: string): number | null {
  const clean = String(raw || "").replace(/[₹,\s]/g, "").replace(/^(?:Rs\.?|INR)/i, "");
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
}

const AMOUNT = String.raw`(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)`;

/**
 * Totals in order of trust: the amount payable after tax and discounts first, then the plain total.
 * Each must be followed (on the same line) by the amount.
 */
const TOTAL_LINES: { label: string; re: RegExp }[] = [
  { label: "Grand Total", re: new RegExp(String.raw`\bGrand\s+Total(?:\s*\((?:INR|Rs\.?)\))?\s*[:\-]?\s*${AMOUNT}`, "i") },
  { label: "Net amount", re: new RegExp(String.raw`\bNet\s+(?:amount|amt\.?|payable|value)(?:\s+in\s+(?:R\.?O\.?|P\.?O\.?|S\.?T\.?O\.?))?(?:\s*\((?:INR|Rs\.?)\))?\s*[:\-]?\s*${AMOUNT}`, "i") },
  { label: "Total PO value", re: new RegExp(String.raw`\b(?:Total\s+)?(?:PO|RO|Order)\s+Value(?:\s*\((?:INR|Rs\.?)\))?\s*[:\-]?\s*${AMOUNT}`, "i") },
  { label: "Total Amount", re: new RegExp(String.raw`\bTotal\s+Amount(?:\s+in\s+(?:R\.?O\.?|P\.?O\.?|S\.?T\.?O\.?))?(?:\s*\((?:INR|Rs\.?)\))?\s*[:\-]?\s*${AMOUNT}`, "i") },
  // A bare "Total" column cell: at the start of a line or after a wide gap, the amount ending the line
  { label: "Total", re: new RegExp(String.raw`(?:^|\s{2,})(?:Total|Total\s+Value)(?:\s*\((?:INR|Rs\.?)\))?\s*[:\-]?\s*${AMOUNT}\s*$`, "im") },
];

/** The order value printed on a document's text (pdftotext -layout), or null. */
export function readDocumentTotal(text: string): DocumentTotal | null {
  const t = String(text || "");
  for (const { label, re } of TOTAL_LINES) {
    // Several matches (e.g. per-page subtotals): the largest is the document total
    const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    let best: number | null = null;
    for (const m of t.matchAll(global)) {
      const v = parseAmount(m[1]);
      if (v !== null && (best === null || v > best)) best = v;
    }
    if (best !== null) return { value: best, label };
  }
  return null;
}

/** Σ quantity × unit price of parsed RO lines (landing rate, else MRP is NOT used: it overstates). */
export function totalFromParsedItems(items: unknown): number | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  let sum = 0;
  for (const it of items as any[]) {
    const qty = Number(it?.totalQty ?? it?.qty ?? it?.quantity);
    const rate = Number(it?.unitCost ?? it?.landingRate);
    if (!(qty > 0) || !(rate > 0)) return null; // one unpriced line makes the total wrong
    sum += qty * rate;
  }
  return sum > 0 ? Number(sum.toFixed(2)) : null;
}

/** Stored on the order: customData.orderValueEstimate. */
export interface OrderValueEstimate {
  value: number;
  /** Human name of the document kind: "RO / PO", "Delivery challan". */
  sourceLabel: string;
  /** Printed line or "line items". */
  basis: string;
  documentId: string;
  fileName: string;
  readAt: string;
}

export function orderValueEstimateOf(order: { customData?: unknown } | null | undefined): OrderValueEstimate | null {
  const e = ((order?.customData as Record<string, any>) || {}).orderValueEstimate;
  return e && typeof e.value === "number" && e.value > 0 ? (e as OrderValueEstimate) : null;
}

/** "From RO / PO 4828…pdf (Net amount)". */
export function describeOrderValueEstimate(e: OrderValueEstimate): string {
  return `From ${e.sourceLabel}${e.fileName ? ` ${e.fileName}` : ""}${e.basis ? ` (${e.basis})` : ""}`;
}
