/**
 * Server side of the Flipkart pickup sheet page: the open Flipkart orders a user may update from
 * the sheet, and applying one approved row. Shares the database with the main app.
 */
import { db } from "@/lib/db";
import { channelScopeWhere, hasPickupSheetAuthority, isJuniorLogistics, type PermissionHolder } from "@/lib/permissions";
import { isFlipkartFbfOrFksb } from "@/lib/courier-defaults";
import { APPOINTMENT_APP_VISIBILITY, isClosedOrder, isVisibleInAppointmentApp } from "@/lib/order-filters";
import { canSeeOrder } from "@/lib/permissions";
import { detachOrderFromActiveTrips } from "@/lib/local-trips";
import { ensureLocalPlannerTables } from "@/lib/local-planner-storage";
import { ensurePickupPlanTables } from "@/lib/pickup-plan";
import { recordJuniorChanges, type ChangeInput } from "@/lib/change-approvals";
import {
  EKART_COURIER,
  ekartChildLabels,
  isEkartCourier,
  guessStillHolds,
  isValidLr,
  labelBoxCount,
  type PickupSheetOrderSnapshot,
} from "@/lib/flipkart-pickup-sheet";

const ORDER_SELECT = {
  id: true,
  channel: true,
  roPoNumber: true,
  status: true,
  courierStatus: true,
  courierPartner: true,
  trackingId: true,
  boxCount: true,
  customData: true,
  isDeleted: true,
  isArchived: true,
  grnStatus: true,
  createdAt: true,
} as const;

const TOTALS_SELECT = {
  id: true,
  channel: true,
  roPoNumber: true,
  boxCount: true,
  totalQty: true,
  isDeleted: true,
  isArchived: true,
  items: { select: { id: true, boxCount: true, totalQty: true } },
} as const;

type TotalsRow = {
  id: string;
  boxCount: number | null;
  totalQty: number | null;
  items: Array<{ id: string; boxCount: number | null; totalQty: number | null }>;
};

/**
 * Boxes and units of one RO across all its live rows, as the main app's sheet totals them: the
 * products' boxes / quantities when the RO has products, else the rows' own. Null when zero.
 */
export function roTotals(rows: TotalsRow[]): { totalBoxes: number | null; totalUnits: number | null } {
  const items = new Map<string, { boxCount: number | null; totalQty: number | null }>();
  for (const r of rows) for (const it of r.items || []) items.set(it.id, it);
  const src = items.size ? Array.from(items.values()) : rows;
  const boxes = src.reduce((a, x) => a + (Number(x.boxCount) || 0), 0);
  const units = src.reduce((a, x) => a + (Number(x.totalQty) || 0), 0);
  return { totalBoxes: boxes > 0 ? boxes : null, totalUnits: units > 0 ? units : null };
}

function roKey(o: { channel: string; roPoNumber: string }) {
  return `${o.channel}:${o.roPoNumber}`;
}

function labelCountOf(customData: unknown): number {
  const b = (customData as any)?.shippingLabelBarcodes;
  return Array.isArray(b) ? b.length : 0;
}

function snapshotOf(o: any): PickupSheetOrderSnapshot {
  return {
    id: o.id,
    roPoNumber: o.roPoNumber,
    channel: o.channel,
    status: o.status ?? null,
    courierPartner: o.courierPartner ?? null,
    trackingId: o.trackingId ?? null,
    boxCount: o.boxCount ?? null,
    labelCount: labelCountOf(o.customData),
  };
}

/**
 * Open (not delivered / GRN / cancelled) Flipkart FBF / FKSB orders the user may update (admins
 * and the senior / junior logistics team: all of them; others: their own platforms), one per
 * RO: a multi-product RO stored as several rows is represented by its first row, which carries the
 * master AWB and box labels (as in the main app).
 */
export async function loadPickupSheetCandidates(user: PermissionHolder): Promise<PickupSheetOrderSnapshot[]> {
  const rows = await db.consignmentOrder.findMany({
    where: { AND: [...APPOINTMENT_APP_VISIBILITY, ...(hasPickupSheetAuthority(user) ? [] : [channelScopeWhere(user)])] },
    select: ORDER_SELECT,
    orderBy: { createdAt: "asc" },
  });
  const seen = new Set<string>();
  const out: PickupSheetOrderSnapshot[] = [];
  for (const o of rows) {
    if (!isFlipkartFbfOrFksb(o.channel) || isClosedOrder(o as any)) continue;
    const key = roKey(o);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(snapshotOf(o));
  }
  // Boxes / units of each whole RO: what a guessed CID is confirmed against
  if (out.length) {
    const totalsRows = await db.consignmentOrder.findMany({
      where: {
        roPoNumber: { in: Array.from(new Set(out.map((o) => o.roPoNumber))) },
        NOT: [{ isDeleted: true }, { isArchived: true }],
      },
      select: TOTALS_SELECT,
    });
    const byRo = new Map<string, TotalsRow[]>();
    for (const r of totalsRows) byRo.set(roKey(r), [...(byRo.get(roKey(r)) || []), r]);
    for (const o of out) Object.assign(o, roTotals(byRo.get(roKey(o)) || []));
  }
  return out;
}

