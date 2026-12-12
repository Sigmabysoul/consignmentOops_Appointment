/**
 * The logistics team's own Appointment desk statuses (server only).
 *
 *   AppointmentCustomStatus  id · label · color · position · createdBy · archived
 *   AppointmentOrderStatus   orderId (one status per order) · statusId · setAt · setBy
 *
 * Tables are this app's own (created on first use, like the other logistics tables); the main app
 * never reads them. An order with a custom status leaves Not booked / Appointment booked for the
 * status's own tab until another status is picked.
 */
import { db } from "@/lib/db";
import {
  STATUS_COLORS,
  slugForStatus,
  type AppointmentCustomStatus,
  type OrderCustomStatus,
  type StatusColor,
} from "@/lib/appointment-status";

let tablesReady = false;

export async function ensureAppointmentStatusTables(client: any = db): Promise<void> {
  if (tablesReady) return;
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "AppointmentCustomStatus" (
      "id" TEXT NOT NULL,
      "label" TEXT NOT NULL,
      "color" TEXT NOT NULL DEFAULT 'violet',
      "position" INTEGER NOT NULL DEFAULT 0,
      "createdBy" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "archived" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "AppointmentCustomStatus_pkey" PRIMARY KEY ("id")
    );
  `);
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "AppointmentOrderStatus" (
      "orderId" TEXT NOT NULL,
      "statusId" TEXT NOT NULL,
      "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "setBy" TEXT,
      CONSTRAINT "AppointmentOrderStatus_pkey" PRIMARY KEY ("orderId")
    );
  `);
  await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AppointmentOrderStatus_statusId_idx" ON "AppointmentOrderStatus" ("statusId");`);
  tablesReady = true;
}

function toStatus(r: any): AppointmentCustomStatus {
  return {
    id: r.id,
    label: r.label,
    color: ((STATUS_COLORS as readonly string[]).includes(r.color) ? r.color : "violet") as StatusColor,
    position: Number(r.position) || 0,
    createdBy: r.createdBy ?? null,
  };
}

/** Active custom statuses, in tab order. */
export async function listCustomStatuses(): Promise<AppointmentCustomStatus[]> {
  await ensureAppointmentStatusTables();
  const rows: any[] = await db.$queryRawUnsafe(
    `SELECT "id","label","color","position","createdBy" FROM "AppointmentCustomStatus" WHERE "archived" = false ORDER BY "position" ASC, "createdAt" ASC`
  );
  return rows.map(toStatus);
}

export async function createCustomStatus(label: string, color: string | null | undefined, by: string): Promise<AppointmentCustomStatus> {
  await ensureAppointmentStatusTables();
  const existing = await listCustomStatuses();
  const clash = existing.find((s) => s.label.toLowerCase() === label.trim().toLowerCase());
  if (clash) throw new StatusError(409, `There is already a status called "${clash.label}"`);
  const base = slugForStatus(label);
  // An archived status keeps its id: a new one with the same name gets a fresh id
  const taken: any[] = await db.$queryRawUnsafe(`SELECT "id" FROM "AppointmentCustomStatus" WHERE "id" LIKE $1`, `${base}%`);
  const ids = new Set(taken.map((t) => t.id));
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  const c = (STATUS_COLORS as readonly string[]).includes(String(color)) ? String(color) : STATUS_COLORS[existing.length % STATUS_COLORS.length];
  const position = existing.length ? Math.max(...existing.map((s) => s.position)) + 1 : 0;
  await db.$executeRawUnsafe(
    `INSERT INTO "AppointmentCustomStatus" ("id","label","color","position","createdBy") VALUES ($1,$2,$3,$4,$5)`,
    id,
    label.trim(),
    c,
    position,
    by
  );
  return { id, label: label.trim(), color: c as StatusColor, position, createdBy: by };
}

export async function updateCustomStatus(id: string, patch: { label?: string; color?: string }): Promise<void> {
  await ensureAppointmentStatusTables();
  if (patch.label !== undefined) {
    const clash: any[] = await db.$queryRawUnsafe(
      `SELECT "id" FROM "AppointmentCustomStatus" WHERE lower("label") = lower($1) AND "id" <> $2 AND "archived" = false`,
      patch.label.trim(),
      id
    );
    if (clash.length) throw new StatusError(409, "Another status already has this name");
    await db.$executeRawUnsafe(`UPDATE "AppointmentCustomStatus" SET "label" = $1 WHERE "id" = $2`, patch.label.trim(), id);
  }
  if (patch.color !== undefined && (STATUS_COLORS as readonly string[]).includes(patch.color)) {
    await db.$executeRawUnsafe(`UPDATE "AppointmentCustomStatus" SET "color" = $1 WHERE "id" = $2`, patch.color, id);
  }
}

