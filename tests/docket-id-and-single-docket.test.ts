/**
 * Docket ID (entered only in this app) and the docket paper: one file per order, optional for
 * Delhivery One shipments (pure, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DOCUMENT_SLOTS, isDelhiveryOneShipment, isSlotOptionalFor, slotConfig } from "../src/lib/order-documents";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("Docket paper", () => {
  const docket = slotConfig("DOCKET")!;

  it("an order keeps one docket file: a new upload replaces the earlier one", () => {
    assert.equal(docket.single, true);
    assert.equal(DOCUMENT_SLOTS.filter((s) => s.single).map((s) => s.slot).join(), "DOCKET");
    const route = read("src/app/api/orders/[id]/documents/route.ts");
    assert.ok(route.includes("if (slot.single) {") && route.includes("tx.orderDocument.deleteMany({ where: { orderId: id, docType: { in: slot.docTypes } } })"));
  });

  it("is optional for Delhivery One shipments only", () => {
    assert.equal(isSlotOptionalFor(docket, { courierPartner: "Delhivery One" }), true);
    assert.equal(isSlotOptionalFor(docket, { courierPartner: "delhivery" }), true);
    assert.equal(isSlotOptionalFor(docket, { courierPartner: "Delhivery B2B" }), true);
    assert.equal(isSlotOptionalFor(docket, { courierPartner: null, customData: { delhivery: { lrn: "220011223" } } }), true);
    assert.equal(isSlotOptionalFor(docket, { courierPartner: "OM Logistics" }), false);
    assert.equal(isSlotOptionalFor(docket, { courierPartner: "Shiprocket Cargo", customData: {} }), false);
    assert.equal(isSlotOptionalFor(docket, null), false);
    assert.equal(isDelhiveryOneShipment({ courierPartner: "Ekart" }), false);
    // Other slots keep their own setting
    assert.equal(isSlotOptionalFor(slotConfig("APPOINTMENT_SLIP")!, { courierPartner: "OM Logistics" }), true);
    assert.equal(isSlotOptionalFor(slotConfig("EWAY_BILL")!, { courierPartner: "Delhivery One" }), false);
  });

  it("the drawer and the desk menu show Optional per order", () => {
    for (const f of ["src/components/drawer/OrderDocumentsSection.tsx", "src/components/appointment/AppointmentUploadMenu.tsx"]) {
      const src = read(f);
      assert.ok(src.includes("isSlotOptionalFor(slot, order)"), f);
      assert.ok(!src.includes("slot.optional ?"), f);
    }
  });
});

describe("Docket ID", () => {
  it("is a ConsignmentOrder column", () => {
    assert.match(read("prisma/schema.prisma"), /\n\s+docketId\s+String\?/);
  });
  it("is saved through the order PATCH with an audit entry", () => {
    const route = read("src/app/api/orders/[id]/route.ts");
    assert.ok(route.includes("if (body.docketId !== undefined)"));
    assert.ok(route.includes('auditEntries.push({ field: "docketId"'));
    assert.ok(route.includes("DOCKET_ID_TOO_LONG"));
  });
  it("is edited in the order drawer, sent only when changed", () => {
    const drawer = read("src/components/drawer/OrderDetailsDrawer.tsx");
    assert.ok(drawer.includes('if (changed("docketId", docketId)) payload.docketId = docketId.trim();'));
    assert.ok(drawer.includes("Docket ID"));
  });
});

describe("Tax invoice number reaches the main app", () => {
  it("an uploaded invoice writes its number to the order's invoiceNo (unless it is for another PO)", () => {
    const route = read("src/app/api/orders/[id]/documents/route.ts");
    assert.ok(route.includes("const invoiceNumber = read?.invoiceNumber && !poMismatch ? read.invoiceNumber.trim() : null;"));
    assert.ok(route.includes("data: { invoiceNo: invoiceNumber }"));
    assert.ok(route.includes('fieldChanged: "invoiceNo"'));
  });
  it("an invoice read in the background fills invoiceNo only when it is empty", () => {
    const sync = read("src/lib/server/invoice-sync.ts");
    assert.ok(sync.includes("!order.invoiceNo?.trim() && read.invoiceNumber"));
    assert.ok(sync.includes("...(fillInvoiceNo ? { invoiceNo: fillInvoiceNo } : {}),"));
  });
});
