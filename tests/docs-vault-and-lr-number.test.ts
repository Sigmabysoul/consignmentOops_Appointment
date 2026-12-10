/**
 * Docs Vault (limited logistics view of the vault) and LR number visibility (pure, no DB).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { lrNumberOf } from "../src/lib/lr-number";
import { VAULT_DOC_TYPES, docKindLabel, isVaultDocType } from "../src/lib/docs-vault";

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

describe("Documents & RO Vault (one vault with the main app, read-only here)", () => {
  it("lists every document kind, not only the logistics ones", () => {
    for (const t of ["INVOICE", "SHIPPING_LABEL", "APPOINTMENT_SLIP", "EWAY_BILL", "DOCKET", "POD", "RO_PO", "PACKAGING_SLIP", "PRODUCT_LABEL", "GRN_REPORT"]) {
      assert.ok(isVaultDocType(t), t);
    }
    for (const t of ["", null]) assert.ok(!isVaultDocType(t as any), String(t));
    assert.ok(!VAULT_DOC_TYPES.includes("RO_PO")); // still the upload slots only
    assert.equal(docKindLabel("RO_PO"), "RO / PO");
    assert.equal(docKindLabel("GRN"), "GRN report");
    assert.equal(docKindLabel("TAX_INVOICE"), "Tax invoice");
    assert.equal(docKindLabel("SOMETHING_NEW"), "Something new");
  });

  it("has its own page in the sidebar (not a desk view)", () => {
    const nav = read("src/components/shell/nav-config.ts");
    assert.match(nav, /target: \{ href: "\/documents" \}/);
    assert.ok(!/view: "vault"/.test(nav));
    assert.ok(fs.existsSync(path.join(__dirname, "..", "src/app/documents/page.tsx")));
  });

  it("tree and file routes check the session, logistics access and platform scope", () => {
    const tree = read("src/lib/server/docs-vault-tree.ts");
    assert.match(tree, /channelScopeWhere\(user\)/);
    assert.doesNotMatch(tree, /docType: \{ in: VAULT_DOC_TYPES \}/);
    // unlinked files are scoped by their own platform and filed with their RO's order
    assert.match(tree, /orderId: null, roPoNumber: \{ not: null \}, channel: \{ in: platformScope\.in/);
    assert.match(tree, /lrNumberOf\(o\)/);
    const list = read("src/app/api/vault/route.ts");
    assert.match(list, /isLogisticsAuthorized/);
    const file = read("src/app/api/vault/[docId]/route.ts");
    assert.match(file, /isLogisticsAuthorized/);
    assert.match(file, /isVaultDocType\(doc\.docType\)/);
    assert.match(file, /canSeeOrder\(user, platform\)/);
    // Only the main app's own paths are fetched on the user's behalf, never an arbitrary URL
    assert.match(file, /!doc\.fileUrl\.startsWith\("\/"\) \|\| doc\.fileUrl\.startsWith\("\/\/"\)/);
  });

  it("the page is read-only (no upload, delete, copy/paste or archive)", () => {
    const page = read("src/app/documents/page.tsx");
    for (const forbidden of ["method: \"POST\"", "DELETE_FILE", "COPY_PASTE", "ARCHIVE_OLD", "type=\"file\""]) {
      assert.ok(!page.includes(forbidden), forbidden);
    }
  });
});
