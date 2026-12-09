/**
 * Local planner storage: trucks, per-stop rates and tolerance settings, plus the trip tables
 * (used by the booking flow). Created on the fly like `pickup-plan.ts` and deliberately NOT in
 * either Prisma schema, so the main app's `migrate deploy` never sees them.
 */
import { randomUUID } from "crypto";
import { db } from "./db";
import { DEFAULT_TOLERANCES, type WarehousePresetLite } from "../modules/local-planner";

export interface PlannerTruck {
  id: string;
  name: string;
  capacityCbm: number;
  isActive: boolean;
  sortOrder: number;
  /** Registration number, e.g. KA01AB1234: pre-fills the trip's vehicle no. and builds local Master AWBs. */
  truckNumber: string | null;
  /** The driver's contact number on the contract: pre-fills the trip's driver phone. */
  driverContact: string | null;
}
export interface PlannerSettings {
  localPresetIds: string[];
  loadBufferPct: number;
  overloadPct: number;
}
export interface StopRate {
  stopKey: string;
  truckId: string;
  ratePerTrip: number;
}
export interface PlannerConfig {
  settings: PlannerSettings;
  trucks: PlannerTruck[];
  rates: StopRate[];
}
export interface PlannerConfigInput {
  settings?: Partial<PlannerSettings>;
  trucks?: Array<{
    id?: string;
    name: string;
    capacityCbm: number;
    isActive?: boolean;
    sortOrder?: number;
    truckNumber?: string | null;
    driverContact?: string | null;
  }>;
  rates?: StopRate[];
}

export class PlannerValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlannerValidationError";
  }
}

const SETTINGS_ID = "default";

/** pg_advisory_xact_lock key serialising this module's first-run DDL across app instances. */
const DDL_LOCK_KEY = 720120801;

