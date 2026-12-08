/**
 * Junior → senior change approvals (server only). Types and pure helpers: change-approvals-state.ts.
 *
 * - recordJuniorChanges(): called by every route that changes an order. A no-op unless the user is
 *   a junior logistics manager; then each change is stored as PENDING ("Needs approval").
 * - approveChanges() / rejectChange(): the senior's Approvals page. Rejecting a field, planned
 *   pickup date or note puts the old value back, but only if nobody changed it again since (that
 *   newer value is never overwritten). Actions (uploads, bookings, Mark Delivered) cannot be undone
 *   from here; rejecting them records the decision so the senior can fix it by hand.
 * - Ruling R13: rejecting a junior's Local planner booking (its planned date, its courier change or
 *   its "Local trip booked" action) also takes the order off the trip that booking created, in the
 *   same transaction; a trip left with no order is cancelled.
 *
 * Like LogisticsPickupPlan, the table is created on the fly and is deliberately NOT in either
 * Prisma schema, so the main app's `migrate deploy` never sees it.
 */
import { randomUUID } from "crypto";
import { db } from "./db";
import { getChannelAliases } from "./channel-aliases";
import { channelsWith, isJuniorLogistics, type PermissionHolder } from "./permissions";
import { setPlannedPickupDate, getPickupPlansMap, applyPlannedPickupDate, ensurePickupPlanTables } from "./pickup-plan";
// local-trips imports this module back; both only use each other inside functions, so the cycle is safe.
import { detachOrderFromTrip, tripsBookedWith } from "./local-trips";
import { ensureLocalPlannerTables } from "./local-planner-storage";
import { getSingleAppointmentNote, saveSingleAppointmentNote, deleteSingleAppointmentNote } from "./appointment-notes";
import {
  DATE_FIELDS,
  fieldLabel,
  isLocalTripBookingEntry,
  sameApprovalValue,
  toApprovalValue,
  type ApprovalKind,
  type ApprovalStatus,
  type ApprovalValue,
  type ChangeApproval,
  type PendingApprovalSummary,
} from "./change-approvals-state";

export * from "./change-approvals-state";

let tableReady = false;