/**
 * New tab order for the team's statuses: `ids` first to last. Statuses left out keep their place
 * after the listed ones; unknown ids are ignored. One transaction, positions 0..n-1.
 */
export async function reorderCustomStatuses(ids: string[]): Promise<AppointmentCustomStatus[]> {
  await ensureAppointmentStatusTables();
  const current = await listCustomStatuses();
  const known = new Set(current.map((s) => s.id));
  const seen = new Set<string>();
  const ordered = ids.filter((id) => known.has(id) && !seen.has(id) && seen.add(id));
  const final = [...ordered, ...current.map((s) => s.id).filter((id) => !seen.has(id))];
  await db.$transaction(
    final.map((id, position) => db.$executeRawUnsafe(`UPDATE "AppointmentCustomStatus" SET "position" = $1 WHERE "id" = $2`, position, id))
  );
  return listCustomStatuses();
}

/** Removes a status (its tab goes). Refused while orders still carry it. */
export async function archiveCustomStatus(id: string): Promise<void> {
  await ensureAppointmentStatusTables();
  const inUse: any[] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "AppointmentOrderStatus" WHERE "statusId" = $1`, id);
  const n = Number(inUse[0]?.n || 0);
  if (n > 0) throw new StatusError(409, `${n} order${n === 1 ? " still has" : "s still have"} this status: move ${n === 1 ? "it" : "them"} to another status first`);
  await db.$executeRawUnsafe(`UPDATE "AppointmentCustomStatus" SET "archived" = true WHERE "id" = $1`, id);
}

export class StatusError extends Error {
  constructor(public httpStatus: number, message: string) {
    super(message);
  }
}

/** statusId → order ids, for active statuses (the lists and counts filter with these). */
export async function getCustomStatusIndex(): Promise<{ statuses: AppointmentCustomStatus[]; byStatus: Map<string, string[]>; allOrderIds: string[] }> {
  try {
    const statuses = await listCustomStatuses();
    const rows: any[] = await db.$queryRawUnsafe(
      `SELECT s."orderId", s."statusId" FROM "AppointmentOrderStatus" s JOIN "AppointmentCustomStatus" c ON c."id" = s."statusId" WHERE c."archived" = false`
    );
    const byStatus = new Map<string, string[]>(statuses.map((s) => [s.id, []]));
    for (const r of rows) byStatus.get(r.statusId)?.push(r.orderId);
    return { statuses, byStatus, allOrderIds: rows.map((r) => r.orderId) };
  } catch (err: any) {
    // A storage problem never breaks the desk: the built-in lists still work
    console.warn("[AppointmentStatus] index failed:", err?.message || err);
    return { statuses: [], byStatus: new Map(), allOrderIds: [] };
  }
}

/** The custom status of each order (only orders that have one). */
export async function getOrderCustomStatusMap(orderIds: string[]): Promise<Map<string, OrderCustomStatus>> {
  const out = new Map<string, OrderCustomStatus>();
  if (!orderIds.length) return out;
  try {
    await ensureAppointmentStatusTables();
    const rows: any[] = await db.$queryRawUnsafe(
      `SELECT s."orderId", s."setAt", s."setBy", c."id", c."label", c."color"
         FROM "AppointmentOrderStatus" s JOIN "AppointmentCustomStatus" c ON c."id" = s."statusId"
        WHERE c."archived" = false AND s."orderId" = ANY($1::text[])`,
      orderIds
    );
    for (const r of rows) {
      out.set(r.orderId, {
        id: r.id,
        label: r.label,
        color: ((STATUS_COLORS as readonly string[]).includes(r.color) ? r.color : "violet") as StatusColor,
        setAt: new Date(r.setAt).toISOString(),
        setBy: r.setBy ?? null,
      });
    }
  } catch (err: any) {
    console.warn("[AppointmentStatus] lookup failed:", err?.message || err);
  }
  return out;
}

/** Sets (statusId) or clears (null) an order's custom status inside the caller's transaction. */
export async function setOrderCustomStatus(tx: any, orderId: string, statusId: string | null, by: string): Promise<void> {
  if (statusId === null) {
    await tx.$executeRawUnsafe(`DELETE FROM "AppointmentOrderStatus" WHERE "orderId" = $1`, orderId);
    return;
  }
  await tx.$executeRawUnsafe(
    `INSERT INTO "AppointmentOrderStatus" ("orderId","statusId","setAt","setBy") VALUES ($1,$2,CURRENT_TIMESTAMP,$3)
     ON CONFLICT ("orderId") DO UPDATE SET "statusId" = EXCLUDED."statusId", "setAt" = EXCLUDED."setAt", "setBy" = EXCLUDED."setBy"`,
    orderId,
    statusId,
    by
  );
}
