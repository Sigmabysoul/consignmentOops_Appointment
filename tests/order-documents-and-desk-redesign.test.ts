/**
 * Order documents (tax invoice / courier shipping label / POD) in the drawer, and the redesigned
 * compare-rates sheet (pure, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { APPOINTMENT_UPLOAD_SLOTS, DOCUMENT_SLOTS, isAcceptedForSlot, slotConfig, slotForDocType, safeFileName } from "../src/lib/order-documents";
import { appointmentSlipMessage } from "../src/components/drawer/order-documents-client";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("Order document slots", () => {
  it("maps stored doc types to drawer slots", () => {
    assert.equal(slotForDocType("INVOICE"), "TAX_INVOICE");
    assert.equal(slotForDocType("tax_invoice"), "TAX_INVOICE");
    assert.equal(slotForDocType("SHIPPING_LABEL"), "SHIPPING_LABEL");
    assert.equal(slotForDocType("LABEL"), "SHIPPING_LABEL");
    assert.equal(slotForDocType("POD"), "POD");
    assert.equal(slotForDocType("APPOINTMENT_SLIP"), "APPOINTMENT_SLIP");
    assert.equal(slotForDocType("EWAY_BILL"), "EWAY_BILL");
    assert.equal(slotForDocType("e_way_bill"), "EWAY_BILL");
    assert.equal(slotForDocType("DOCKET"), "DOCKET");
    assert.equal(slotForDocType("RO_PO"), null);
    assert.equal(slotForDocType("PACKAGING_SLIP"), null);
  });
  it("checks file types per slot and sanitises names", () => {
    assert.equal(isAcceptedForSlot(slotConfig("SHIPPING_LABEL")!, "label.pdf"), true);
    assert.equal(isAcceptedForSlot(slotConfig("SHIPPING_LABEL")!, "label.exe"), false);
    assert.equal(safeFileName("../../etc/passwd"), ".._.._etc_passwd");
    assert.equal(DOCUMENT_SLOTS.length, 7); // + Flipkart box label (Ekart)
    assert.equal(new Set(DOCUMENT_SLOTS.flatMap((d) => d.docTypes)).size, DOCUMENT_SLOTS.flatMap((d) => d.docTypes).length, "no doc type fills two slots");
  });
  it("the appointment desk offers slip (optional), e-way bill, docket paper and POD", () => {
    assert.deepEqual(APPOINTMENT_UPLOAD_SLOTS, ["APPOINTMENT_SLIP", "EWAY_BILL", "DOCKET", "POD"]);
    assert.equal(slotConfig("APPOINTMENT_SLIP")!.optional, true);
    assert.ok(!slotConfig("EWAY_BILL")!.optional && !slotConfig("DOCKET")!.optional);
    assert.equal(slotConfig("APPOINTMENT_SLIP")!.storage, "main-app");
    assert.equal(slotConfig("EWAY_BILL")!.storage, "local");
    assert.equal(slotConfig("DOCKET")!.storage, "local");
    assert.equal(slotConfig("POD")!.storage, "mark-delivered");
  });
  it("reports what an appointment slip filled", () => {
    assert.equal(appointmentSlipMessage({ updatedFields: ["appointmentId", "appointmentDate"] }).tone, "success");
    const partial = appointmentSlipMessage({ updatedFields: ["appointmentDate"], unreadFields: ["appointmentSlot"] });
    assert.equal(partial.tone, "info");
    assert.ok(partial.message.includes("filled date") && partial.message.includes("could not read slot"));
    assert.equal(appointmentSlipMessage(null).message, "Appointment slip uploaded");
  });
});

describe("Documents API", () => {
  const list = read("src/app/api/orders/[id]/documents/route.ts");
  const file = read("src/app/api/orders/[id]/documents/[docId]/route.ts");
  it("both routes hide orders the app may not show", () => {
    assert.ok(list.includes("isVisibleInAppointmentApp("));
    // Serving a file is read-only: post-GRN archives (Archived tab) may open, hidden orders never
    assert.ok(file.includes("isReadableInAppointmentApp("));
    assert.ok(file.includes("doc.orderId !== id"), "a document is only served for its own order");
  });
  it("POD is never uploaded here (Mark Delivered owns it)", () => {
    assert.ok(list.includes("POD_VIA_MARK_DELIVERED"));
    assert.ok(list.includes('slot.storage === "mark-delivered"'));
  });
  it("appointment slips are handed to the main app's slip reader; e-way bills and dockets are stored here", () => {
    assert.ok(list.includes("handOffToMainApp({"));
    assert.ok(list.includes("appointmentSlip: {"));
    assert.ok(list.includes('slot.storage === "local"') && list.includes("blob: { create: { data: buffer } }"));
  });
  it("shipping labels are stored in the shared DB and processed by the main app; AWBs never reach the browser", () => {
    // Handoff through the shared database: no session token is forwarded, so the two apps do not
    // need the same JWT secret (a mismatch made label uploads fail with "Unauthorized").
    assert.ok(list.includes("`${consignmentAppUrl()}/api/documents/${docId}/process`"));
    assert.ok(list.includes('[LOGISTICS_HANDOFF_KEY]: { status: "pending"'));
    assert.ok(!list.includes("Bearer") && !list.includes("appointment_session"), "no session token is forwarded");
    assert.ok(list.includes("canManageLabels(user, order.channel)"), "labels need the Shipping labels permission");
    assert.ok(list.includes("extractedBarcodeCount"));
    assert.ok(!/extractedBarcodes:\s*data/.test(list), "raw barcodes are not passed back");
    assert.ok(list.includes("shippingLabelBarcodeCount"));
  });
});

describe("Redesigned booking UI", () => {
  it("compare rates is carrier cards, with live Shiprocket carriers as cards too", () => {
    const modal = read("src/components/booking/BookingDetailModal.tsx");
    const cards = read("src/components/booking/RateComparisonCards.tsx");
    assert.ok(modal.includes("<RateComparisonCards") && !modal.includes("RateComparisonSheet"));
    assert.ok(modal.includes("onQuotesChange={setShiprocketQuotes}") && modal.includes("liveQuotes={{"));
    assert.ok(cards.includes("live.quotes.map((q)") && cards.includes("Lowest"));
    assert.ok(cards.includes("Assign") && cards.includes("Book"));
  });
  it("booking and appointment desks stay sheets (the card layout was rolled back by request)", () => {
    assert.ok(read("src/components/booking/BookingView.tsx").includes("<table"));
    assert.ok(read("src/components/appointment/AppointmentView.tsx").includes("<table"));
  });
  it("appointment desk rows have the Upload menu", () => {
    const view = read("src/components/appointment/AppointmentView.tsx");
    const menu = read("src/components/appointment/AppointmentUploadMenu.tsx");
    assert.ok(view.includes("<AppointmentUploadMenu"));
    assert.ok(menu.includes("APPOINTMENT_UPLOAD_SLOTS.map") && menu.includes("onMarkDelivered()"));
  });
  it("the drawer has a Documents tab", () => {
    const drawer = read("src/components/drawer/OrderDetailsDrawer.tsx");
    assert.ok(drawer.includes('setActiveTab("documents")') && drawer.includes("<OrderDocumentsSection"));
  });
});