export async function ensureChangeApprovalTable(client: any = db): Promise<void> {
  if (tableReady) return;
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LogisticsChangeApproval" (
      "id" TEXT NOT NULL,
      "orderId" TEXT NOT NULL,
      "channel" TEXT NOT NULL,
      "roPoNumber" TEXT NOT NULL,
      "kind" TEXT NOT NULL,
      "field" TEXT,
      "label" TEXT NOT NULL,
      "oldValue" JSONB,
      "newValue" JSONB,
      "revertible" BOOLEAN NOT NULL DEFAULT false,
      "requestedById" TEXT,
      "requestedByName" TEXT,
      "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "reviewedById" TEXT,
      "reviewedByName" TEXT,
      "reviewedAt" TIMESTAMPTZ(3),
      "reviewNote" TEXT,
      "reverted" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "LogisticsChangeApproval_pkey" PRIMARY KEY ("id")
    )`);
  await client.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "LogisticsChangeApproval_status_idx" ON "LogisticsChangeApproval" ("status", "requestedAt")`
  );
  await client.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "LogisticsChangeApproval_orderId_idx" ON "LogisticsChangeApproval" ("orderId")`
  );
  tableReady = true;
}

export interface ChangeInput {
  kind: ApprovalKind;
  field?: string | null;
  /** Shown on the Approvals page; defaults to the field's label. */
  label?: string;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface OrderRef {
  id: string;
  channel: string;
  roPoNumber: string;
}

type Actor = PermissionHolder & { id: string; name?: string | null; username?: string };

const REVERTIBLE: Record<ApprovalKind, boolean> = { FIELD: true, PICKUP_PLAN: true, NOTE: true, ACTION: false };

/**
 * Stores a junior's changes as PENDING. Does nothing for anyone else. Pass the route's transaction
 * client so the change and its approval record are saved (or rolled back) together.
 */
export async function recordJuniorChanges(
  user: Actor | null | undefined,
  order: OrderRef,
  changes: ChangeInput[],
  client: any = db
): Promise<number> {
  if (!user || !isJuniorLogistics(user) || changes.length === 0) return 0;
  await ensureChangeApprovalTable(client);
  const actor = user.name || user.username || null;
  for (const c of changes) {
    await client.$executeRawUnsafe(
      `INSERT INTO "LogisticsChangeApproval"
         ("id", "orderId", "channel", "roPoNumber", "kind", "field", "label", "oldValue", "newValue",
          "revertible", "requestedById", "requestedByName", "requestedAt", "status")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, NOW(), 'PENDING')`,
      randomUUID(),
      order.id,
      order.channel,
      order.roPoNumber,
      c.kind,
      c.field ?? null,
      (c.label || fieldLabel(c.field)).slice(0, 300),
      JSON.stringify(toApprovalValue(c.oldValue)),
      JSON.stringify(toApprovalValue(c.newValue)),
      REVERTIBLE[c.kind],
      user.id,
      actor
    );
  }
  return changes.length;
}

/**
 * Records a one-off action (upload, booking, delivered …) by a junior. Runs after the action has
 * succeeded, so it never fails the request: a problem is only logged.
 */
export async function recordJuniorAction(
  user: Actor | null | undefined,
  orderId: string,
  label: string,
  detail?: string | null
): Promise<void> {
  if (!user || !isJuniorLogistics(user)) return;
  try {
    const order = await db.consignmentOrder.findUnique({
      where: { id: orderId },
      select: { id: true, channel: true, roPoNumber: true },
    });
    if (!order) return;
    await recordJuniorChanges(user, order, [{ kind: "ACTION", label, newValue: detail ?? null }]);
  } catch (err: any) {
    console.warn("[ChangeApproval] could not record action:", err?.message || err);
  }
}

const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

function rowToApproval(r: any): ChangeApproval {
  return {
    id: r.id,
    orderId: r.orderId,
    channel: r.channel,
    roPoNumber: r.roPoNumber,
    kind: r.kind,
    field: r.field ?? null,
    label: r.label,
    oldValue: (r.oldValue ?? null) as ApprovalValue,
    newValue: (r.newValue ?? null) as ApprovalValue,
    revertible: Boolean(r.revertible),
    requestedById: r.requestedById ?? null,
    requestedByName: r.requestedByName ?? null,
    requestedAt: iso(r.requestedAt)!,
    status: r.status,
    reviewedByName: r.reviewedByName ?? null,
    reviewedAt: iso(r.reviewedAt),
    reviewNote: r.reviewNote ?? null,
    reverted: Boolean(r.reverted),
  };
}

/** Channel codes (with aliases) whose approvals this senior may see: their App 2 desk platforms. */
export function approvalChannelScope(user: PermissionHolder | null | undefined): string[] {
  return Array.from(new Set(channelsWith(user, "logistics.desk").flatMap((c) => getChannelAliases(c))));
}

/** "Needs approval" per order for the order lists. Never throws: an empty map on failure. */
export async function getPendingApprovalsMap(orderIds: string[], client: any = db): Promise<Map<string, PendingApprovalSummary>> {
  const map = new Map<string, PendingApprovalSummary>();
  if (!orderIds.length) return map;
  try {
    await ensureChangeApprovalTable(client);
    const rows: any[] = await client.$queryRawUnsafe(
      `SELECT "orderId", COUNT(*)::int AS "count", MAX("requestedAt") AS "latestAt",
              ARRAY_AGG(DISTINCT COALESCE("requestedByName", '?')) AS "requestedBy"
         FROM "LogisticsChangeApproval"
        WHERE "status" = 'PENDING' AND "orderId" = ANY($1::text[])
        GROUP BY "orderId"`,
      orderIds
    );
    for (const r of rows) {
      map.set(r.orderId, { count: Number(r.count) || 0, requestedBy: r.requestedBy || [], latestAt: iso(r.latestAt)! });
    }
  } catch (err: any) {
    console.warn("[ChangeApproval] pending read failed:", err?.message || err);
  }
  return map;
}

/** Pending changes of one order (drawer). */
export async function getPendingApprovalsForOrder(orderId: string, client: any = db): Promise<ChangeApproval[]> {
  try {
    await ensureChangeApprovalTable(client);
    const rows: any[] = await client.$queryRawUnsafe(
      `SELECT * FROM "LogisticsChangeApproval" WHERE "orderId" = $1 AND "status" = 'PENDING' ORDER BY "requestedAt" DESC`,
      orderId
    );
    return rows.map(rowToApproval);
  } catch (err: any) {
    console.warn("[ChangeApproval] order read failed:", err?.message || err);
    return [];
  }
}

export async function listApprovals(opts: {
  status: ApprovalStatus | "REVIEWED";
  channels: string[];
  limit?: number;
}): Promise<ChangeApproval[]> {
  if (!opts.channels.length) return [];
  await ensureChangeApprovalTable();
  const reviewed = opts.status === "REVIEWED";
  const rows: any[] = await db.$queryRawUnsafe(
    `SELECT * FROM "LogisticsChangeApproval"
      WHERE "channel" = ANY($1::text[])
        AND ${reviewed ? `"status" IN ('APPROVED', 'REJECTED')` : `"status" = $3`}
      ORDER BY ${reviewed ? `"reviewedAt" DESC` : `"requestedAt" DESC`}
      LIMIT $2`,
    ...(reviewed
      ? [opts.channels, Math.min(Math.max(opts.limit ?? 300, 1), 1000)]
      : [opts.channels, Math.min(Math.max(opts.limit ?? 1000, 1), 2000), opts.status])
  );
  return rows.map(rowToApproval);
}

export async function countPendingApprovals(channels: string[]): Promise<number> {
  if (!channels.length) return 0;
  try {
    await ensureChangeApprovalTable();
    const rows: any[] = await db.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS "n" FROM "LogisticsChangeApproval" WHERE "status" = 'PENDING' AND "channel" = ANY($1::text[])`,
      channels
    );
    return Number(rows[0]?.n) || 0;
  } catch {
    return 0;
  }
}

