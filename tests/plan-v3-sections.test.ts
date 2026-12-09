/**
 * Plan v3: Upcoming → Ready to Pickup → Appointment (no slip / booked), and the app-only
 * planned pickup date. Pure tests (no database).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isOnUpcomingDesk,
  isOnBookingDesk,
  isOnAppointmentDesk,
  isFullyPacked,
  hasAppointmentSlip,
  getActualPickupDate,
  BOOKING_FILTER_CONDITIONS,
  UPCOMING_FILTER_CONDITIONS,
  FULLY_PACKED_CONDITION,
  APPOINTMENT_SLIP_DOC_TYPES,
  HIDDEN_FROM_APPOINTMENT_STATUSES,
  isVisibleInAppointmentApp,
  type OrderStageFields,
} from "../src/lib/order-filters";
import { getPickupPlanState, parsePlannedPickupInput } from "../src/lib/pickup-plan-state";
import { DOCUMENT_SLOTS } from "../src/lib/order-documents";
import { buildUrlViewSearch, parseUrlViewState } from "../src/lib/url-view-state";
import { getDeskDateConfig } from "../src/components/toolbar/FilterToolbar";

describe("Sections partition every open order", () => {
  const statuses = ["New", "Pending", "In Progress", "In Processing", "Packaging in Progress", "Packed", "In Transit", "Dispatched", "Delivered", "GRN Issue"];
  const all: OrderStageFields[] = [];
  for (const status of statuses)
    for (const boxesPacked of [false, true])
      for (const pickupDone of [false, true])
        for (const fulfilmentStatus of [undefined, "Packed", "Dispatched"])
          for (const courierStatus of [null, "Tracking Assigned", "In Transit", "Delivered"])
            all.push({ status, boxesPacked, pickupDone, courierStatus, customData: fulfilmentStatus ? { fulfilmentStatus } : {} });

  it("an order is never in two sections", () => {
    for (const o of all) {
      const n = [isOnUpcomingDesk(o), isOnBookingDesk(o), isOnAppointmentDesk(o)].filter(Boolean).length;
      assert.ok(n <= 1, JSON.stringify(o));
    }
  });

  it("New / In Processing not packed → Upcoming; packed → Ready to Pickup; picked up → Appointment", () => {
    assert.equal(isOnUpcomingDesk({ status: "New" }), true);
    assert.equal(isOnUpcomingDesk({ status: "In Progress", docsPrinted: true }), true, "printing no longer matters");
    assert.equal(isOnBookingDesk({ status: "In Progress", docsPrinted: true }), false, "printed but not packed is not ready");
    assert.equal(isOnBookingDesk({ status: "Packed", boxesPacked: true, customData: { fulfilmentStatus: "Packed" } }), true);
    assert.equal(isOnBookingDesk({ status: "In Progress", boxesPacked: true }), true);
    const picked = { status: "In Transit", boxesPacked: true, pickupDone: true };
    assert.equal(isOnBookingDesk(picked), false, "in transit is never Ready to Pickup");
    assert.equal(isOnUpcomingDesk(picked), false);
    assert.equal(isOnAppointmentDesk(picked), true);
  });

  it("fully packed mirrors what the main app's packer scan writes", () => {
    assert.equal(isFullyPacked({ boxesPacked: true }), true);
    assert.equal(isFullyPacked({ status: "Packed" }), true);
    assert.equal(isFullyPacked({ customData: { fulfilmentStatus: "Packed" } }), true);
    assert.equal(isFullyPacked({ status: "Packaging in Progress" }), false);
    assert.equal(FULLY_PACKED_CONDITION.OR!.length, 3);
    assert.equal(BOOKING_FILTER_CONDITIONS[0], FULLY_PACKED_CONDITION);
    assert.ok(UPCOMING_FILTER_CONDITIONS.length > BOOKING_FILTER_CONDITIONS.length - 1);
  });

  it("New orders are visible, drafts are not", () => {
    assert.ok(!HIDDEN_FROM_APPOINTMENT_STATUSES.includes("New"));
    assert.equal(isVisibleInAppointmentApp({ status: "New" }), true);
    assert.equal(isVisibleInAppointmentApp({ status: "Draft" }), false);
  });
});

describe("Appointment desk split", () => {
  it("appointment slip doc types match the documents slot", () => {
    const slot = DOCUMENT_SLOTS.find((s) => s.slot === "APPOINTMENT_SLIP")!;
    assert.deepEqual(APPOINTMENT_SLIP_DOC_TYPES, slot.docTypes);
  });
  it("hasAppointmentSlip", () => {
    assert.equal(hasAppointmentSlip({ documents: [{ docType: "INVOICE" }] }), false);
    assert.equal(hasAppointmentSlip({ documents: [{ docType: "appointment_slip" }] }), true);
    assert.equal(hasAppointmentSlip({}), false);
  });
  it("actual pickup = earliest dispatch event (status history or audit log)", () => {
    const d = getActualPickupDate({
      statusHistory: [
        { toStatus: "Packed", timestamp: "2026-12-01T05:00:00Z" },
        { toStatus: "In Transit", timestamp: "2026-12-03T09:00:00Z" },
      ],
      auditLogs: [{ fieldChanged: "pickupDone", newValue: "true", timestamp: "2026-12-02T11:00:00Z" }],
    });
    assert.equal(d?.toISOString(), "2026-12-02T11:00:00.000Z");
    assert.equal(getActualPickupDate({ statusHistory: [{ toStatus: "Packed", timestamp: "2026-12-01T05:00:00Z" }] }), null);
  });
});

describe("Planned pickup date (app-only)", () => {
  const today = new Date("2026-12-04T18:30:00Z"); // 05 Dec 2026 00:00 IST
  it("state against today (IST)", () => {
    assert.equal(getPickupPlanState(null, today), "unplanned");
    assert.equal(getPickupPlanState("2026-12-03T18:30:00Z", today), "missed");
    assert.equal(getPickupPlanState("2026-12-04T18:30:00Z", today), "today");
    assert.equal(getPickupPlanState("2026-12-05T18:30:00Z", today), "upcoming");
  });
  it("input parses to the IST day start", () => {
    assert.equal(parsePlannedPickupInput("2026-12-05")?.toISOString(), "2026-12-04T18:30:00.000Z");
    assert.equal(parsePlannedPickupInput("05/12/2026")?.toISOString(), "2026-12-04T18:30:00.000Z");
    assert.equal(parsePlannedPickupInput(""), null);
    assert.equal(parsePlannedPickupInput("nope"), null);
  });
});

describe("Desk dates and URL state", () => {
  it("each desk filters on its own date; only Upcoming uses the main app pickupDate", () => {
    assert.equal(getDeskDateConfig("upcoming").dateTypes[0].value, "pickupDate");
    assert.equal(getDeskDateConfig("booking").dateTypes[0].value, "plannedPickupDate");
    assert.equal(getDeskDateConfig("appointment", "no_slip").dateTypes[0].value, "actualPickupDate");
    assert.equal(getDeskDateConfig("appointment", "booked").dateTypes[0].value, "appointmentDate");
    for (const v of ["booking", "appointment", "kanban", "timeline"] as const) {
      assert.ok(!getDeskDateConfig(v).dateTypes.some((d) => d.value === "pickupDate"), v);
    }
    assert.equal(getDeskDateConfig("booking").showUnplanned, true);
    for (const v of ["upcoming", "booking", "appointment", "kanban"] as const) {
      assert.ok(!getDeskDateConfig(v).dateTypes.some((d) => d.value === "orderDate"), `${v}: order date was removed`);
    }
  });
  it("URL keeps the Upcoming desk and the appointment list", () => {
    assert.equal(parseUrlViewState("?view=upcoming").view, "upcoming");
    assert.equal(parseUrlViewState("?view=appointment&appt=booked").appt, "booked");
    assert.equal(parseUrlViewState("?date=unplanned").date, "unplanned");
    assert.equal(buildUrlViewSearch({ view: "appointment", appt: "booked" }), "?view=appointment&appt=booked");
    assert.equal(buildUrlViewSearch({ view: "appointment", appt: "no_slip" }), "?view=appointment");
    assert.equal(buildUrlViewSearch({ view: "booking", appt: "booked" }), "?view=booking");
  });
});
