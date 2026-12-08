/**
 * Planned pickup date ("should be picked up on"): owned by the Appointment app only.
 *
 * Logistics books a truck as soon as an order is fully packed and sets the day it should be
 * collected. Trucks often don't come that day, so the date is moved again and again; each move
 * is kept in the history table. The main app's own `pickupDate` is never read or written here.
 *
 * The tables are created on the fly (like AppointmentNote) and are deliberately NOT in either
 * Prisma schema, so no migration in the main app is needed and its `migrate deploy` never sees them.
 */
import { randomUUID } from "crypto";
import { db } from "./db";

export * from "./pickup-plan-state";
import type { PickupPlan } from "./pickup-plan-state";

let tablesReady = false;

export async function ensurePickupPlanTables(client: any = db): Promise<void> {
  if (tablesReady) return;
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LogisticsPickupPlan" (
      "orderId" TEXT NOT NULL,
      "plannedPickupDate" TIMESTAMPTZ(3) NOT NULL,
      "rescheduleCount" INTEGER NOT NULL DEFAULT 0,
      "updatedBy" TEXT,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LogisticsPickupPlan_pkey" PRIMARY KEY ("orderId")
    )`);
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LogisticsPickupPlanHistory" (
      "id" TEXT NOT NULL,
      "orderId" TEXT NOT NULL,
      "fromDate" TIMESTAMPTZ(3),
      "toDate" TIMESTAMPTZ(3),
      "reason" TEXT,
      "changedBy" TEXT,
      "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LogisticsPickupPlanHistory_pkey" PRIMARY KEY ("id")
    )`);
  await client.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "LogisticsPickupPlanHistory_orderId_idx" ON "LogisticsPickupPlanHistory" ("orderId")`
  );
  await client.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "LogisticsPickupPlan_date_idx" ON "LogisticsPickupPlan" ("plannedPickupDate")`
  );
  tablesReady = true;
}

const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

/** Plans (with history, newest first) for the given orders. Never throws: an empty map on failure. */
export async function getPickupPlansMap(orderIds: string[], client: any = db): Promise<Map<string, PickupPlan>> {
  const map = new Map<string, PickupPlan>();
  if (!orderIds.length) return map;
  try {
    await ensurePickupPlanTables(client);
    const plans: any[] = await client.$queryRawUnsafe(
      `SELECT "orderId", "plannedPickupDate", "rescheduleCount", "updatedBy", "updatedAt"
         FROM "LogisticsPickupPlan" WHERE "orderId" = ANY($1::text[])`,
      orderIds
    );
    const history: any[] = await client.$queryRawUnsafe(
      `SELECT "orderId", "fromDate", "toDate", "reason", "changedBy", "changedAt"
         FROM "LogisticsPickupPlanHistory" WHERE "orderId" = ANY($1::text[]) ORDER BY "changedAt" DESC`,
      orderIds
    );
    for (const p of plans) {
      map.set(p.orderId, {
        orderId: p.orderId,
        plannedPickupDate: iso(p.plannedPickupDate)!,
        rescheduleCount: Number(p.rescheduleCount) || 0,
        updatedBy: p.updatedBy ?? null,
        updatedAt: iso(p.updatedAt)!,
        history: [],
      });
    }
    for (const h of history) {
      map.get(h.orderId)?.history.push({
        fromDate: iso(h.fromDate),
        toDate: iso(h.toDate),
        reason: h.reason ?? null,
        changedBy: h.changedBy ?? null,
        changedAt: iso(h.changedAt)!,
      });
    }
  } catch (err: any) {
    console.warn("[PickupPlan] read failed:", err?.message || err);
  }
  return map;
}

/** Order ids whose planned pickup day falls in [gte, lt). */
export async function getOrderIdsWithPlanInRange(range: { gte?: Date; lt?: Date }, client: any = db): Promise<string[]> {
  await ensurePickupPlanTables(client);
  const rows: any[] = await client.$queryRawUnsafe(
    `SELECT "orderId" FROM "LogisticsPickupPlan"
      WHERE ($1::timestamptz IS NULL OR "plannedPickupDate" >= $1::timestamptz)
        AND ($2::timestamptz IS NULL OR "plannedPickupDate" < $2::timestamptz)`,
    range.gte ?? null,
    range.lt ?? null
  );
  return rows.map((r) => r.orderId);
}

