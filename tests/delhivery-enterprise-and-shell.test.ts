/**
 * Delhivery Enterprise (formerly Shiprocket Cargo; Pickrr is separate), Master AWB in the tracking views,
 * the single-platform switcher and hover-to-open sidebar sections (pure, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeCourierName, getAllowedCouriersForChannel } from "../src/lib/courier-defaults";
import { lrnBesideMasterAwb, masterAwbOf } from "../src/lib/lr-number";
import { platformsForUser } from "../src/components/shell/platforms";
import { SHIPROCKET_COURIER_NAME } from "../src/lib/shiprocket-types";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const desk = (...channels: string[]) => ({ permissions: channels.map((channel) => ({ channel, actions: ["order.view", "logistics.desk"] })) });

describe("Delhivery Enterprise", () => {
  it("is the courier name for Shiprocket Cargo bookings, in every old spelling", () => {
    assert.equal(SHIPROCKET_COURIER_NAME, "Delhivery Enterprise");
    for (const old of ["Shiprocket", "shiprocket cargo", "Shiprocket Delhivery", "delhivery-enterprise"]) {
      assert.equal(normalizeCourierName(old), "Delhivery Enterprise", old);
    }
    // Pickrr is its own courier (Ekart-style master-N child labels), not Delhivery Enterprise
    for (const p of ["PICKRR", "Pickrr Technologies", "pickrr"]) assert.equal(normalizeCourierName(p), "Pickrr", p);
    assert.ok(getAllowedCouriersForChannel("BLINKIT_STO").includes("Pickrr"));
    // Plain Delhivery stays Delhivery One
    assert.equal(normalizeCourierName("Delhivery"), "Delhivery One");
    assert.ok(getAllowedCouriersForChannel("BLINKIT_STO").includes("Delhivery Enterprise"));
  });

  it("no operator-facing text says Shiprocket any more", () => {
    for (const f of [
      "src/components/shiprocket/ShiprocketBookingModal.tsx",
      "src/components/shiprocket/ShiprocketDrawerSection.tsx",
      "src/components/shiprocket/ShiprocketTrackingTag.tsx",
      "src/components/shiprocket/ShiprocketQuoteCard.tsx",
    ]) {
      assert.ok(!/(?<![A-Za-z_./-])Shiprocket(?![A-Za-z_])/.test(read(f)), f);
    }
  });
});

describe("Master AWB in the tracking views", () => {
  it("prefers the MAWB read off the label, then the Delhivery Enterprise waybill, then the first Delhivery AWB", () => {
    assert.equal(masterAwbOf({ trackingId: "314277853", customData: { masterAwb: "20894548476270" } }), "20894548476270");
    assert.equal(masterAwbOf({ trackingId: "314277853", customData: { shiprocket: { waybill: "39115910193793" } } }), "39115910193793");
    assert.equal(masterAwbOf({ trackingId: "3242", customData: { delhivery: { lrn: "3242", awbs: ["111222333444", "111222333455"] } } }), "111222333444");
    assert.equal(masterAwbOf({ trackingId: "8835261000368", customData: {} }), "8835261000368");
    assert.equal(masterAwbOf({ trackingId: null, customData: null }), null);
    // A cancelled booking's numbers are not shown
    assert.equal(masterAwbOf({ trackingId: "", customData: { shiprocket: { waybill: "39115910193793", cancelled: true } } }), null);
  });

  it("shows the LRN beside it only when it is a different number", () => {
    assert.equal(lrnBesideMasterAwb({ trackingId: "314277853", customData: { masterAwb: "20894548476270" } }), "314277853");
    assert.equal(lrnBesideMasterAwb({ trackingId: "20894548476270", customData: { masterAwb: "20894548476270" } }), null);
  });

  it("both tracking views render it", () => {
    for (const f of ["src/components/views/KanbanView.tsx", "src/components/views/TimelineView.tsx"]) {
      const src = read(f);
      assert.ok(src.includes("masterAwbOf(order)") && src.includes("lrnBesideMasterAwb(order)"), f);
    }
  });
});

describe("Platform switcher", () => {
  it("lists only the user's platforms; one platform means no 'All channels' and no dropdown", () => {
    assert.deepEqual(platformsForUser(desk("BLINKIT_STO")).map((p) => p.code), ["BLINKIT_STO"]);
    assert.deepEqual(platformsForUser(desk("BLINKIT_STO", "SWIGGY")).map((p) => p.code), ["ALL", "SWIGGY", "BLINKIT_STO"]);
    assert.deepEqual(platformsForUser({ permissions: [] }), []);
    const top = read("src/components/shell/Topbar.tsx");
    assert.ok(top.includes("myPlatforms.length === 1") && top.includes("myPlatforms.length > 1") && top.includes("myPlatforms.map("));
  });
});

describe("Sidebar", () => {
  it("opens a section while hovered and closes it when the pointer leaves", () => {
    const src = read("src/components/shell/Sidebar.tsx");
    assert.ok(src.includes("onMouseEnter={() => setHoverSection(item.key)}"));
    assert.ok(src.includes("onMouseLeave={() => setHoverSection((k) => (k === item.key ? null : k))}"));
    // Hover adds a section, never closes the one above (that slid the hovered one away: flicker loop)
    assert.ok(src.includes("openSection === item.key || hoverSection === item.key"));
  });
});
