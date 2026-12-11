import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DOCUMENT_SLOTS, courierLabelSlotFor, isSlotShownFor, slotConfig, slotForDocType } from "../src/lib/order-documents";

const shown = (order: { channel: string; courierPartner: string | null }) =>
  DOCUMENT_SLOTS.filter((s) => isSlotShownFor(s, order)).map((s) => s.slot);

describe("Courier shipping label vs Flipkart box label", () => {
  it("Delhivery and Amazon ATS take the courier shipping label only", () => {
    for (const courier of ["Delhivery One", "Delhivery Enterprise", "Shiprocket Cargo", "Amazon ATS"]) {
      const slots = shown({ channel: "BLINKIT", courierPartner: courier });
      assert.ok(slots.includes("SHIPPING_LABEL"), courier);
      assert.ok(!slots.includes("FBF_BOX_LABEL"), courier);
    }
  });
  it("Ekart takes the Flipkart box label only", () => {
    const slots = shown({ channel: "FLIPKART_FBF", courierPartner: "Ekart Logistics" });
    assert.ok(slots.includes("FBF_BOX_LABEL"));
    assert.ok(!slots.includes("SHIPPING_LABEL"));
  });
  it("other couriers take neither", () => {
    for (const courier of ["OM Logistics", "Pickrr", "Local"]) {
      const slots = shown({ channel: "BLINKIT", courierPartner: courier });
      assert.ok(!slots.includes("SHIPPING_LABEL") && !slots.includes("FBF_BOX_LABEL"), courier);
    }
  });
  it("a blank courier: Amazon counts as Amazon ATS, anything else waits for a courier", () => {
    assert.equal(courierLabelSlotFor({ channel: "AMAZON_VC", courierPartner: null }), "SHIPPING_LABEL");
    assert.equal(courierLabelSlotFor({ channel: "FLIPKART_FBF", courierPartner: "" }), null);
  });
  it("the Flipkart box label is handed to the main app and keeps its own doc type", () => {
    assert.equal(slotConfig("FBF_BOX_LABEL")!.storage, "main-app");
    assert.equal(slotConfig("FBF_BOX_LABEL")!.docTypes[0], "FBF_BOX_LABEL");
    assert.equal(slotForDocType("FBF_BOX_LABEL"), "FBF_BOX_LABEL");
    assert.equal(slotForDocType("SHIPPING_LABEL"), "SHIPPING_LABEL");
  });
});
