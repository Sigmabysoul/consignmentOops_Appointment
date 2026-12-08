# Local Planner — design

Date: 2026-12-08 · App: Logistics WorkHub (`consignmentOops_Appointment`) · Status: draft for approval

## 1. Intent

Logistics books local trucks for warehouses close enough to send a vehicle directly. Today it decides by
feel which truck to call and how many, and orders for the same building go out separately. The Local
Planner shows, per local warehouse, which trucks to book and how many at the **lowest total cost**,
packs orders going to the same address into shared trucks, and then **books the trip** so the orders
leave "Not booked yet" like any other booking.

## 2. Goals, non-goals, anti-goals

**Goals**
- A **Local planner** page in the sidebar, directly below **Rate presets**.
- A **Settings** button on the page to manage, without code changes:
  - truck types (name, CBM capacity), add / edit / deactivate;
  - which main-app warehouse presets are **mainly local** (searchable multi-select dropdown);
  - a ₹-per-trip rate for each truck type at each local warehouse;
  - the two tolerances (defaults 15% load buffer, 2% overload allowance).
- For each local warehouse: the cheapest truck mix for its orders, with the fit shown per truck.
- Orders to the **same address** share trucks, across platforms.
- **Book trip**: save the plan and write it onto the orders (courier, planned pickup date).

**Non-goals (v1)**
- Comparing trucks against courier rate cards (OM, Delhivery, Shiprocket…). Chosen: truck vs truck only.
- Multi-stop routes (one truck visiting two different warehouses).
- Truck weight (payload) limits; capacity is CBM only.
- Planning orders that are not packed yet.

**Anti-goals** (would make it a failure even if it "works")
- Recommending a plan that does not physically fit under the fit rule.
- Booking changes that bypass the junior → senior approval flow.
- Changing the main app's database schema or its warehouse presets.
- An order ending up on two different trips or with two pickup dates.

## 3. Domain rules (decided)

- **Load with buffer** = order CBM × (1 + load buffer). Default buffer 15%.
- **Usable capacity** = truck CBM × (1 + overload allowance). Default allowance 2%.
- A set of loads **fits** a truck when the sum of loads-with-buffer ≤ usable capacity.
- A truck that fits only because of the allowance (sum > truck CBM, ≤ usable capacity) is marked
  **"Tight: overload / use cabin"**.
- **Orders are never split**, except an order whose load-with-buffer exceeds the usable capacity of
  every truck available for that warehouse. Such an order is split **by boxes** across vehicles; all
  vehicles carrying it belong to **one trip** (one pickup date, one courier).
- **Order CBM** comes from the existing `summarizeCartons(order).totalCbm` (`src/lib/dimension-helper.ts`).
  Orders without box sizes (`totalCbm` null) are not planned; they are listed as "Needs box sizes".
- **Cost** of a plan = sum of the ₹-per-trip rates of its vehicles at that warehouse. A truck type with
  no rate for a warehouse is not offered for that warehouse.

## 4. Approaches considered (for the cheapest mix)

| Approach | Trade-off |
|---|---|
| **1. Exact search (chosen)** | Tries truck combinations in rising cost and checks packing exactly; always finds the true cheapest. Fast because one warehouse has a handful of orders. Falls back to approach 2 beyond a size limit and says so. |
| 2. Greedy (largest orders first into lowest ₹/CBM truck) | Simple and instant, but can miss cheaper mixes (books two small trucks where one medium is cheaper). Kept only as the fallback. |
| 3. Optimisation library (ILP/MIP) | Exact at any size but adds a heavy dependency for a small problem. |

The user picked **1**.

## 5. Stops: grouping warehouses by address

A main-app warehouse preset (`ClientPreset`) belongs to one platform, so one building can exist as a
Swiggy preset and a Blinkit preset. A **stop** is the set of mainly-local presets that share the same
normalised address (lower-case, collapse whitespace and punctuation). A preset with a blank address is its
own stop. Rates are set **per stop** (so the building has one rate per truck type). Settings shows a stop
as one row, e.g. "Bhiwandi DC · Swiggy, Blinkit".

**Order → stop**: by `order.clientId` in the stop's presets; fallback for older orders without
`clientId`: `order.warehouseName` equals (normalised) the name or code of a preset in the stop.

## 6. Orders in scope

An order appears in the planner when all hold:
- it is on the **Ready to pickup** desk (`BOOKING_FILTER_CONDITIONS`, `src/lib/order-filters.ts`);
- it maps to a mainly-local stop (section 5);
- it is on a platform the user can see (existing channel permissions);
- it is not on an active (not cancelled) trip.

Orders with no planned pickup date are **ticked** for planning by default. Orders that already have a
planned date (booked another way) are listed, **unticked**, and can be ticked to re-plan them.

## 7. Planning engine (`src/modules/local-planner/`, pure TypeScript, no DB/React)

Input: loads (order id, CBM, and boxes for split candidates), truck types with their rate at this stop,
tolerances. Output: the cheapest plan plus up to 2 next-cheapest alternatives, each as vehicles with
assigned orders (or box counts for a split order), loaded CBM, utilisation %, tight flag, and total cost.

1. Split candidates (too big for every truck) are expanded into their boxes as separate loads that must
   stay on the same trip; all other orders are single whole loads.
