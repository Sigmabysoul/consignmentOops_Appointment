/**
 * Docs Vault (limited logistics view of the vault) and LR number visibility (pure, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { lrNumberOf } from "../src/lib/lr-number";
import { VAULT_DOC_TYPES, isVaultDocType } from "../src/lib/docs-vault";
import { parseUrlViewState } from "../src/lib/url-view-state";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

describe("LR number", () => {
  it("is the Master AWB Number, falling back to an active Delhivery LRN", () => {
    assert.equal(lrNumberOf({ trackingId: " 12345 " }), "12345");
    assert.equal(lrNumberOf({ trackingId: "", customData: { delhivery: { lrn: "LR9" } } }), "LR9");
    assert.equal(lrNumberOf({ trackingId: null, customData: { delhivery: { lrn: "LR9", cancelled: true } } }), null);
    assert.equal(lrNumberOf({ trackingId: null, customData: {} }), null);
    assert.equal(lrNumberOf(null), null);
  });

  it("is shown as a column on the Ready to Pickup desk", () => {
    const src = read("src/components/booking/BookingView.tsx");
    assert.match(src, /LR No\./);
    assert.match(src, /lrNumberOf\(order\)/);
  });
});

describe("Docs Vault", () => {
  it("serves only logistics document kinds", () => {
    for (const t of ["INVOICE", "SHIPPING_LABEL", "APPOINTMENT_SLIP", "EWAY_BILL", "DOCKET", "POD"]) assert.ok(isVaultDocType(t), t);
    for (const t of ["RO_PO", "PACKAGING_SLIP", "PRODUCT_LABEL", "GRN_REPORT", "", null]) assert.ok(!isVaultDocType(t as any), String(t));
    assert.ok(!VAULT_DOC_TYPES.includes("RO_PO"));
  });

  it("list and file routes check the session, logistics access and platform scope", () => {
    const list = read("src/app/api/vault/route.ts");
    assert.match(list, /isLogisticsAuthorized/);
    assert.match(list, /channelScopeWhere\(user\)/);
    assert.match(list, /docType: \{ in: docTypes \}/);
    const file = read("src/app/api/vault/[docId]/route.ts");
    assert.match(file, /isLogisticsAuthorized/);
    assert.match(file, /isVaultDocType\(doc\.docType\)/);
    assert.match(file, /canSeeOrder\(user, doc\.order\.channel\)/);
    assert.match(file, /download/);
  });

  it("is a desk reachable by URL", () => {
    assert.equal(parseUrlViewState("?view=vault").view, "vault");
  });
});
