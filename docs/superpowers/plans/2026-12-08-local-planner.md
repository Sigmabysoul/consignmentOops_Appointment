# Local Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Local planner page that finds the cheapest mix of local trucks per mainly-local warehouse, consolidates orders to the same address, and books the trip onto the orders.

**Architecture:** A pure planning engine (`src/modules/local-planner/`) does fit, stop grouping and the cheapest-mix search. Server libs own storage (raw-SQL tables created on the fly, like `LogisticsPickupPlan`), the order scope and trip booking. Thin API routes under `src/app/api/local-planner/`; a client page `/local-planner` inside `AppShell`.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, Prisma 5 (`db.$executeRawUnsafe` for own tables), Tailwind + existing `ui-*` classes, tests with `tsx` + `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-08-local-planner-design.md`

## Global Constraints

- Defaults: load buffer **15%**, overload allowance **2%**; both editable (buffer 0–50, allowance 0–10).
- Fits ⇔ Σ(cbm × (1 + buffer/100)) ≤ capacity × (1 + allowance/100) (compare with `+ 1e-9`); Tight ⇔ fits and Σ > capacity.
- Orders are never split unless loadWithBuffer > usable capacity of **every** truck rated for the stop; then split by boxes, all on one trip.
- Exact search up to **20** loads per stop, above that greedy, labelled `"greedy"`; show up to **2** alternatives.
- Own tables are **not** added to either Prisma schema. Main app's `ClientPreset` is read-only.
- Editing settings needs `canManageCouriers(user)` (`settings.couriers`); viewing needs `user.isLogisticsAuthorized`.
- Booking writes courier `LOCAL_COURIER_NAME` ("Local") and the planned pickup date via `setPlannedPickupDate`; juniors go through `recordJuniorChanges` + `recordJuniorAction`.
- No truck weight limits. No courier rate comparison. No multi-stop routes.
- Work on branch `feat/local-planner` (repo is on `main`).
- Each new test file is appended to the `test` script chain in `package.json` (`&& tsx tests/<file>.test.ts`).

## Review Focus

1. **Order with only some box sizes known** — `summarizeCartons().totalCbm` counts only sized groups, so it would under-count; such orders must go to "Needs box sizes", not be planned (Task 5 test).
2. **Stale plan at booking** — an order picked up, cancelled or booked elsewhere between planning and pressing Book → booking rejected with a message naming the RO (Task 6 test).
3. **Same order booked twice** (two tabs/users) → second booking returns 409, no second trip link (Task 6 test).
4. **Truck deactivated or rate removed after planning** → booking rejected, nothing written (Task 6 test).
5. **Load exactly at the boundary** (Σ = usable capacity, float noise) → fits and is Tight (Task 1 test).

---

### Task 1: Fit rule and loads (pure)