/** Planned pickup date per order (no history): for counts. Never throws: an empty map on failure. */
export async function getPlannedDatesMap(orderIds: string[], client: any = db): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  if (!orderIds.length) return map;
  try {
    await ensurePickupPlanTables(client);
    const rows: any[] = await client.$queryRawUnsafe(
      `SELECT "orderId", "plannedPickupDate" FROM "LogisticsPickupPlan" WHERE "orderId" = ANY($1::text[])`,
      orderIds
    );
    for (const r of rows) map.set(r.orderId, new Date(r.plannedPickupDate));
  } catch (err: any) {
    console.warn("[PickupPlan] date read failed:", err?.message || err);
  }
  return map;
}

/** Every order id that has a planned pickup date. */
export async function getAllPlannedOrderIds(client: any = db): Promise<string[]> {
  return getOrderIdsWithPlanInRange({}, client);
}

export interface SetPickupPlanResult {
  plan: PickupPlan | null;
  changed: boolean;
}

export interface ApplyPickupPlanResult {
  changed: boolean;
  /** The planned date before this call (null when there was none). */
  previous: Date | null;
}

/**
 * Sets, moves or clears the planned pickup date inside the caller's transaction `tx`. The tables
 * must already exist (call `ensurePickupPlanTables()` before opening the transaction). Moving an
 * existing date counts as a reschedule; every change is written to the history table.
 */
export async function applyPlannedPickupDate(
  tx: any,
  orderId: string,
  date: Date | null,
  opts: { reason?: string | null; changedBy?: string | null } = {}
): Promise<ApplyPickupPlanResult> {
  const reason = opts.reason?.trim() ? opts.reason.trim().slice(0, 500) : null;
  const changedBy = opts.changedBy ?? null;

  const rows: any[] = await tx.$queryRawUnsafe(
    `SELECT "plannedPickupDate", "rescheduleCount" FROM "LogisticsPickupPlan" WHERE "orderId" = $1 FOR UPDATE`,
    orderId
  );
  const existing = rows[0] as { plannedPickupDate: Date; rescheduleCount: number } | undefined;
  const prev = existing ? new Date(existing.plannedPickupDate) : null;
  if ((prev?.getTime() ?? null) === (date?.getTime() ?? null)) return { changed: false, previous: prev };

  if (!date) {
    await tx.$executeRawUnsafe(`DELETE FROM "LogisticsPickupPlan" WHERE "orderId" = $1`, orderId);
  } else if (!existing) {
    await tx.$executeRawUnsafe(
      `INSERT INTO "LogisticsPickupPlan" ("orderId", "plannedPickupDate", "rescheduleCount", "updatedBy", "updatedAt")
       VALUES ($1, $2, 0, $3, NOW())`,
      orderId, date, changedBy
    );
  } else {
    await tx.$executeRawUnsafe(
      `UPDATE "LogisticsPickupPlan"
          SET "plannedPickupDate" = $2, "rescheduleCount" = "rescheduleCount" + 1, "updatedBy" = $3, "updatedAt" = NOW()
        WHERE "orderId" = $1`,
      orderId, date, changedBy
    );
  }
  await tx.$executeRawUnsafe(
    `INSERT INTO "LogisticsPickupPlanHistory" ("id", "orderId", "fromDate", "toDate", "reason", "changedBy", "changedAt")
     VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
    randomUUID(), orderId, prev, date, reason, changedBy
  );
  return { changed: true, previous: prev };
}

/**
 * Sets, moves or clears the planned pickup date in its own transaction. Moving an existing date
 * counts as a reschedule (the truck didn't come); every change is written to the history table.
 */
export async function setPlannedPickupDate(
  orderId: string,
  date: Date | null,
  opts: { reason?: string | null; changedBy?: string | null } = {},
  client: any = db
): Promise<SetPickupPlanResult> {
  await ensurePickupPlanTables(client);
  const changed: boolean = await client.$transaction(
    async (tx: any) => (await applyPlannedPickupDate(tx, orderId, date, opts)).changed
  );
  const plan = (await getPickupPlansMap([orderId], client)).get(orderId) ?? null;
  return { plan, changed };
}