/**
 * For CIDs with no open Flipkart order the user may update: why, when an order with exactly that
 * CID / RO / PO number does exist (closed, cancelled, another platform, not the user's platform).
 * CIDs missing from this map don't exist in the app at all.
 */
export async function explainMissingCids(user: PermissionHolder, cids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const want = Array.from(new Set(cids.map((c) => String(c || "").trim()).filter((c) => /^\d+$/.test(c))));
  if (!want.length) return out;
  const rows = await db.consignmentOrder.findMany({
    where: { roPoNumber: { in: want }, NOT: { isDeleted: true } },
    select: ORDER_SELECT,
    orderBy: { createdAt: "desc" },
  });
  const authority = hasPickupSheetAuthority(user);
  for (const o of rows) {
    if (out.has(o.roPoNumber)) continue;
    let reason: string;
    if (!isFlipkartFbfOrFksb(o.channel)) reason = `Exists in the app as a ${o.channel} order, not Flipkart`;
    else if (!isVisibleInAppointmentApp(o)) reason = `Exists in the app but is ${o.isArchived ? "archived" : o.status || "not active"}`;
    else if (isClosedOrder(o as any)) reason = "Exists in the app but is already delivered / closed";
    else if (!authority && !canSeeOrder(user, o.channel)) reason = "Exists in the app on a platform you don't have";
    else continue;
    out.set(o.roPoNumber, reason);
  }
  return out;
}

export interface ApplyItem {
  orderId: string;
  /** The CID read off the sheet: must be exactly the order's CID / RO / PO number. */
  cid: string;
  lr: string;
  sheetBoxes?: number | null;
  sheetUnits?: number | null;
  /**
   * Set when the app guessed the order: the CID as read off the photo. The guess is checked again
   * here (near CID, the RO's boxes AND units equal the sheet's) before anything is saved.
   */
  guessedFromCid?: string | null;
  /** What the approver saw: the row is refused if the order changed since. */
  expectedCourier?: string | null;
  expectedTrackingId?: string | null;
}

export type ApplyResult =
  | { orderId: string; ok: true; order: PickupSheetOrderSnapshot; needsApproval: boolean; note?: string }
  | { orderId: string; ok: false; error: string; code?: string };

type Actor = PermissionHolder & { id: string; name?: string | null; username: string; department?: string | null };

/**
 * Applies one approved row in a single transaction under a row lock: courier → Ekart on every live
 * row of the RO, master AWB → LR and child labels (LR + 0001…) on the order, audit log per field.
 * A junior logistics manager's change is also recorded for the senior's Approvals page.
 */