2. Enumerate multisets of truck types in increasing total cost, bounded by: total usable capacity must
   reach total load, and no more vehicles than loads.
3. For each multiset, check packing with exact backtracking (largest load first, symmetric bins
   skipped). First feasible multiset = cheapest. Tie-break: fewer vehicles, then lower peak utilisation
   (less tight).
4. Above **20 loads** at one stop, use greedy first-fit-decreasing into the lowest ₹/CBM truck that
   fits, and label the result "Quick plan (large backlog)".
5. No feasible plan (e.g. no truck has a rate for this stop) → a clear reason, no plan.

## 8. Page and UI

- Sidebar: **Local planner** (truck icon) under Rate presets, route `/local-planner`, with a count of
  ticked-by-default orders.
- Left: list of stops with order count and total CBM; stops with "Needs box sizes" orders show a warning.
- Main area for the selected stop: the orders table (tick boxes, RO/PO, platform, CBM, CBM+buffer), the
  recommended plan as vehicle cards (truck, rate, orders on it, utilisation bar, Tight badge), the total
  cost, and the alternatives with how much more each costs. Unticking orders re-plans instantly.
- The user may change a vehicle's truck type or move an order to another vehicle (select menu); the page
  re-checks the fit live and blocks booking if anything no longer fits.
- **Book trip** dialog: pickup date (required), per vehicle optional vehicle number and driver phone.
- **Trips** list on the page (upcoming / past / cancelled) with reschedule date and cancel.
- **Settings** button (top right) opens a dialog with tabs: Trucks · Local warehouses · Rates ·
  Tolerances. View is open to logistics users; editing needs the existing `settings.couriers`
  permission (`canManageCouriers`), the same as Rate presets.
- Styling follows the app's existing WorkHub design system (`ui-*` classes); no new theme.

## 9. Booking a trip (writes)

- Creates the trip, its vehicles, and the trip-order links (which vehicle, and box counts for a split order).
- Each order: courier set to **Local** (`LOCAL_COURIER_NAME`) and planned pickup date set via
  `setPlannedPickupDate` (keeps reschedule history), so it leaves "Not booked yet".
- Juniors: every order change goes through `recordJuniorChanges` and the booking through
  `recordJuniorAction`, so it shows as "Needs approval" exactly like other bookings.
- **Reschedule** a trip: changes the date on the trip and all its orders (one history entry each).
- **Cancel** a trip: marks it cancelled, removes its order links, and clears those orders' planned
  pickup date (courier stays Local), so they return to "Not booked yet" and to the planner.
- Ready to pickup desk rows on a trip show a small "Trip T-<n>" tag.

## 10. Storage

Following `LogisticsPickupPlan` and `LogisticsChangeApproval`: tables created on the fly with
`CREATE TABLE IF NOT EXISTS`, **not** in either Prisma schema, so the main app's migrations never see them.

- `LocalPlannerTruck` (id, name, capacityCbm, isActive, sortOrder, updatedBy, updatedAt)
- `LocalPlannerStopRate` (stopKey, truckId, ratePerTrip, updatedBy, updatedAt; PK stopKey+truckId)
- `LocalPlannerSettings` (single row: localPresetIds[], loadBufferPct, overloadPct, updatedBy, updatedAt)
- `LocalTrip` (id, number, stopKey, stopLabel, pickupDate, status, totalCost, createdBy, timestamps)
- `LocalTripVehicle` (id, tripId, truckId, truckName, capacityCbm, ratePerTrip, vehicleNo, driverPhone)
- `LocalTripOrder` (tripId, vehicleId, orderId, boxes null|int; active link unique per orderId)

Rates and truck details are **copied** onto the trip when booked, so later rate edits never change
past trips.

## 11. API (`src/app/api/local-planner/`)

- `GET/POST settings` — trucks, local presets, rates, tolerances (POST needs `settings.couriers`).
- `GET presets` — all active main-app warehouse presets for the dropdown.
- `GET plan?stop=` — in-scope orders and the computed plans for a stop (planning runs on the server so
  the client cannot book a plan the server would reject).
- `POST trips` (book, re-validates fit server-side) · `PATCH trips/[id]` (reschedule, vehicle details)
  · `POST trips/[id]/cancel`.

## 12. Tests

- Engine unit tests: fit rule and both tolerances, Tight flag, cheapest mix beats greedy on a known
  case, consolidation of two orders to one address, oversize order split onto one trip, no-rate stop,
  greedy fallback label.
- Stop grouping: same address across platforms → one stop; blank address → own stop; warehouseName fallback.
- Route/flow tests (DB, in the existing style): book → orders Local + planned date; junior booking →
  pending approvals; cancel → back to Not booked yet; re-validation rejects a stale plan.

## 13. Left to the builder

Component breakdown, exact copy, the truck icon choice, and the enumeration bounds beyond those above.

## 14. Calls made while writing (check these)

1. Rates are per **stop** (address group), not per individual preset.
2. Orders already booked another way are listed but unticked.
3. Users see and plan only orders on platforms they can access, even if a stop has others.
4. Cancelling a trip clears the planned pickup date but leaves courier = Local.
5. Up to 2 alternative plans are shown with their extra cost.
6. Greedy fallback above 20 orders at one stop.
7. Editing settings uses the existing Rate-presets permission rather than a new one.
