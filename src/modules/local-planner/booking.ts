import type { Load } from "./types";

export interface BookingLoad {
  orderId: string;
  /** null = the whole order; otherwise the boxes of a split order on this vehicle (= Σ boxGroups.count). */
  boxes: number | null;
  /** Set only for a split order: its boxes on this vehicle, grouped by exact box CBM. */
  boxGroups?: Array<{ cbmPerBox: number; count: number }>;
}

/**
 * One vehicle's engine loads as the booking API's loads: a whole order stays `{ orderId, boxes: null }`;
 * all box loads of one order become a single entry with counts grouped by the exact (never rounded)
 * box CBM, because the server matches sizes against the order's cartons. Order of first appearance kept. Pure.
 */
export function toBookingLoads(loads: Load[]): BookingLoad[] {
  const out: BookingLoad[] = [];
  const split = new Map<string, BookingLoad & { boxGroups: Array<{ cbmPerBox: number; count: number }> }>();
  for (const load of loads) {
    if (load.boxes === null) {
      out.push({ orderId: load.orderId, boxes: null });
      continue;
    }
    let entry = split.get(load.orderId);
    if (!entry) {
      entry = { orderId: load.orderId, boxes: 0, boxGroups: [] };
      split.set(load.orderId, entry);
      out.push(entry);
    }
    const perBox = load.cbm / load.boxes;
    const group = entry.boxGroups.find((g) => g.cbmPerBox === perBox);
    if (group) group.count += load.boxes;
    else entry.boxGroups.push({ cbmPerBox: perBox, count: load.boxes });
    entry.boxes = (entry.boxes ?? 0) + load.boxes;
  }
  return out;
}