**Files:**
- Create: `src/modules/local-planner/types.ts`, `src/modules/local-planner/fit.ts`, `src/modules/local-planner/index.ts` (re-exports)
- Test: `tests/local-planner-engine.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `interface PlannerTolerances { loadBufferPct: number; overloadPct: number }`, `const DEFAULT_TOLERANCES: PlannerTolerances = { loadBufferPct: 15, overloadPct: 2 }`
  - `interface TruckOption { truckId: string; name: string; capacityCbm: number; ratePerTrip: number }`
  - `interface PlannerOrderInput { orderId: string; roPoNumber: string; cbm: number; boxes: Array<{ cbmPerBox: number; count: number }> }`
  - `interface Load { loadId: string; orderId: string; cbm: number; boxes: number | null }` (`boxes` null = whole order)
  - `interface FitResult { fits: boolean; tight: boolean; loadedCbm: number; utilisationPct: number }` (`loadedCbm` includes buffer; utilisation vs truck CBM, 1 dp)
- Produces (`fit.ts`):
  - `loadWithBuffer(cbm: number, tol: PlannerTolerances): number`
  - `usableCapacity(capacityCbm: number, tol: PlannerTolerances): number`
  - `checkFit(rawCbms: number[], capacityCbm: number, tol: PlannerTolerances): FitResult`
  - `buildLoads(orders: PlannerOrderInput[], trucks: TruckOption[], tol): { loads: Load[]; splitOrderIds: string[]; unplaceable: Array<{ orderId: string; reason: string }> }` — whole order = one load; oversize order = one load per physical box (`boxes: 1`, `cbm: cbmPerBox`); a single box that fits no truck → `unplaceable`.

- [ ] **Step 1: Write failing tests** in `tests/local-planner-engine.test.ts` (`describe("fit rule")`):
  - `loadWithBuffer(10, DEFAULT_TOLERANCES) === 11.5`; `usableCapacity(20, DEFAULT_TOLERANCES) === 20.4`
  - `checkFit([17.391], 20, DEFAULT_TOLERANCES)` (19.9997 with buffer) → `{ fits: true, tight: false }`
  - `checkFit([17.6], 20, …)` (20.24) → `{ fits: true, tight: true }`
  - `checkFit([17.8], 20, …)` (20.47) → `fits === false`
  - boundary: load chosen so Σ×1.15 equals 20.4 exactly in floats (`[20.4 / 1.15]`) → fits, tight
  - `buildLoads` with trucks 10 and 20 CBM: order 5 CBM → one whole load; order 30 CBM in 30 boxes of 1 CBM → 30 loads of `boxes: 1`, listed in `splitOrderIds`; order with one 25 CBM box → `unplaceable`
- [ ] **Step 2: Run** `npx tsx tests/local-planner-engine.test.ts` — Expected: FAIL (module not found)
- [ ] **Step 3: Implement** `types.ts`, `fit.ts`, `index.ts` per the interfaces.
- [ ] **Step 4: Run** the same command — Expected: all pass. Add the file to `package.json` `test`.
- [ ] **Step 5: Commit** `feat(local-planner): fit rule and loads`

### Task 2: Cheapest-mix optimizer (pure)

**Files:**
- Create: `src/modules/local-planner/optimizer.ts` (export from `index.ts`)
- Test: `tests/local-planner-engine.test.ts` (new `describe("planStop")`)

**Interfaces:**
- Consumes: Task 1 types, `checkFit`, `buildLoads`, `usableCapacity`, `loadWithBuffer`.
- Produces:
  - `interface PlannedVehicle { truckId: string; truckName: string; capacityCbm: number; ratePerTrip: number; loads: Load[]; loadedCbm: number; utilisationPct: number; tight: boolean }`
  - `interface StopPlan { vehicles: PlannedVehicle[]; totalCost: number; method: "exact" | "greedy" }`
  - `interface PlanResult { best: StopPlan | null; alternatives: StopPlan[]; splitOrderIds: string[]; unplaceable: Array<{ orderId: string; reason: string }>; reason: string | null }`
  - `planStop(orders: PlannerOrderInput[], trucks: TruckOption[], tol: PlannerTolerances, opts?: { exactLoadLimit?: number; alternatives?: number }): PlanResult` (defaults 20, 2)
  - `validateAssignment(vehicles: Array<{ truck: TruckOption; loads: Load[] }>, tol): { ok: boolean; problems: string[]; vehicles: PlannedVehicle[] }` — used by manual edits (UI) and server re-validation (Task 6).

Algorithm (exact): enumerate multisets of truck types (count ≤ number of loads) whose total usable capacity ≥ Σ loadWithBuffer, in increasing total cost; for each, test packing by backtracking (loads sorted largest first; skip a bin whose truck type and remaining space equal an already-tried bin). Keep the first feasible as best; continue to collect the next `alternatives` feasible multisets with **distinct** truck multisets. Tie-break equal cost: fewer vehicles, then lower max utilisation. Stop enumerating after 50 000 multisets and fall back to greedy. Greedy: loads largest first; place into an open vehicle that fits, else open the cheapest-per-usable-CBM truck that fits the load.

- [ ] **Step 1: Write failing tests:**
  - trucks Ace 6 CBM ₹2 200, 14ft 16 CBM ₹4 500; orders 5 + 6 + 2 CBM raw (15.0 buffered) → best = one 14ft, `totalCost === 4500`
  - exact beats greedy: trucks Ace 6 CBM ₹1 500, Big 20 CBM ₹4 000; one order of 4 CBM → `planStop(...).best.totalCost === 1500`, while `planStop(..., { exactLoadLimit: 0 }).best` has `method === "greedy"` and `totalCost === 4000`
  - two orders of one stop share a vehicle when they fit together (assert `best.vehicles.length === 1` and both orderIds in its loads)
  - oversize order 30 CBM (30 × 1 CBM boxes), trucks 16 CBM → vehicles' `boxes` sum to 30, every load of that order present once, `splitOrderIds` = [id]
  - no trucks → `best === null`, `reason` matches `/no truck/i`
  - 25 small orders → `best.method === "greedy"`
  - `alternatives.length <= 2`, each `totalCost >= best.totalCost`
  - `validateAssignment` flags an overfull vehicle: `ok === false`, `problems[0]` names the truck
- [ ] **Step 2: Run** `npx tsx tests/local-planner-engine.test.ts` — Expected: new tests FAIL
- [ ] **Step 3: Implement** `optimizer.ts`.
- [ ] **Step 4: Run** — Expected: all pass.
- [ ] **Step 5: Commit** `feat(local-planner): cheapest truck mix search`

### Task 3: Stops — grouping warehouses by address (pure)

**Files:**
- Create: `src/modules/local-planner/stops.ts` (export from `index.ts`)
- Test: `tests/local-planner-engine.test.ts` (new `describe("stops")`)

**Interfaces:**
- Produces:
  - `interface WarehousePresetLite { id: string; code: string; name: string; channel: string; city: string | null; address: string | null }`
  - `interface Stop { stopKey: string; label: string; presetIds: string[]; channels: string[]; address: string | null; presetNames: string[] }`
  - `normalizeAddress(address: string | null | undefined): string` (lower-case, non-alphanumerics → single space, trimmed)
  - `buildStops(presets: WarehousePresetLite[], localPresetIds: string[]): Stop[]` — key `addr:<normalized>`; blank address → `preset:<id>`; label = alphabetically first preset name; sorted by label.
  - `stopKeyForOrder(order: { clientId?: string | null; warehouseName?: string | null }, stops: Stop[], presets: WarehousePresetLite[]): string | null` — by clientId, else warehouseName equal (normalised) to a stop preset's name or code.

- [ ] **Step 1: Write failing tests:** Swiggy and Blinkit presets with addresses `"Plot 12, Bhiwandi DC"` / `"plot 12 bhiwandi dc "` → one stop, `channels` both, `presetIds` both; a non-local preset ignored; blank address → own `preset:` key; order with only `warehouseName: "BHIWANDI dc"` matching a preset name → that stop; unknown → `null`.
- [ ] **Step 2: Run** — Expected: FAIL
- [ ] **Step 3: Implement** `stops.ts`.
- [ ] **Step 4: Run** — Expected: pass.
- [ ] **Step 5: Commit** `feat(local-planner): stops grouped by address`

### Task 4: Settings storage and settings API

**Files:**
- Create: `src/lib/local-planner-storage.ts`, `src/app/api/local-planner/settings/route.ts`, `src/app/api/local-planner/presets/route.ts`
- Test: `tests/local-planner-settings.test.ts` (DB, style of `tests/pod-pending-delivery.test.ts`: admin user + `createSession`, Bearer header)

**Interfaces:**
- Consumes: `WarehousePresetLite`, `DEFAULT_TOLERANCES`.
- Produces:
  - `interface PlannerTruck { id: string; name: string; capacityCbm: number; isActive: boolean; sortOrder: number }`
  - `interface PlannerSettings { localPresetIds: string[]; loadBufferPct: number; overloadPct: number }`
  - `interface StopRate { stopKey: string; truckId: string; ratePerTrip: number }`
  - `interface PlannerConfig { settings: PlannerSettings; trucks: PlannerTruck[]; rates: StopRate[] }`
  - `ensureLocalPlannerTables(client = db): Promise<void>` — creates **all six** tables from spec §10 (`LocalPlannerTruck`, `LocalPlannerStopRate`, `LocalPlannerSettings`, `LocalTrip`, `LocalTripVehicle`, `LocalTripOrder`). `LocalTripOrder` has an `"active" BOOLEAN` column and a partial unique index `ON "LocalTripOrder" ("orderId") WHERE "active" AND "boxes" IS NULL` (a whole order on one active trip only); a split order has several active rows with `boxes` set, which `bookTrip` keeps on a single trip.
  - `getPlannerConfig(client = db): Promise<PlannerConfig>` (defaults when empty)
  - `savePlannerConfig(input: { settings?: Partial<PlannerSettings>; trucks?: Array<{ id?: string; name: string; capacityCbm: number; isActive?: boolean; sortOrder?: number }>; rates?: StopRate[] }, by: string, client = db): Promise<PlannerConfig>` — throws `PlannerValidationError` (exported class) for: empty truck name, capacity ≤ 0 or > 200, rate < 0, buffer outside 0–50, allowance outside 0–10. Trucks are never deleted (deactivate). Sending `rates` replaces all rates.
  - `listWarehousePresets(client = db): Promise<WarehousePresetLite[]>` — active `ClientPreset`s.
  - Routes: `GET /api/local-planner/settings` → `{ config, canEdit }`; `POST` (needs `canManageCouriers`, 403 otherwise; 400 with message on `PlannerValidationError`) → `{ config }`; `GET /api/local-planner/presets` → `{ presets }`. All: 401 no session, 403 if `!user.isLogisticsAuthorized`.

- [ ] **Step 1: Write failing tests:** GET returns default tolerances 15 / 2; POST a truck `{ name: "Tata Ace", capacityCbm: 6 }` + rate → GET returns them; POST capacity 0 → 400; POST by a user without `settings.couriers` → 403 (create a temporary user in `before`, delete in `after`); presets GET lists an active preset. Clean up rows created by the test in `after`.
- [ ] **Step 2: Run** `npx tsx --env-file=.env tests/local-planner-settings.test.ts` (needs local Postgres) — Expected: FAIL
- [ ] **Step 3: Implement** storage + routes (`export const dynamic = "force-dynamic"`, `getSessionUser(req)`).
- [ ] **Step 4: Run** — Expected: pass. `npm run typecheck` clean.
- [ ] **Step 5: Commit** `feat(local-planner): settings storage and API`

### Task 5: Orders in scope and the plan API

**Files:**
- Create: `src/lib/local-planner-orders.ts` (pure order→input mapping), `src/lib/local-planner-service.ts`, `src/app/api/local-planner/overview/route.ts`, `src/app/api/local-planner/plan/route.ts`
- Modify: `src/lib/types.ts` (`DashboardStats.localPlannerCount?: number`), `src/components/shell/nav-config.ts` (`CountKey` adds `"localPlannerCount"`), `src/app/api/dashboard/stats/route.ts` (fill it)
- Test: `tests/local-planner-engine.test.ts` (mapping, pure) and `tests/local-planner-settings.test.ts` (plan route, DB)

**Interfaces:**
- Consumes: Tasks 1–4; `summarizeCartons` (`src/lib/dimension-helper.ts`), `APPOINTMENT_APP_VISIBILITY`, `BOOKING_FILTER_CONDITIONS` (`src/lib/order-filters.ts`), `channelScopeWhere` (`src/lib/permissions.ts`), `getPickupPlansMap`, and `getActiveTripOrderIds` from Task 6 (until Task 6 lands, a local stub returning an empty set in `local-planner-service.ts`; Task 6 replaces it).
- Produces:
  - `orderToPlannerInput(order: any): PlannerOrderInput | null` — null unless `summarizeCartons(order).allDimensionsKnown` and `totalCbm > 0`; boxes from groups (`cbmPerBox = L×W×H / 1e6`, `count = boxCount`).
  - `interface PlannerOrderRow { id: string; roPoNumber: string; channel: string; warehouseName: string | null; cbm: number | null; cbmWithBuffer: number | null; boxCount: number; plannedPickupDate: string | null; courierPartner: string | null; defaultSelected: boolean }` (`defaultSelected` = no planned pickup date)
  - `getPlannerOverview(user: SessionUser): Promise<{ stops: Array<Stop & { orderCount: number; unplannedCount: number; totalCbm: number; needsSizesCount: number }>; tolerances: PlannerTolerances }>`
  - `getStopPlan(user: SessionUser, stopKey: string, orderIds?: string[]): Promise<{ stop: Stop; orders: PlannerOrderRow[]; needsSizes: PlannerOrderRow[]; trucks: TruckOption[]; plan: PlanResult } | null>` — `orderIds` omitted = the `defaultSelected` ones; trucks = active trucks with a rate for the stop.
  - `countLocalPlannerOrders(user: SessionUser): Promise<number>` (Σ `unplannedCount`)
  - Routes: `GET /api/local-planner/overview`; `GET /api/local-planner/plan?stop=<key>&orders=<id,id>` (404 unknown stop).
  - Order query includes the same relations the orders list uses for cartons (`orderInclude` in `src/app/api/orders/route.ts`; extract it to a shared export if needed).

- [ ] **Step 1: Write failing tests:** pure — order with two groups, one missing height → `orderToPlannerInput` returns null; fully sized order → cbm equals `summarizeCartons().totalCbm`. DB — create a local preset + two packed Ready-to-pickup orders to it with box dimensions, a truck and rate; `GET plan` returns both orders and `best.vehicles.length === 1`; an order to a non-local warehouse is absent; an order with no sizes is in `needsSizes`.
- [ ] **Step 2: Run** both test files — Expected: new tests FAIL
- [ ] **Step 3: Implement** mapping, service, routes, stats count.
- [ ] **Step 4: Run** both — Expected: pass; `npm run typecheck` clean.
- [ ] **Step 5: Commit** `feat(local-planner): orders in scope and plan API`

### Task 6: Trips — book, reschedule, cancel

**Files:**
- Create: `src/lib/local-trips.ts`, `src/app/api/local-planner/trips/route.ts`, `src/app/api/local-planner/trips/[id]/route.ts`, `src/app/api/local-planner/trips/[id]/cancel/route.ts`
- Modify: `src/lib/local-planner-service.ts` (use real `getActiveTripOrderIds`), `src/app/api/orders/route.ts` (add `localTrip: { id: string; number: number } | null` to each order, fetched alongside `getPickupPlansMap`)
- Test: `tests/local-planner-trips.test.ts` (DB)

**Interfaces:**
- Consumes: `validateAssignment` (Task 2), `getStopPlan` / `getPlannerConfig` (Tasks 4–5), `setPlannedPickupDate`, `parsePlannedPickupInput` (`src/lib/pickup-plan.ts`), `recordJuniorChanges`, `recordJuniorAction` (`src/lib/change-approvals.ts`), `LOCAL_COURIER_NAME` (`src/lib/courier-defaults.ts`).
- Produces:
  - `interface BookTripInput { stopKey: string; pickupDate: string; vehicles: Array<{ truckId: string; vehicleNo?: string; driverPhone?: string; loads: Array<{ orderId: string; boxes: number | null }> }> }`
  - `interface LocalTrip { id: string; number: number; stopKey: string; stopLabel: string; pickupDate: string; status: "BOOKED" | "CANCELLED"; totalCost: number; createdBy: string | null; createdAt: string; vehicles: Array<{ id: string; truckName: string; capacityCbm: number; ratePerTrip: number; vehicleNo: string | null; driverPhone: string | null; orders: Array<{ orderId: string; roPoNumber: string; boxes: number | null }> }> }`
  - `type TripResult = { ok: true; trip: LocalTrip } | { ok: false; status: number; error: string }`
  - `bookTrip(user: SessionUser, input: BookTripInput): Promise<TripResult>`
  - `rescheduleTrip(user, tripId: string, pickupDate: string): Promise<TripResult>`
  - `updateTripVehicle(user, tripId: string, vehicleId: string, patch: { vehicleNo?: string | null; driverPhone?: string | null }): Promise<TripResult>`
  - `cancelTrip(user, tripId: string): Promise<TripResult>`
  - `listTrips(user, filter: "upcoming" | "past" | "cancelled"): Promise<LocalTrip[]>` (only trips whose orders are all on the user's platforms)
  - `getActiveTripOrderIds(client = db): Promise<Set<string>>`, `getActiveTripsMap(orderIds: string[], client = db): Promise<Map<string, { id: string; number: number }>>`
  - Routes: `GET /api/local-planner/trips?filter=`, `POST` (book; 201), `PATCH trips/[id]` (`{ pickupDate }` or `{ vehicleId, vehicleNo, driverPhone }`), `POST trips/[id]/cancel`.

`bookTrip` order of work: re-load the stop scope with `getStopPlan(user, stopKey, allOrderIds)`; reject (409) any order not in scope or already on an active trip, naming its RO; each whole order exactly once; a split order's `boxes` must sum to its box count and all its loads on this trip; every `truckId` active with a rate for the stop (409 otherwise); `validateAssignment` must be ok (409 with its problems). Then in one `db.$transaction`: next trip number (`SELECT … FOR UPDATE` on max), insert trip, vehicles (truck name, capacity, rate copied), order links, update each order's `courierPartner` to `"Local"`. After commit, per order: `setPlannedPickupDate(id, date, { reason: \`Local trip T-${n}\`, changedBy })`, `recordJuniorChanges` with a `FIELD`/`courierPartner` change and the `PICKUP_PLAN`/`plannedPickupDate` change shaped like `src/app/api/orders/[id]/pickup-plan/route.ts:74`, and `recordJuniorAction(user, id, "Local trip booked", "T-<n> · <truck names>")`. Cancel: status CANCELLED, links `active = false`, each order's planned date cleared via `setPlannedPickupDate(id, null, …)`; courier untouched. Reschedule: trip date + each order via `setPlannedPickupDate`.

- [ ] **Step 1: Write failing tests:**
  - book 2 orders on one vehicle → 201; both orders `courierPartner === "Local"`; `getPickupPlansMap` has the date for both; `GET /api/orders?tab=booking` rows carry `localTrip.number`
  - book again with one of those orders → 409, message contains its RO, no new trip row
  - deactivate the truck, then book a fresh order with it → 409, order courier unchanged
  - order moved off Ready to pickup (set `pickupDone: true`) before booking → 409 naming the RO
  - overfull vehicle in input → 409 with the truck name
  - junior user booking → pending approvals exist for the order (`getPendingApprovalsMap`)
  - reschedule → both orders' planned date moved, `rescheduleCount` incremented
  - cancel → orders' planned date cleared, back in `getStopPlan` defaults, trip listed under `"cancelled"`
- [ ] **Step 2: Run** `npx tsx --env-file=.env tests/local-planner-trips.test.ts` — Expected: FAIL
- [ ] **Step 3: Implement** `local-trips.ts`, routes, service + orders-list wiring.
- [ ] **Step 4: Run** this file plus `tests/local-planner-settings.test.ts` — Expected: pass; `npm run typecheck` clean.
- [ ] **Step 5: Commit** `feat(local-planner): book, reschedule and cancel trips`

### Task 7: Page, settings dialog, sidebar and trip tag

**Files:**
- Modify: `src/components/shell/nav-config.ts` (item after `presets`), `src/components/shell/Sidebar.tsx` (add `truck: Truck` to `ICONS`), `src/components/booking/BookingView.tsx` (trip tag on rows with `localTrip`)
- Create: `src/app/local-planner/page.tsx`, `src/components/local-planner/StopList.tsx`, `StopPlanPanel.tsx`, `BookTripDialog.tsx`, `TripsList.tsx`, `PlannerSettingsDialog.tsx`
- Test: `tests/local-planner-ui-wiring.test.ts` (static source checks, no DB)

**Interfaces:**
- Consumes: all routes from Tasks 4–6; `validateAssignment`, `checkFit` for live re-checks of manual edits; `AppShell`, `useShellData`, `PageHeader`, `StatusRail` patterns from `src/app/documents/page.tsx`.
- Produces: nav item exactly `{ key: "local-planner", label: "Local planner", icon: "truck", target: { href: "/local-planner" }, count: "localPlannerCount", hint: "Plan and book local trucks for mainly-local warehouses" }`.

UI per spec §8: left `StopList` (count, total CBM, warning when `needsSizesCount > 0`); `StopPlanPanel` with order tick boxes (re-fetch plan on change), vehicle cards (truck, ₹ rate, orders, utilisation bar, "Tight: overload / use cabin" badge), total cost, alternatives with "+₹X vs best", per-vehicle truck select and per-order vehicle select validated live with `validateAssignment` (Book disabled with the problems listed when not ok), "Needs box sizes" list; `BookTripDialog` (date required; vehicle no. / driver phone optional per vehicle); `TripsList` tabs Upcoming / Past / Cancelled with reschedule and cancel; **Settings** button top right opens `PlannerSettingsDialog` tabs Trucks · Local warehouses (searchable multi-select of presets, grouped preview of resulting stops via `buildStops`) · Rates (stop × truck grid of ₹ inputs) · Tolerances; inputs read-only with a note when `canEdit` is false. Use existing `ui-*` classes only.

- [ ] **Step 1: Write failing tests:** nav `NAV` index of `local-planner` === index of `presets` + 1 and its `target.href === "/local-planner"`; `Sidebar.tsx` ICONS contains `truck`; `page.tsx` uses `AppShell`; `StopPlanPanel.tsx` contains `"Tight: overload / use cabin"` and imports `validateAssignment`; `PlannerSettingsDialog.tsx` contains the four tab labels; `BookingView.tsx` references `localTrip`.
- [ ] **Step 2: Run** `npx tsx tests/local-planner-ui-wiring.test.ts` — Expected: FAIL
- [ ] **Step 3: Implement** the page and components.
- [ ] **Step 4: Run** it; then `npm run typecheck`; then start `npm run dev` with the local DB, log in, and walk: add 2 trucks + rates in Settings, mark a preset local, open its stop, untick/tick an order, move an order to another vehicle until it no longer fits (Book disabled), book, see the trip under Upcoming and the "Trip T-n" tag on Ready to pickup, cancel it. Screenshot the planner and settings.
- [ ] **Step 5: Run the full suite** `npm test` with local Postgres — Expected: all pass. Commit `feat(local-planner): page, settings and sidebar`