/** First-run DDL, in one transaction under an advisory lock (concurrent CREATE ... IF NOT EXISTS can race on pg_type). */
const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS "LocalPlannerTruck" (
      "id" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "capacityCbm" DOUBLE PRECISION NOT NULL,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LocalPlannerTruck_pkey" PRIMARY KEY ("id")
    )`,
  `CREATE TABLE IF NOT EXISTS "LocalPlannerStopRate" (
      "stopKey" TEXT NOT NULL,
      "truckId" TEXT NOT NULL,
      "ratePerTrip" DOUBLE PRECISION NOT NULL,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LocalPlannerStopRate_pkey" PRIMARY KEY ("stopKey", "truckId")
    )`,
  `CREATE TABLE IF NOT EXISTS "LocalPlannerSettings" (
      "id" TEXT NOT NULL,
      "localPresetIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      "loadBufferPct" DOUBLE PRECISION NOT NULL DEFAULT 15,
      "overloadPct" DOUBLE PRECISION NOT NULL DEFAULT 2,
      "updatedBy" TEXT,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LocalPlannerSettings_pkey" PRIMARY KEY ("id")
    )`,
  `CREATE TABLE IF NOT EXISTS "LocalTrip" (
      "id" TEXT NOT NULL,
      "number" INTEGER NOT NULL,
      "stopKey" TEXT,
      "stopLabel" TEXT,
      "pickupDate" TIMESTAMPTZ(3),
      "status" TEXT,
      "totalCost" DOUBLE PRECISION,
      "createdBy" TEXT,
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LocalTrip_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "LocalTrip_number_key" UNIQUE ("number")
    )`,
  `CREATE TABLE IF NOT EXISTS "LocalTripVehicle" (
      "id" TEXT NOT NULL,
      "tripId" TEXT NOT NULL,
      "truckId" TEXT,
      "truckName" TEXT,
      "capacityCbm" DOUBLE PRECISION,
      "ratePerTrip" DOUBLE PRECISION,
      "vehicleNo" TEXT,
      "driverPhone" TEXT,
      CONSTRAINT "LocalTripVehicle_pkey" PRIMARY KEY ("id")
    )`,
  // "boxGroups": a split order's box makeup on this vehicle ([{ cbmPerBox, count }]); null for a whole order.
  `CREATE TABLE IF NOT EXISTS "LocalTripOrder" (
      "id" TEXT NOT NULL,
      "tripId" TEXT NOT NULL,
      "vehicleId" TEXT NOT NULL,
      "orderId" TEXT NOT NULL,
      "boxes" INTEGER,
      "boxGroups" JSONB,
      "active" BOOLEAN NOT NULL DEFAULT true,
      CONSTRAINT "LocalTripOrder_pkey" PRIMARY KEY ("id")
    )`,
  // Truck preset details (added later: ADD COLUMN IF NOT EXISTS keeps existing installs working)
  `ALTER TABLE "LocalPlannerTruck" ADD COLUMN IF NOT EXISTS "truckNumber" TEXT`,
  `ALTER TABLE "LocalPlannerTruck" ADD COLUMN IF NOT EXISTS "driverContact" TEXT`,
  // The Master AWB the trip wrote on the order (date + truck number), so a later reschedule / truck
  // change / cancel updates only that value and never an AWB someone typed in.
  `ALTER TABLE "LocalTripOrder" ADD COLUMN IF NOT EXISTS "autoAwb" TEXT`,
  `CREATE INDEX IF NOT EXISTS "LocalTripVehicle_tripId_idx" ON "LocalTripVehicle" ("tripId")`,
  `CREATE INDEX IF NOT EXISTS "LocalTripOrder_tripId_idx" ON "LocalTripOrder" ("tripId")`,
  `CREATE INDEX IF NOT EXISTS "LocalTripOrder_orderId_idx" ON "LocalTripOrder" ("orderId")`,
  // A whole order (boxes IS NULL) sits on one active trip only; split orders keep several rows with boxes set.
  `CREATE UNIQUE INDEX IF NOT EXISTS "LocalTripOrder_whole_active_key" ON "LocalTripOrder" ("orderId") WHERE "active" AND "boxes" IS NULL`,
];

/** Shared by every caller while the first run is in flight; reset on failure so the next call retries. */
let tablesReady: Promise<void> | null = null;

/**
 * Creates the planner tables once per process. Always runs on the shared client in its own
 * transaction (the argument is accepted for call-site compatibility and ignored), so call it
 * before opening a transaction of your own.
 */
export function ensureLocalPlannerTables(_client?: unknown): Promise<void> {
  if (!tablesReady) {
    tablesReady = db
      .$transaction(
        async (tx: any) => {
          await tx.$queryRawUnsafe(`SELECT 1 AS "ok" FROM pg_advisory_xact_lock(${DDL_LOCK_KEY})`);
          for (const sql of DDL) await tx.$executeRawUnsafe(sql);
        },
        { timeout: 30_000 }
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        tablesReady = null;
        throw err;
      });
  }
  return tablesReady;
}

/** Pure input checks; throws PlannerValidationError on the first problem. */
export function validatePlannerInput(input: PlannerConfigInput): void {
  const s = input.settings;
  if (s) {
    if (s.loadBufferPct !== undefined) {
      if (!Number.isFinite(s.loadBufferPct) || s.loadBufferPct < 0 || s.loadBufferPct > 50) {
        throw new PlannerValidationError("Load buffer must be between 0 and 50 percent");
      }
    }
    if (s.overloadPct !== undefined) {
      if (!Number.isFinite(s.overloadPct) || s.overloadPct < 0 || s.overloadPct > 10) {
        throw new PlannerValidationError("Overload allowance must be between 0 and 10 percent");
      }
    }
    if (s.localPresetIds !== undefined && (!Array.isArray(s.localPresetIds) || s.localPresetIds.some((x) => typeof x !== "string"))) {
      throw new PlannerValidationError("Local presets must be a list of preset ids");
    }
  }
  for (const t of input.trucks ?? []) {
    if (typeof t.name !== "string" || !t.name.trim()) throw new PlannerValidationError("Truck name is required");
    if (typeof t.capacityCbm !== "number" || !Number.isFinite(t.capacityCbm) || t.capacityCbm <= 0 || t.capacityCbm > 200) {
      throw new PlannerValidationError("Truck capacity must be above 0 and at most 200 CBM");
    }
    if (t.truckNumber != null && (typeof t.truckNumber !== "string" || t.truckNumber.trim().length > 20)) {
      throw new PlannerValidationError("Truck number must be at most 20 characters");
    }
    if (t.driverContact != null && (typeof t.driverContact !== "string" || t.driverContact.trim().length > 40)) {
      throw new PlannerValidationError("Driver contact number must be at most 40 characters");
    }
  }
  for (const r of input.rates ?? []) {
    if (!r || typeof r.stopKey !== "string" || !r.stopKey || typeof r.truckId !== "string" || !r.truckId) {
      throw new PlannerValidationError("Each rate needs a stop and a truck");
    }
    if (typeof r.ratePerTrip !== "number" || !Number.isFinite(r.ratePerTrip) || r.ratePerTrip < 0) {
      throw new PlannerValidationError("Rate per trip cannot be negative");
    }
  }
}

/** Trimmed text, or null when empty / missing. */
function cleanText(v: string | null | undefined): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t : null;
}

export async function getPlannerConfig(client: any = db): Promise<PlannerConfig> {
  await ensureLocalPlannerTables(client);
  const settingsRows: any[] = await client.$queryRawUnsafe(
    `SELECT "localPresetIds", "loadBufferPct", "overloadPct" FROM "LocalPlannerSettings" WHERE "id" = $1`,
    SETTINGS_ID
  );
  const row = settingsRows[0];
  const settings: PlannerSettings = row
    ? {
        localPresetIds: Array.isArray(row.localPresetIds) ? row.localPresetIds : [],
        loadBufferPct: Number(row.loadBufferPct),
        overloadPct: Number(row.overloadPct),
      }
    : { localPresetIds: [], loadBufferPct: DEFAULT_TOLERANCES.loadBufferPct, overloadPct: DEFAULT_TOLERANCES.overloadPct };

  const truckRows: any[] = await client.$queryRawUnsafe(
    `SELECT "id", "name", "capacityCbm", "isActive", "sortOrder", "truckNumber", "driverContact" FROM "LocalPlannerTruck" ORDER BY "sortOrder" ASC, "name" ASC`
  );
  const trucks: PlannerTruck[] = truckRows.map((t) => ({
    id: t.id,
    name: t.name,
    capacityCbm: Number(t.capacityCbm),
    isActive: !!t.isActive,
    sortOrder: Number(t.sortOrder),
    truckNumber: t.truckNumber || null,
    driverContact: t.driverContact || null,
  }));
  const rateRows: any[] = await client.$queryRawUnsafe(
    `SELECT r."stopKey", r."truckId", r."ratePerTrip"
       FROM "LocalPlannerStopRate" r JOIN "LocalPlannerTruck" t ON t."id" = r."truckId"
      ORDER BY r."stopKey" ASC, r."truckId" ASC`
  );
  const rates: StopRate[] = rateRows.map((r) => ({ stopKey: r.stopKey, truckId: r.truckId, ratePerTrip: Number(r.ratePerTrip) }));
  return { settings, trucks, rates };
}

export async function savePlannerConfig(input: PlannerConfigInput, by: string, client: any = db): Promise<PlannerConfig> {
  validatePlannerInput(input);
  await ensureLocalPlannerTables(client);

  const apply = async (tx: any) => {
    if (input.settings) {
      const current = (await getPlannerConfig(tx)).settings;
      const next: PlannerSettings = { ...current, ...input.settings };
      await tx.$executeRawUnsafe(
        `INSERT INTO "LocalPlannerSettings" ("id", "localPresetIds", "loadBufferPct", "overloadPct", "updatedBy", "updatedAt")
         VALUES ($1, $2::text[], $3, $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT ("id") DO UPDATE SET "localPresetIds" = EXCLUDED."localPresetIds",
           "loadBufferPct" = EXCLUDED."loadBufferPct", "overloadPct" = EXCLUDED."overloadPct",
           "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = CURRENT_TIMESTAMP`,
        SETTINGS_ID,
        Array.from(new Set(next.localPresetIds)),
        next.loadBufferPct,
        next.overloadPct,
        by
      );
    }
    if (input.trucks) {
      let order = 0;
      for (const t of input.trucks) {
        const sortOrder = t.sortOrder ?? order;
        order += 1;
        if (t.id) {
          const n = await tx.$executeRawUnsafe(
            `UPDATE "LocalPlannerTruck" SET "name" = $2, "capacityCbm" = $3, "isActive" = COALESCE($4, "isActive"),
               "sortOrder" = $5,
               "truckNumber" = CASE WHEN $6::boolean THEN $7::text ELSE "truckNumber" END,
               "driverContact" = CASE WHEN $8::boolean THEN $9::text ELSE "driverContact" END,
               "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
            t.id,
            t.name.trim(),
            t.capacityCbm,
            t.isActive ?? null,
            sortOrder,
            t.truckNumber !== undefined,
            cleanText(t.truckNumber),
            t.driverContact !== undefined,
            cleanText(t.driverContact)
          );
          if (!n) throw new PlannerValidationError("Truck not found");
        } else {
          await tx.$executeRawUnsafe(
            `INSERT INTO "LocalPlannerTruck" ("id", "name", "capacityCbm", "isActive", "sortOrder", "truckNumber", "driverContact")
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            randomUUID(),
            t.name.trim(),
            t.capacityCbm,
            t.isActive ?? true,
            sortOrder,
            cleanText(t.truckNumber),
            cleanText(t.driverContact)
          );
        }
      }
    }
    if (input.rates) {
      await tx.$executeRawUnsafe(`DELETE FROM "LocalPlannerStopRate"`);
      const unique = new Map<string, StopRate>();
      for (const r of input.rates) unique.set(`${r.stopKey}\u0000${r.truckId}`, r);
      const rates = Array.from(unique.values());
      // One statement for every rate (row-by-row inserts could outlast the transaction timeout).
      if (rates.length) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "LocalPlannerStopRate" ("stopKey", "truckId", "ratePerTrip")
           SELECT * FROM unnest($1::text[], $2::text[], $3::float8[])`,
          rates.map((r) => r.stopKey),
          rates.map((r) => r.truckId),
          rates.map((r) => r.ratePerTrip)
        );
      }
    }
  };

  if (typeof client.$transaction === "function") await client.$transaction(apply, { timeout: 30_000 });
  else await apply(client);
  return getPlannerConfig(client);
}

export async function listWarehousePresets(client: any = db): Promise<WarehousePresetLite[]> {
  const rows: any[] = await client.clientPreset.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, channel: true, city: true, address: true },
    orderBy: [{ channel: "asc" }, { name: "asc" }],
  });
  return rows.map((p) => ({ id: p.id, code: p.code, name: p.name, channel: p.channel, city: p.city ?? null, address: p.address ?? null }));
}