export interface Reviewer {
  id: string;
  name: string;
}

/** Approves the given PENDING changes within the senior's platforms. Returns how many were approved. */
export async function approveChanges(ids: string[], reviewer: Reviewer, channels: string[], note?: string | null): Promise<number> {
  if (!ids.length || !channels.length) return 0;
  await ensureChangeApprovalTable();
  const n: number = await db.$executeRawUnsafe(
    `UPDATE "LogisticsChangeApproval"
        SET "status" = 'APPROVED', "reviewedById" = $3, "reviewedByName" = $4, "reviewedAt" = NOW(), "reviewNote" = $5
      WHERE "id" = ANY($1::text[]) AND "channel" = ANY($2::text[]) AND "status" = 'PENDING'`,
    ids,
    channels,
    reviewer.id,
    reviewer.name,
    note?.trim() ? note.trim().slice(0, 500) : null
  );
  return Number(n) || 0;
}

const INT_FIELDS = new Set(["boxCount", "remainderQty"]);
const FLOAT_FIELDS = new Set([
  "lengthCm", "widthCm", "heightCm", "weightKg",
  "remainderLengthCm", "remainderWidthCm", "remainderHeightCm", "remainderWeightKg",
]);
/** Order columns a rejected FIELD change may write back. Anything else is never touched. */
const REVERTIBLE_COLUMNS = new Set([
  "trackingId", "courierPartner", "trackingLink", "appointmentId", "appointmentDate", "appointmentSlot",
  "deliveryDate", "pickupDate", "comment", "boxDimensions", "courierStatus",
  ...INT_FIELDS, ...FLOAT_FIELDS,
]);

function toColumnValue(field: string, v: ApprovalValue): any {
  if (v === null || v === "") return null;
  if (DATE_FIELDS.has(field)) return new Date(String(v));
  if (INT_FIELDS.has(field)) return Math.trunc(Number(v));
  if (FLOAT_FIELDS.has(field)) return Number(v);
  return String(v);
}

export interface RejectResult {
  ok: boolean;
  error?: string;
  reverted: boolean;
  /** Why nothing was rolled back, when it wasn't. */
  notReverted?: string;
  /** Local trips the order was taken off (R13), e.g. ["T-12"]. */
  removedFromTrips?: string[];
}

const tripLabels = (trips: Array<{ number: number }>) => (trips.length ? { removedFromTrips: trips.map((t) => `T-${t.number}`) } : {});

/**
 * Rejects one PENDING change. Revertible changes get their old value back unless the value has
 * changed again since the junior's edit (then the newer value is kept and the senior is told).
 */
