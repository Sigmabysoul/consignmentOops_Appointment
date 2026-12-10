/**
 * Reads an e-way bill PDF's text (pdftotext -layout) for the 12-digit e-way bill number and its
 * validity, so the operator does not have to type it into a booking form (Delhivery Enterprise needs it
 * above ₹50,000). The NIC portal prints the number in groups of four ("8917 4524 5447").
 */

export interface EwayBillRead {
  number: string | null;
  /** "Valid Until" as printed (dd/mm/yyyy, with a time if shown). */
  validUntil: string | null;
}

/** 12 digits, plain or grouped 4-4-4 with spaces or dashes, not part of a longer number. */
const EWB_DIGITS = String.raw`(?<!\d)(\d{4}[ -]?\d{4}[ -]?\d{4})(?![\d])`;

const digitsOnly = (s: string) => s.replace(/\D/g, "");

/** True when the text reads as an e-way bill (or at least quotes one), so a wrong file is caught. */
export function mentionsEwayBill(text: string): boolean {
  return /\be-?\s?way\s*bill\b|\bEWB\b/i.test(text);
}

export function readEwayBillText(text: string): EwayBillRead {
  // A labelled number: "E-Way Bill No: 8917 4524 5447", "EWB No. 891745245447", "E-way Bill number:\n…"
  const labelled = new RegExp(
    String.raw`(?:e-?\s?way\s*bill|EWB)\s*(?:No\.?|Number|#)?\s*[:.]?[\s\S]{0,120}?` + EWB_DIGITS,
    "i"
  ).exec(text);
  let number = labelled ? digitsOnly(labelled[1]) : null;

  // Fallback for a document headed "e-Way Bill" whose label sits apart from the number: use the
  // 12-digit number only when there is exactly one, never a guess between several.
  if (!number && mentionsEwayBill(text)) {
    const all = new Set(Array.from(text.matchAll(new RegExp(EWB_DIGITS, "g")), (m) => digitsOnly(m[1])));
    if (all.size === 1) number = [...all][0];
  }

  const valid = /Valid\s*(?:Until|Upto|Up\s*to|Till)\s*[:.]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?)/i.exec(text);
  return { number, validUntil: valid ? valid[1].trim() : null };
}

/** A typed or read e-way bill number is valid when it is exactly 12 digits. */
export function isEwayBillNumber(value: unknown): value is string {
  return typeof value === "string" && /^\d{12}$/.test(value);
}

/**
 * The e-way bill number on file for an order: read from an uploaded e-way bill
 * (customData.ewayBill), else the one printed on the tax invoice (customData.invoice).
 */
export function ewayBillNumberOnFile(customData: unknown): string | null {
  const custom = (customData && typeof customData === "object" ? customData : {}) as Record<string, any>;
  const fromBill = custom.ewayBill?.number;
  if (isEwayBillNumber(fromBill)) return fromBill;
  const fromInvoice = custom.invoice?.ewayBillNumber;
  return isEwayBillNumber(fromInvoice) ? fromInvoice : null;
}
