/**
 * Ready to Pickup quick actions: "Enter Master AWB" opens the drawer with the cursor in the Master
 * AWB field (Enter saves); "Upload document" (replacing Edit) opens the drawer's Documents tab.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";

describe("Ready to Pickup quick actions", () => {
  const booking = fs.readFileSync("src/components/booking/BookingView.tsx", "utf8");
  const drawer = fs.readFileSync("src/components/drawer/OrderDetailsDrawer.tsx", "utf8");
  const page = fs.readFileSync("src/app/page.tsx", "utf8");

  it("Enter Master AWB opens the drawer on the Master AWB field", () => {
    assert.ok(booking.includes('onClick={() => onOpenOrderDrawer(order, "masterAwb")}'));
    assert.ok(drawer.includes("ref={masterAwbRef}"));
    assert.ok(drawer.includes("el.focus({ preventScroll: true });") && drawer.includes("el.select();"));
    // the field sits inside the drawer form, so Enter submits (saves)
    const form = drawer.slice(drawer.indexOf("<form onSubmit={handleSave}"), drawer.indexOf("</form>"));
    assert.ok(form.includes("ref={masterAwbRef}") && form.includes('type="submit"'));
  });

  it("Edit is replaced by Upload document, which opens the Documents tab directly", () => {
    assert.ok(booking.includes('onClick={() => onOpenOrderDrawer(order, "documents")}'));
    // Short label (fits the screen); the tooltip names the Documents section
    assert.ok(booking.includes("<span>Upload</span>"));
    assert.ok(booking.includes("Open this order's Documents section to upload a file"));
    assert.ok(!booking.includes("<span>Edit</span>"));
    assert.ok(drawer.includes('initialFocus === "documents" ? "documents" : "edit"'));
  });

  it("each open re-mounts the drawer so the chosen target always applies", () => {
    assert.ok(page.includes("key={`${selectedDrawerOrder.id}:${drawerFocus.nonce}`}"));
    assert.ok(page.includes("onOpenOrderDrawer={(order, focus) => openDrawer(order, focus)}"));
  });
});
