/** Flipkart pickup sheet page: matching and the changes shown for approval (pure, no DB). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildPickupSheetProposals,
  cidFromText,
  mergePickupSheetReadings,
  parsePickupSheetText,
  ekartChildLabels,
  matchPickupSheetCid,
  pickupSheetChanges,
  pickupSheetWarnings,
  type PickupSheetOrderSnapshot,
  type PickupSheetRow,
} from "../src/lib/flipkart-pickup-sheet";
import { NAV } from "../src/components/shell/nav-config";
import { canUsePickupSheet, hasPickupSheetAuthority } from "../src/lib/permissions";
import { isAllowedAppointmentUser } from "../src/lib/auth";

// Lines as Tesseract reads the daily Flipkart/Ekart pickup sheet photo
const OCR = `
| 12/8/2026 MP_FBF THE BROTHERS &amp; CO. 700100 7005676085  fk_mp_205280772 1 30 10 2700
| 12/8/2026 MP_FBF THE BROTHERS &amp; CO. 700100 7005673117 | femp 205280675 3 60 60 18000
12/8/2026 MP_FBF THE BROTHERS Samp; CO. 700100 7005533585 @ fkmp 205234519 4 72 27.36 6480
700100 7005663723  fx_mp 205271743 3 41 60 12300
`;

describe("Flipkart pickup sheet reading", () => {
  it("pairs each LR with the CID after fk_mp_ and reads the box count", () => {
    assert.deepEqual(parsePickupSheetText(OCR), [
      { lr: "7005676085", cid: "205280772", boxes: 1 },
      { lr: "7005673117", cid: "205280675", boxes: 3 },
      { lr: "7005533585", cid: "205234519", boxes: 4 },
      { lr: "7005663723", cid: "205271743", boxes: 3 },
    ]);
    assert.deepEqual(parsePickupSheetText("700100 7005676085 205280772 1"), []);
  });

  it("cuts fk_mp_ off the CID in any spelling", () => {
    assert.equal(cidFromText("fk_mp_205280772"), "205280772");
    assert.equal(cidFromText("FK-MP 205280772"), "205280772");
  });

  it("votes digits across OCR passes and reports the digits they disagree on", () => {
    const rows = mergePickupSheetReadings([
      { lr: "7005663729", cid: "205271749", boxes: 3 },
      { lr: "7005663729", cid: "205271749", boxes: 3 },
      { lr: "7005663723", cid: "205271743", boxes: 3 },
      { lr: "7005667668", cid: "205271218", boxes: 1 },
    ]);
    assert.equal(rows.length, 2);
    const row = rows.find((r) => r.cid === "205271749")!;
    assert.equal(row.lr, "7005663729");
    assert.deepEqual(row.uncertainLrDigits, [9]);
    assert.deepEqual(row.uncertainCidDigits, [8]);
  });
});

describe("Flipkart pickup sheet access", () => {
  const desk = { permissions: [{ channel: "FLIPKART_FBF", actions: ["order.view", "logistics.desk"] }] };
  it("admins and the senior / junior logistics team may use it (and sign in) without a desk", () => {
    for (const perm of ["users.manage", "logistics.senior", "logistics.junior"]) {
      const u = { globalPermissions: [perm], permissions: [] };
      assert.ok(hasPickupSheetAuthority(u), perm);
      assert.ok(canUsePickupSheet(u), perm);
      assert.ok(isAllowedAppointmentUser(u), perm);
    }
  });
  it("desk users may use it on their platforms; others may not", () => {
    assert.ok(canUsePickupSheet(desk));
    assert.equal(hasPickupSheetAuthority(desk), false);
    assert.equal(canUsePickupSheet({ globalPermissions: ["print.documents"], permissions: [] }), false);
    assert.equal(isAllowedAppointmentUser({ globalPermissions: [], permissions: [] }), false);
  });
});

const order = (o: Partial<PickupSheetOrderSnapshot>): PickupSheetOrderSnapshot => ({
  id: "o1", roPoNumber: "205280772", channel: "FLIPKART_FBF", status: "Packed",
  courierPartner: null, trackingId: null, boxCount: 3, labelCount: 0, ...o,
});
const row = (r: Partial<PickupSheetRow>): PickupSheetRow => ({
  cid: "205280772", lr: "7005676085", boxes: 3, readings: 4, lrAgreement: 4,
  uncertainLrDigits: [], uncertainCidDigits: [], ...r,
});

describe("Flipkart pickup sheet approvals", () => {
  it("matches only the full, exact CID (= RO / PO): no near misses, nothing stripped", () => {
    const orders = [{ roPoNumber: "205271749" }, { roPoNumber: "205280772" }, { roPoNumber: "fk_mp_205272212" }];
    assert.deepEqual(matchPickupSheetCid("205280772", orders), { kind: "exact", order: orders[1] });
    assert.equal(matchPickupSheetCid("205271743", orders).kind, "none"); // one digit off: never matched
    assert.equal(matchPickupSheetCid("20527174", orders).kind, "none"); // clipped: never matched
    assert.equal(matchPickupSheetCid("205272212", orders).kind, "none"); // order number is not altered
    assert.equal(matchPickupSheetCid("999999999", orders).kind, "none");
  });

  it("a CID not in the app says so; one that exists elsewhere says why", () => {
    const ps = buildPickupSheetProposals(
      [row({ cid: "111111111" }), row({ cid: "222222222", lr: "7005676999" })],
      [order({})],
      new Map([["222222222", "Exists in the app but is already delivered / closed"]])
    );
    assert.equal(ps[0].blocked, "This order doesn't exist in the app");
    assert.equal(ps[0].order, null);
    assert.equal(ps[1].blocked, "Exists in the app but is already delivered / closed");
  });

  it("a CID the photo didn't show clearly is blocked, never guessed", () => {
    const [p] = buildPickupSheetProposals([row({ uncertainCidDigits: [8] })], [order({})]);
    assert.equal(p.order, null);
    assert.match(p.blocked || "", /CID not clear/);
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
    assert.equal(ps[2].blocked, "This order doesn't exist in the app");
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
