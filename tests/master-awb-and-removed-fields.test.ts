/**
 * "Master AWB Number" naming, no manual child-AWB entry or display in this app, no Docket ID /
 * order date on screen (pure source checks, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { redactCustomData } from "../src/lib/order-redaction";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const UI = [
  "src/components/drawer/OrderDetailsDrawer.tsx",
  "src/components/appointment/AppointmentView.tsx",
  "src/components/booking/BookingView.tsx",
  "src/components/toolbar/FilterToolbar.tsx",
  "src/components/upcoming/UpcomingView.tsx",
  "src/components/views/KanbanView.tsx",
  "src/components/views/TimelineView.tsx",
];

describe("Master AWB Number", () => {
  it("is the only name used for trackingId on screen", () => {
    assert.ok(read("src/components/drawer/OrderDetailsDrawer.tsx").includes(">Master AWB Number</label>"));
    assert.ok(read("src/components/appointment/AppointmentView.tsx").includes(">Master AWB Number</th>"));
    for (const f of UI) assert.ok(!/Tracking ID \/ AWB|CN \/ docket/.test(read(f)), f);
  });
});

describe("Child (box) AWBs", () => {
  it("are never sent to the browser, only their count", () => {
    const c = redactCustomData({ shippingLabelBarcodes: ["A1", "A2"] })!;
    assert.equal(c.shippingLabelBarcodes, undefined);
    assert.equal(c.shippingLabelBarcodeCount, 2);
  });
  it("are not listed in the Delhivery / Shiprocket panels", () => {
    assert.ok(!read("src/components/delhivery/DelhiveryShipmentPanel.tsx").includes("record.awbs!.map"));
    assert.ok(!read("src/components/shiprocket/ShiprocketBookingModal.tsx").includes("record.childWaybills.join"));
  });
  it("cannot be written through the order PATCH", () => {
    assert.ok(!read("src/app/api/orders/[id]/route.ts").includes("shippingLabelBarcodes"));
  });
});

describe("Removed from screens", () => {
  it("no Docket ID or order date", () => {
    for (const f of UI) {
      const src = read(f);
      assert.ok(!src.includes("docketId") && !src.includes("orderDate"), f);
    }
  });
});