export async function applyPickupSheetItem(user: Actor, item: ApplyItem): Promise<ApplyResult> {
  const lr = String(item.lr || "").trim();
  const orderId = String(item.orderId || "");
  if (!isValidLr(lr)) return { orderId, ok: false, error: "LR must be 8–14 digits", code: "BAD_LR" };

  // Planner tables are created outside the transaction (an order may leave a local trip below)
  await ensureLocalPlannerTables();
  await ensurePickupPlanTables();
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ConsignmentOrder" WHERE id = ${orderId} FOR UPDATE`;
      const existing = await tx.consignmentOrder.findUnique({ where: { id: orderId }, select: ORDER_SELECT });
      if (!existing || !isVisibleInAppointmentApp(existing) || !(hasPickupSheetAuthority(user) || canSeeOrder(user, existing.channel))) {
        return { orderId, ok: false as const, error: "Order not found", code: "NOT_FOUND" };
      }
      // CID / RO / PO is matched in full and never altered: refuse anything but an exact match
      if (String(existing.roPoNumber || "").trim() !== String(item.cid || "").trim()) {
        return { orderId, ok: false as const, error: `CID ${item.cid} is not this order's number (${existing.roPoNumber})`, code: "CID_MISMATCH" };
      }
      if (item.guessedFromCid) {
        const roRows = await tx.consignmentOrder.findMany({
          where: { channel: existing.channel, roPoNumber: existing.roPoNumber, NOT: [{ isDeleted: true }, { isArchived: true }] },
          select: TOTALS_SELECT,
        });
        const totals = roTotals(roRows);
        if (!guessStillHolds(item.guessedFromCid, item.sheetBoxes, item.sheetUnits, { roPoNumber: existing.roPoNumber, ...totals })) {
          return {
            orderId,
            ok: false as const,
            error: `Guess no longer holds: the order's boxes / units (${totals.totalBoxes ?? "?"} / ${totals.totalUnits ?? "?"}) aren't the sheet's (${item.sheetBoxes ?? "?"} / ${item.sheetUnits ?? "?"})`,
            code: "GUESS_MISMATCH",
          };
        }
      }
      if (!isFlipkartFbfOrFksb(existing.channel)) {
        return { orderId, ok: false as const, error: "Not a Flipkart FBF / FKSB order", code: "NOT_FLIPKART" };
      }
      if (isClosedOrder(existing as any)) {
        return { orderId, ok: false as const, error: "Order is delivered or closed", code: "CLOSED" };
      }
      const sameText = (a?: string | null, b?: string | null) => (a || "").trim() === (b || "").trim();
      if (
        (item.expectedCourier !== undefined && !sameText(item.expectedCourier, existing.courierPartner)) ||
        (item.expectedTrackingId !== undefined && !sameText(item.expectedTrackingId, existing.trackingId))
      ) {
        return {
          orderId,
          ok: false as const,
          error: "The order changed after you reviewed it: read the sheet again",
          code: "STALE",
        };
      }

      const courierChanges = !isEkartCourier(existing.courierPartner);
      // An order on a local trip leaves it: Ekart picks it up now (its planned date stays)
      const leftTrips = courierChanges
        ? await detachOrderFromActiveTrips(tx, orderId, `Flipkart pickup sheet: courier changed to ${EKART_COURIER}`, {
            changedBy: user.name || user.username,
          })
        : [];

      const boxes = labelBoxCount({ boxCount: existing.boxCount ?? null }, item.sheetBoxes ?? null);
      const labels = ekartChildLabels(lr, boxes);
      const custom: Record<string, any> = { ...(((existing.customData as any) || {}) as Record<string, any>) };
      const beforeLabels = labelCountOf(custom);
      custom.shippingLabelBarcodes = labels;
      custom.ekartDocket = lr;
      // Labels of another scheme no longer apply once the order is on Ekart
      delete custom.pickrrMaster;
      delete custom.omFirstLabel;
      delete custom.omLastLabel;

      const now = new Date();
      const data: Record<string, any> = { trackingId: lr, customData: custom, updatedAt: now };
      if (courierChanges) data.courierPartner = EKART_COURIER;
      const updated = await tx.consignmentOrder.update({ where: { id: orderId }, data, select: ORDER_SELECT });
      if (courierChanges) {
        // Every live row of the RO shows the same courier (the main app merges them)
        await tx.consignmentOrder.updateMany({
          where: {
            id: { not: orderId },
            channel: existing.channel,
            roPoNumber: existing.roPoNumber,
            NOT: [{ isDeleted: true }, { isArchived: true }],
          },
          data: { courierPartner: EKART_COURIER, updatedAt: now },
        });
      }

      const audit: Array<{ field: string; oldVal: string; newVal: string }> = [];
      if (courierChanges) audit.push({ field: "courierPartner", oldVal: existing.courierPartner || "(none)", newVal: EKART_COURIER });
      if (!sameText(existing.trackingId, lr)) audit.push({ field: "trackingId", oldVal: existing.trackingId || "(none)", newVal: lr });
      // Label values stay out of the log (they are the AWBs BoxTrace checks): count only
      audit.push({ field: "shippingLabelBarcodes", oldVal: `${beforeLabels} label(s)`, newVal: `${labels.length} Ekart label(s) from LR` });
      for (const a of audit) {
        await tx.auditLog.create({
          data: {
            orderId,
            userId: user.id,
            userName: user.name || user.username,
            userRole: null,
            action: "UPDATE",
            fieldChanged: a.field,
            oldValue: a.oldVal,
            newValue: a.newVal,
            metadata: {
              app: "Appointment Management",
              source: "Flipkart pickup sheet",
              channel: existing.channel,
              roPoNumber: existing.roPoNumber,
              ...(item.guessedFromCid
                ? { guessedFromCid: item.guessedFromCid, confirmedBy: `boxes ${item.sheetBoxes} · units ${item.sheetUnits}` }
                : {}),
            },
          },
        });
      }

      // A junior's save shows "Needs approval" for the senior. Recorded as one action (not field
      // changes): rejecting it can't roll the box labels back, so it is fixed by hand if needed.
      const junior = isJuniorLogistics(user);
      if (junior) {
        const detail = audit
          .filter((a) => a.field !== "shippingLabelBarcodes")
          .map((a) => `${a.field === "courierPartner" ? "Courier" : "Master AWB"} ${a.oldVal} → ${a.newVal}`)
          .concat(`${labels.length} Ekart box label(s)`)
          .concat(item.guessedFromCid ? [`CID guessed from ${item.guessedFromCid} (boxes ${item.sheetBoxes} · units ${item.sheetUnits} match)`] : [])
          .join(" · ");
        const changes: ChangeInput[] = [{ kind: "ACTION", label: "Flipkart pickup sheet: Ekart LR saved", newValue: detail }];
        await recordJuniorChanges(user, existing, changes, tx);
      }

      const left = leftTrips[0];
      const note = left ? `Taken off local trip T-${left.number}${left.cancelled ? " (trip cancelled: no other order)" : ""}` : undefined;
      return { orderId, ok: true as const, order: snapshotOf(updated), needsApproval: junior, ...(note ? { note } : {}) };
    });
  } catch (err) {
    console.error("[flipkart-pickup-sheet] apply failed:", err);
    return { orderId, ok: false, error: "Could not save this row", code: "SERVER_ERROR" };
  }
}
