/** Flipkart pickup sheet page: matching and the changes shown for approval (pure, no DB). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildPickupSheetProposals,
  ekartChildLabels,
  matchPickupSheetCid,
  pickupSheetChanges,
  pickupSheetWarnings,
  type PickupSheetOrderSnapshot,
  type PickupSheetRow,
} from "../src/lib/flipkart-pickup-sheet";
import { NAV } from "../src/components/shell/nav-config";

const order = (o: Partial<PickupSheetOrderSnapshot>): PickupSheetOrderSnapshot => ({
  id: "o1", roPoNumber: "205280772", channel: "FLIPKART_FBF", status: "Packed",
  courierPartner: null, trackingId: null, boxCount: 3, labelCount: 0, ...o,
});
const row = (r: Partial<PickupSheetRow>): PickupSheetRow => ({
  cid: "205280772", lr: "7005676085", boxes: 3, readings: 4, lrAgreement: 4,
  uncertainLrDigits: [], uncertainCidDigits: [], ...r,
});

describe("Flipkart pickup sheet approvals", () => {
  it("matches CIDs exactly, else a single near miss as fuzzy", () => {
    const orders = [{ roPoNumber: "205271749" }, { roPoNumber: "fk_mp_205280772" }, { roPoNumber: "205272212" }];
    assert.deepEqual(matchPickupSheetCid("205280772", orders), { kind: "exact", order: orders[1] });
    assert.deepEqual(matchPickupSheetCid("205271743", orders), { kind: "fuzzy", order: orders[0] });
    assert.equal(matchPickupSheetCid("999999999", orders).kind, "none");
  });

  it("overwrites any courier and LR: every change is listed", () => {
    const changes = pickupSheetChanges(order({ courierPartner: "Delhivery One", trackingId: "1111111111", labelCount: 2 }), "7005676085", 3);
    assert.deepEqual(changes.map((c) => [c.field, c.from, c.to]), [
      ["courierPartner", "Delhivery One", "Ekart"],
      ["trackingId", "1111111111", "7005676085"],
      ["childLabels", "2 labels", "3 labels: 70056760850001 … 70056760850003"],
    ]);
    assert.deepEqual(ekartChildLabels("7005676085", 2), ["70056760850001", "70056760850002"]);
  });

  it("an order already on Ekart with this LR and its labels needs no change", () => {
    assert.deepEqual(pickupSheetChanges(order({ courierPartner: "Ekart", trackingId: "7005676085", labelCount: 3 }), "7005676085", 3), []);
  });

  it("warns before replacing saved data and on box mismatches", () => {
    const [p] = buildPickupSheetProposals([row({ boxes: 4 })], [order({ courierPartner: "Delhivery One", trackingId: "1111111111" })]);
    const w = pickupSheetWarnings(p, p.lr).join(" | ");
    assert.match(w, /Replaces the saved master AWB 1111111111/);
    assert.match(w, /Replaces the courier Delhivery One/);
    assert.match(w, /Sheet says 4 boxes, order has 3/);
  });

  it("blocks unmatched CIDs, unreadable LRs and a second row for the same order", () => {
    const ps = buildPickupSheetProposals(
      [row({}), row({ cid: "205280772", lr: "7005676999" }), row({ cid: "111111111" }), row({ cid: "205271749", lr: "12" })],
      [order({}), order({ id: "o2", roPoNumber: "205271749" })]
    );
    assert.equal(ps[0].blocked, null);
    assert.match(ps[1].blocked || "", /Same order as CID 205280772/);
    assert.match(ps[2].blocked || "", /No open Flipkart order/);
    assert.match(ps[3].blocked || "", /LR could not be read/);
  });

  it("has its own sidebar page; rate presets left the sidebar; In Transit section label", () => {
    const item = NAV.find((i) => i.key === "flipkart-pickup-sheet");
    assert.equal(item?.target?.href, "/flipkart-pickup-sheet");
    assert.equal(NAV.find((i) => i.key === "presets"), undefined);
    assert.equal(NAV.find((i) => i.key === "appointments")?.label, "In Transit");
    const topbar = fs.readFileSync(path.join(__dirname, "../src/components/shell/Topbar.tsx"), "utf8");
    assert.match(topbar, /OM Logistics rate presets/);
  });
});
