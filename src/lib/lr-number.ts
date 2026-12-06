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
