# Appointment app: plan v3 (logistics rework): implemented

Decisions: Upcoming shows only orders that are **not yet packed**. Ready to Pickup = **fully packed only** (print status no longer matters).
Every reschedule is kept with a **history log**. **Kanban and Timeline are kept.**

## How the logistics team actually works
- They ignore the main app's `pickupDate`. That date never changes in the main app, and this app stops using it.
- When an order is **fully packed**, they book a courier truck straight away.
- They set a **planned pickup date** ("should pick up on"). It belongs to this app only, and the main app never sees it.
- If the truck doesn't come, they move the planned pickup date again, as many times as needed.
- What matters is the **actual pickup date**: when the order is really picked up (BoxTrace dispatch, In Transit).
- Once an order is picked up, they book the delivery appointment. Picked-up orders **with no appointment slip** must stand out.

## New sections (these replace Booking / Appointment)

| # | Section | Which orders | Date it works on |
|---|---------|--------------|------------------|
| 1 | **Upcoming** | Main-app status New or In Processing, **not yet fully packed** | none (shows what's coming) |
| 2 | **Ready to Pickup** | In Processing **and fully packed** (`boxesPacked` / fulfilment "Packed"), not In Transit | planned pickup date (app-only) |
| 3 | **Appointment** | In Transit (dispatched), not Delivered / GRN / Cancelled | actual pickup date, then appointment date |

Appointment has two sub-lists:
- **Picked up, no appointment slip**: needs action, shown first and highlighted.
- **Appointment booked**: has an `APPOINTMENT_SLIP` document.

## Data
- New isolated table `LogisticsPickupPlan`, created on the fly the same way as `AppointmentNote`:
  - `orderId` (PK), `plannedPickupDate`, `updatedBy`, `updatedAt`, `rescheduleCount`
  - `LogisticsPickupPlanHistory`: `orderId`, `fromDate`, `toDate`, `reason`, `by`, `at`. This keeps a record of each missed pickup.
- **Actual pickup date** = the timestamp of the In Transit / dispatch entry in `statusHistory` (written by BoxTrace). Read-only here.
- The main app's `pickupDate` is no longer read for any filter, sort or past-due rule.

## Ready to Pickup behaviour
- Columns: platform, RO/PO, boxes / weight, packed at, **planned pickup date** (inline edit), courier, reschedule count.
- Flags: no planned date yet (needs booking); planned date passed and still not picked up (**missed pickup**, reschedule it).
- Quick dates (in this order): All dates · Not booked yet · Missed pickup · Today · Tomorrow, all by the planned pickup date. No "This week" on any desk.

## Appointment behaviour
- Quick dates and filters use the actual pickup date in the "no slip" list and the appointment date in the "booked" list.
- Uploading an appointment slip moves the order from "no slip" to "booked".

## UI
- The platform chips in the header become **one dropdown** (with counts) to save space.
- Desk tabs: 1 Upcoming · 2 Ready to Pickup · 3 Appointment · 4 Kanban · 5 Timeline (Alt+1…5).
- Counts per section come from `/api/dashboard/stats`.

## Code touch points
- `src/lib/order-filters.ts`: new `UPCOMING`, `READY_TO_PICKUP` and `APPOINTMENT` conditions and predicates. Visibility rules change so New orders show.
- `src/app/api/orders/route.ts`, `src/app/api/dashboard/stats/route.ts`: new tabs, date fields, past-due rule.
- New `src/lib/pickup-plan.ts` and `src/app/api/orders/[id]/pickup-plan/route.ts`.
- `src/components/layout/AppHeader.tsx`: platform dropdown, new tabs.
- New `UpcomingView` and `PlannedPickupCell`; `BookingView` is now the Ready to Pickup table (view id stays "booking" so old links work); `AppointmentView` split into two lists.
- `src/lib/types.ts`, `src/lib/url-view-state.ts`, tests.
