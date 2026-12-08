/**
 * Junior → senior logistics change approvals. Pure tests (no database): levels, value handling,
 * grouping, and that every route that changes an order records junior changes.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { APP2_GLOBAL_PERMISSIONS, isJuniorLogistics, isSeniorLogistics } from "../src/lib/permissions";
import {
  formatApprovalValue,
  groupApprovalsByOrder,
  sameApprovalValue,
  toApprovalValue,
  fieldLabel,
  isLocalTripBookingEntry,
  type ChangeApproval,
} from "../src/lib/change-approvals-state";

const desk = [{ channel: "BLINKIT_STO", actions: ["order.view", "logistics.desk"] }];

describe("Logistics levels", () => {
  it("are App 2 global permissions", () => {
    assert.ok((APP2_GLOBAL_PERMISSIONS as readonly string[]).includes("logistics.junior"));
    assert.ok((APP2_GLOBAL_PERMISSIONS as readonly string[]).includes("logistics.senior"));
  });
  it("junior only when not also senior", () => {
    assert.equal(isJuniorLogistics({ globalPermissions: ["logistics.junior"], permissions: desk }), true);
    assert.equal(isJuniorLogistics({ globalPermissions: ["logistics.junior", "logistics.senior"], permissions: desk }), false);
    assert.equal(isSeniorLogistics({ globalPermissions: ["logistics.junior", "logistics.senior"], permissions: desk }), true);
  });
  it("users with no level are outside the approval flow", () => {
    assert.equal(isJuniorLogistics({ globalPermissions: [], permissions: desk }), false);
    assert.equal(isSeniorLogistics({ globalPermissions: [], permissions: desk }), false);
    assert.equal(isJuniorLogistics(null), false);
  });
});

describe("Approval values", () => {
  it("stores dates as ISO and drops invalid numbers", () => {
    const d = new Date("2026-12-06T00:00:00.000Z");
    assert.equal(toApprovalValue(d), d.toISOString());
    assert.equal(toApprovalValue(NaN), null);
    assert.equal(toApprovalValue(undefined), null);
    assert.equal(toApprovalValue(12.5), 12.5);
  });
  it("compares dates by instant, numbers by value, empty as empty", () => {
    assert.ok(sameApprovalValue("appointmentDate", "2026-12-06T00:00:00.000Z", "2026-12-06T00:00:00Z"));
    assert.ok(!sameApprovalValue("appointmentDate", "2026-12-06T00:00:00.000Z", "2026-12-07T00:00:00.000Z"));
    assert.ok(sameApprovalValue("boxCount", 4, "4" as any));
    assert.ok(sameApprovalValue("comment", null, ""));
    assert.ok(!sameApprovalValue("comment", null, "x"));
  });
  it("formats for people", () => {
    assert.equal(formatApprovalValue("comment", null), "(empty)");
    assert.equal(formatApprovalValue("trackingId", "AWB1"), "AWB1");
    assert.equal(fieldLabel("courierPartner"), "Courier");
    assert.equal(fieldLabel("somethingNew"), "somethingNew");
  });
});

describe("Grouping", () => {
  const mk = (id: string, orderId: string, at: string): ChangeApproval => ({
    id, orderId, channel: "BLINKIT_STO", roPoNumber: `RO-${orderId}`, kind: "FIELD", field: "comment", label: "Logistics remarks",
    oldValue: null, newValue: "x", revertible: true, requestedById: "u", requestedByName: "Junior", requestedAt: at,
    status: "PENDING", reviewedByName: null, reviewedAt: null, reviewNote: null, reverted: false,
  });
  it("groups by order, newest first", () => {
    const groups = groupApprovalsByOrder([
      mk("1", "A", "2026-12-06T09:00:00.000Z"),
      mk("2", "B", "2026-12-06T11:00:00.000Z"),
      mk("3", "A", "2026-12-06T10:00:00.000Z"),
    ]);
    assert.deepEqual(groups.map((g) => g.orderId), ["B", "A"]);
    assert.deepEqual(groups[1].items.map((i) => i.id), ["3", "1"]);
  });
});

describe("Every order-changing route records junior changes", () => {
  const root = path.resolve(__dirname, "../src/app/api");
  const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
  it("field edits, planned pickup and notes record inside the route", () => {
    assert.match(read("orders/[id]/route.ts"), /recordJuniorChanges\(user, existing, changes, tx\)/);
    assert.match(read("orders/[id]/pickup-plan/route.ts"), /kind: "PICKUP_PLAN"/);
    assert.match(read("orders/[id]/note/route.ts"), /recordNoteChange/);
  });
  it("actions are wrapped", () => {
    const wrapped = [
      "orders/[id]/documents/route.ts",
      "orders/[id]/deliver/route.ts",
      "delhivery/orders/[id]/appointment/route.ts",
      "delhivery/orders/[id]/cancel/route.ts",
      "delhivery/orders/[id]/manifest/route.ts",
      "delhivery/orders/[id]/pickup/route.ts",
      "shiprocket/orders/[id]/appointment/route.ts",
      "shiprocket/orders/[id]/order/route.ts",
      "shiprocket/orders/[id]/shipment/route.ts",
    ];
    for (const f of wrapped) {
      const src = read(f);
      assert.match(src, /withJuniorReview\(/, `${f} must record junior actions`);
      assert.doesNotMatch(src, /export async function (POST|DELETE)\(/, `${f} exports an unwrapped handler`);
    }
  });
  it("only seniors can use the approvals API", () => {
    assert.match(read("approvals/route.ts"), /isSeniorLogistics\(user\)/);
  });
});

describe("Local planner bookings (R13)", () => {
  it("only a booking's planned date, courier change and 'Local trip booked' action take an order off its trip", () => {
    assert.equal(isLocalTripBookingEntry({ kind: "PICKUP_PLAN", field: "plannedPickupDate" }), true);
    assert.equal(isLocalTripBookingEntry({ kind: "FIELD", field: "courierPartner" }), true);
    assert.equal(isLocalTripBookingEntry({ kind: "ACTION", label: "Local trip booked" }), true);
    assert.equal(isLocalTripBookingEntry({ kind: "ACTION", label: "Local trip cancelled" }), false);
    assert.equal(isLocalTripBookingEntry({ kind: "FIELD", field: "trackingId" }), false);
    assert.equal(isLocalTripBookingEntry({ kind: "NOTE", field: "personalNote" }), false);
  });
});
