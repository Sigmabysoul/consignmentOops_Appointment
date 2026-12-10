/**
 * LR (lorry receipt) number of a consignment: the courier's master docket for the whole shipment.
 * Stored as the order's Master AWB Number (`trackingId`). For a Delhivery One booking made through
 * the API the LRN is also kept in customData.delhivery and is used when trackingId is still empty.
 */
export function lrNumberOf(order: { trackingId?: string | null; customData?: unknown } | null | undefined): string | null {
  if (!order) return null;
  const tracking = String(order.trackingId || "").trim();
  if (tracking) return tracking;
  const delhivery = ((order.customData as Record<string, any>) || {}).delhivery;
  if (delhivery && typeof delhivery === "object" && delhivery.lrn && !delhivery.cancelled) {
    return String(delhivery.lrn).trim() || null;
  }
  return null;
}

/**
 * Master AWB of a consignment (Delhivery's MAWB, also the first box's barcode), shown in the
 * tracking views next to the LRN. Sources, in order: read off the uploaded Delhivery label by the
 * main app (customData.masterAwb), the Delhivery Enterprise (Shiprocket) waybill, the first AWB of a
 * Delhivery One API booking; else the order's Master AWB Number field (trackingId).
 */
export function masterAwbOf(order: { trackingId?: string | null; customData?: unknown } | null | undefined): string | null {
  if (!order) return null;
  const custom = ((order.customData as Record<string, any>) || {}) as Record<string, any>;
  const clean = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  const fromLabel = clean(custom.masterAwb);
  if (fromLabel) return fromLabel;
  const shiprocket = custom.shiprocket;
  if (shiprocket && typeof shiprocket === "object" && !shiprocket.cancelled) {
    const waybill = clean(shiprocket.waybill);
    if (waybill) return waybill;
  }
  const delhivery = custom.delhivery;
  if (delhivery && typeof delhivery === "object" && !delhivery.cancelled && Array.isArray(delhivery.awbs)) {
    const first = clean(delhivery.awbs[0]);
    if (first) return first;
  }
  return clean(order.trackingId) || null;
}

/** LRN / docket to show beside the master AWB, when it is a different number (else null). */
export function lrnBesideMasterAwb(order: { trackingId?: string | null; customData?: unknown } | null | undefined): string | null {
  const lr = lrNumberOf(order);
  const master = masterAwbOf(order);
  return lr && lr !== master ? lr : null;
}