export async function rejectChange(id: string, reviewer: Reviewer, channels: string[], note?: string | null): Promise<RejectResult> {
  await ensureChangeApprovalTable();
  const reviewNote = note?.trim() ? note.trim().slice(0, 500) : null;

  // The planned pickup date has its own transaction (setPlannedPickupDate), which cannot run
  // inside another one, so that kind is handled first and outside.
  const peek: any[] = await db.$queryRawUnsafe(
    `SELECT * FROM "LogisticsChangeApproval" WHERE "id" = $1 AND "channel" = ANY($2::text[])`,
    id,
    channels
  );
  if (!peek[0]) return { ok: false, error: "Change not found", reverted: false };
  const first = rowToApproval(peek[0]);
  if (first.status !== "PENDING") return { ok: false, error: `Already ${first.status.toLowerCase()}`, reverted: false };
  // R13: the entry belongs to a Local planner booking whose trip still holds the order.
  let onBookingTrip = false;
  if (isLocalTripBookingEntry(first)) {
    await ensureLocalPlannerTables();
    onBookingTrip = (await tripsBookedWith(first.orderId, first.requestedAt)).length > 0;
    if (onBookingTrip) await ensurePickupPlanTables();
  }
  const detach = (tx: any, orderId: string, requestedAt: string) =>
    detachOrderFromTrip(tx, orderId, `Booking rejected by ${reviewer.name}`, { bookedAt: requestedAt, changedBy: reviewer.name });

  if (first.kind === "PICKUP_PLAN" && onBookingTrip) {
    // Same revert as below, but in one transaction with taking the order off the trip.
    return db.$transaction(
      async (tx: any) => {
        const rows: any[] = await tx.$queryRawUnsafe(
          `SELECT * FROM "LogisticsChangeApproval" WHERE "id" = $1 AND "channel" = ANY($2::text[]) FOR UPDATE`,
          id,
          channels
        );
        if (!rows[0]) return { ok: false, error: "Change not found", reverted: false };
        const change = rowToApproval(rows[0]);
        if (change.status !== "PENDING") return { ok: false, error: `Already ${change.status.toLowerCase()}`, reverted: false };
        let reverted = false;
        let notReverted: string | undefined;
        const planRows: any[] = await tx.$queryRawUnsafe(
          `SELECT "plannedPickupDate" FROM "LogisticsPickupPlan" WHERE "orderId" = $1 FOR UPDATE`,
          change.orderId
        );
        const current = planRows[0] ? new Date(planRows[0].plannedPickupDate).toISOString() : null;
        if (!sameApprovalValue("plannedPickupDate", current, change.newValue)) {
          notReverted = "The planned pickup date has changed again since, so it was kept.";
        } else {
          const old = change.oldValue ? new Date(String(change.oldValue)) : null;
          await applyPlannedPickupDate(tx, change.orderId, old, { reason: `Rejected by ${reviewer.name}`, changedBy: reviewer.name });
          reverted = true;
        }
        const trips = await detach(tx, change.orderId, change.requestedAt);
        await markRejected(tx, id, reviewer, reviewNote, reverted, notReverted);
        return { ok: true, reverted, notReverted, ...tripLabels(trips) };
      },
      { timeout: 30_000 }
    );
  }

  if (first.kind === "PICKUP_PLAN") {
    let reverted = false;
    let notReverted: string | undefined;
    const current = (await getPickupPlansMap([first.orderId])).get(first.orderId)?.plannedPickupDate ?? null;
    if (!sameApprovalValue("plannedPickupDate", current, first.newValue)) {
      notReverted = "The planned pickup date has changed again since, so it was kept.";
    } else {
      const old = first.oldValue ? new Date(String(first.oldValue)) : null;
      await setPlannedPickupDate(first.orderId, old, { reason: `Rejected by ${reviewer.name}`, changedBy: reviewer.name });
      reverted = true;
    }
    await markRejected(db, id, reviewer, reviewNote, reverted, notReverted);
    return { ok: true, reverted, notReverted };
  }

  return db.$transaction(async (tx: any) => {
    const rows: any[] = await tx.$queryRawUnsafe(
      `SELECT * FROM "LogisticsChangeApproval" WHERE "id" = $1 AND "channel" = ANY($2::text[]) FOR UPDATE`,
      id,
      channels
    );
    if (!rows[0]) return { ok: false, error: "Change not found", reverted: false };
    const change = rowToApproval(rows[0]);
    if (change.status !== "PENDING") return { ok: false, error: `Already ${change.status.toLowerCase()}`, reverted: false };

    let reverted = false;
    let notReverted: string | undefined;

    if (!change.revertible) {
      notReverted = "This kind of change can't be undone from here. Fix it by hand.";
    } else if (change.kind === "FIELD" && change.field) {
      const r = await revertField(tx, change, reviewer);
      reverted = r.reverted;
      notReverted = r.reason;
    } else if (change.kind === "NOTE") {
      const current = (await getSingleAppointmentNote(change.orderId, tx))?.note ?? null;
      if (!sameApprovalValue("personalNote", current, change.newValue)) {
        notReverted = "The note has changed again since, so it was kept.";
      } else if (change.oldValue) {
        await saveSingleAppointmentNote(change.orderId, String(change.oldValue), reviewer.name, tx);
        reverted = true;
      } else {
        await deleteSingleAppointmentNote(change.orderId, tx);
        reverted = true;
      }
    }

    // R13: a rejected Local planner booking (courier change or "Local trip booked") leaves its trip.
    const trips = onBookingTrip && isLocalTripBookingEntry(change) ? await detach(tx, change.orderId, change.requestedAt) : [];
    if (trips.length && change.kind === "ACTION") {
      notReverted = `Taken off local trip ${trips.map((t) => `T-${t.number}`).join(", ")}; review the courier and date changes separately.`;
    }

    await markRejected(tx, id, reviewer, reviewNote, reverted, notReverted);
    return { ok: true, reverted, notReverted, ...tripLabels(trips) };
  });
}

