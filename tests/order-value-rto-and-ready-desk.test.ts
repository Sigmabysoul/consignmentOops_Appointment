/**
 * Order value from the RO / PO before the tax invoice, Undelivered / RTO lists on the Appointment
 * desk, the Packed badge, the full box panel and the collapsible status rail.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readDocumentTotal, totalFromParsedItems, parseAmount, describeOrderValueEstimate, orderValueEstimateOf } from "../src/lib/order-value-reader";
import {
  APPOINTMENT_SUBVIEWS,
  appointmentSubviewCondition,
  deliveryOutcomeRefusal,
  isOnAppointmentDesk,
  isOnBookingDesk,
  isPodPendingOrder,
  isRtoOrder,
  isUndeliveredOrder,
} from "../src/lib/order-filters";
import { URL_APPT_VIEWS } from "../src/lib/url-view-state";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("Order value from the RO / PO", () => {
  it("reads the printed total of each RO / PO layout", () => {
    assert.deepEqual(readDocumentTotal(" Total Quantity: 1419      Total Amount      516181.00\n      Net amount     516181.00"), { value: 516181, label: "Net amount" });
    assert.deepEqual(readDocumentTotal("   Total Amount (INR): 8615.25\n   Total Tax (INR): 1550.75\n   Grand Total (INR): 10166.00"), { value: 10166, label: "Grand Total" });
    assert.deepEqual(readDocumentTotal("Total Quantity in R.O.:  1084     Total Amount in R.O.      323306.00\n     Net amt. in R.O.     323306.00"), { value: 323306, label: "Net amount" });
    assert.deepEqual(readDocumentTotal("                Sub Total        3,00,416.00\nTotal In Words\nPaise Only                  Total            3,54,490.88"), { value: 354490.88, label: "Total" });
    assert.equal(readDocumentTotal("Total Quantity: 12\nTotal Items: 3"), null);
    assert.equal(parseAmount("₹ 1,234.50"), 1234.5);
    assert.equal(parseAmount("abc"), null);
  });

  it("falls back to qty × landing rate, and refuses a partial sum", () => {
    assert.equal(totalFromParsedItems([{ totalQty: 10, unitCost: 25.5 }, { totalQty: 2, unitCost: 100 }]), 455);
    assert.equal(totalFromParsedItems([{ totalQty: 10, unitCost: 25.5 }, { totalQty: 2, mrp: 100 }]), null);
    assert.equal(totalFromParsedItems([]), null);
  });

  it("is stored apart from the invoice and labelled with its source", () => {
    const e = { value: 1000, sourceLabel: "RO / PO", basis: "Net amount", documentId: "d1", fileName: "ro.pdf", readAt: "" };
    assert.equal(describeOrderValueEstimate(e), "From RO / PO ro.pdf (Net amount)");
    assert.equal(orderValueEstimateOf({ customData: { orderValueEstimate: e } })?.value, 1000);
    assert.equal(orderValueEstimateOf({ customData: {} }), null);
  });

  it("is used only for comparing rates: booking forms never get it as the invoice value", () => {
    const modal = read("src/components/booking/BookingDetailModal.tsx");
    assert.match(modal, /No tax invoice yet: for comparing rates only/);
    assert.equal((modal.match(/defaultInvoiceValue=\{bookingInvoiceValue\}/g) || []).length, 3);
    const sync = read("src/lib/server/invoice-sync.ts");
    assert.match(sync, /if \(fromCustom\(custom\.invoice\)\) return null;/);
  });
});

describe("Undelivered and RTO", () => {
  const inTransit = { status: "In Transit", courierStatus: "In Transit", pickupDone: true, appointmentDate: "2026-12-01" };

  it("are two more Appointment lists, in the URL too", () => {
    for (const v of ["undelivered", "rto"]) {
      assert.ok((APPOINTMENT_SUBVIEWS as readonly string[]).includes(v));
      assert.ok((URL_APPT_VIEWS as readonly string[]).includes(v));
    }
    assert.deepEqual(appointmentSubviewCondition("rto"), { courierStatus: { in: ["RTO", "rto", "Rto"] } });
  });

  it("booked → Undelivered or RTO; Undelivered → RTO; RTO is final", () => {
    assert.equal(deliveryOutcomeRefusal(inTransit, "UNDELIVERED"), null);
    assert.equal(deliveryOutcomeRefusal(inTransit, "RTO"), null);
    const undelivered = { ...inTransit, courierStatus: "Undelivered" };
    assert.ok(isUndeliveredOrder(undelivered));
    assert.match(deliveryOutcomeRefusal(undelivered, "UNDELIVERED") || "", /already Undelivered/);
    assert.equal(deliveryOutcomeRefusal(undelivered, "RTO"), null);
    const rto = { ...inTransit, courierStatus: "RTO" };
    assert.ok(isRtoOrder(rto));
    assert.match(deliveryOutcomeRefusal(rto, "UNDELIVERED") || "", /already RTO/);
    assert.match(deliveryOutcomeRefusal({ ...inTransit, status: "Delivered" }, "RTO") || "", /already/);
    assert.match(deliveryOutcomeRefusal({ status: "Packed", boxesPacked: true, pickupDone: false }, "RTO") || "", /picked-up/);
  });

  it("stay on the Appointment desk and never return to Ready to pickup", () => {
    for (const courierStatus of ["Undelivered", "RTO"]) {
      const o = { status: "Packed", boxesPacked: true, pickupDone: false, courierStatus };
      assert.ok(isOnAppointmentDesk(o), courierStatus);
      assert.equal(isOnBookingDesk(o), false, courierStatus);
      assert.equal(isPodPendingOrder({ ...o, status: "POD Pending" }), false, courierStatus);
    }
  });

  it("the deliver route refuses RTO and restores the milestone of an Undelivered order", () => {
    const deliver = read("src/app/api/orders/[id]/deliver/route.ts");
    assert.match(deliver, /if \(isRtoOrder\(order\)\)/);
    assert.match(deliver, /previousCourierStatus/);
    const route = read("src/app/api/orders/[id]/delivery-outcome/route.ts");
    assert.match(route, /FOR UPDATE/);
    assert.match(route, /auditLog\.create/);
    assert.match(route, /withJuniorReview/);
  });

  it("one status dropdown (In transit · Delivered · Undelivered · RTO · own statuses) replaces the buttons", () => {
    const view = read("src/components/appointment/AppointmentView.tsx");
    assert.match(view, /<AppointmentStatusControl/);
    assert.doesNotMatch(view, /handleMoveOutcome/);
    const control = read("src/components/appointment/AppointmentStatusControl.tsx");
    for (const v of ["in_transit", "delivered", "undelivered", "rto", "__new"]) assert.match(control, new RegExp(`value="${v}"`));
    assert.match(control, /\/api\/orders\/\$\{orderId\}\/appointment-status/);
    const nav = read("src/components/shell/nav-config.ts");
    assert.match(nav, /appt: "undelivered"/);
    assert.match(nav, /appt: "rto"/);
  });
});

describe("Ready to pickup desk", () => {
  it("has no Statuses column; a green Packed badge sits under the RO", () => {
    const v = read("src/components/booking/BookingView.tsx");
    assert.doesNotMatch(v, /<span>Statuses<\/span>/);
    assert.doesNotMatch(v, /ConsignmentStatusStack/);
    assert.match(v, />\s*Packed\s*<\/span>/);
  });

  it("the box cell opens the full carrier box panel (box data only)", () => {
    const h = read("src/components/booking/BoxDimensionCopyHelper.tsx");
    assert.match(h, /Box dimensions for carrier portals/);
    assert.match(h, /renderWizard\(true\)/);
  });

  it("the status rail is collapsed and opens on hover", () => {
    const r = read("src/components/shell/StatusRail.tsx");
    assert.match(r, /onMouseEnter=\{\(\) => setHovered\(true\)\}/);
    assert.match(r, /onMouseLeave=\{\(\) => setHovered\(false\)\}/);
    assert.match(r, /md:w-\[60px\]/);
  });
});