async function markRejected(
  client: any,
  id: string,
  reviewer: Reviewer,
  reviewNote: string | null,
  reverted: boolean,
  notReverted: string | undefined
): Promise<void> {
  await client.$executeRawUnsafe(
    `UPDATE "LogisticsChangeApproval"
        SET "status" = 'REJECTED', "reviewedById" = $2, "reviewedByName" = $3, "reviewedAt" = NOW(),
            "reviewNote" = $4, "reverted" = $5
      WHERE "id" = $1 AND "status" = 'PENDING'`,
    id,
    reviewer.id,
    reviewer.name,
    [reviewNote, !reverted && notReverted ? `(${notReverted})` : null].filter(Boolean).join(" ") || null,
    reverted
  );
}

async function revertField(tx: any, change: ChangeApproval, reviewer: Reviewer): Promise<{ reverted: boolean; reason?: string }> {
  const field = change.field!;
  await tx.$queryRawUnsafe(`SELECT id FROM "ConsignmentOrder" WHERE id = $1 FOR UPDATE`, change.orderId);
  const order = await tx.consignmentOrder.findUnique({ where: { id: change.orderId } });
  if (!order) return { reverted: false, reason: "The order no longer exists." };

  if (field === "invoiceValue") {
    const custom = ((order.customData as Record<string, any>) || {}) as Record<string, any>;
    const current = toApprovalValue(custom.invoiceValue ?? null);
    if (!sameApprovalValue(field, current, change.newValue)) {
      return { reverted: false, reason: "The invoice value has changed again since, so it was kept." };
    }
    const next = { ...custom };
    if (change.oldValue === null) delete next.invoiceValue;
    else next.invoiceValue = Number(change.oldValue);
    await tx.consignmentOrder.update({ where: { id: order.id }, data: { customData: next, updatedAt: new Date() } });
  } else {
    if (!REVERTIBLE_COLUMNS.has(field)) return { reverted: false, reason: "This field can't be rolled back from here." };
    const current = toApprovalValue((order as any)[field]);
    if (!sameApprovalValue(field, current, change.newValue)) {
      return { reverted: false, reason: `${fieldLabel(field)} has changed again since, so it was kept.` };
    }
    const value = toColumnValue(field, change.oldValue);
    await tx.consignmentOrder.update({ where: { id: order.id }, data: { [field]: value, updatedAt: new Date() } });
    // Same rule as the PATCH route: every live row of a multi-product RO keeps the same courier.
    if (field === "courierPartner") {
      await tx.consignmentOrder.updateMany({
        where: {
          id: { not: order.id },
          channel: order.channel,
          roPoNumber: order.roPoNumber,
          NOT: [{ isDeleted: true }, { isArchived: true }],
        },
        data: { courierPartner: value, updatedAt: new Date() },
      });
    }
  }

  await tx.auditLog.create({
    data: {
      orderId: order.id,
      userId: reviewer.id,
      userName: reviewer.name,
      userRole: null,
      action: "UPDATE",
      fieldChanged: field,
      oldValue: change.newValue === null ? "(none)" : String(change.newValue),
      newValue: change.oldValue === null ? "(none)" : String(change.oldValue),
      metadata: {
        app: "Appointment Management",
        source: "Change approvals",
        reason: `Rejected junior change by ${change.requestedByName || "?"}: rolled back`,
        approvalId: change.id,
        channel: order.channel,
        roPoNumber: order.roPoNumber,
      },
    },
  });
  return { reverted: true };
}
