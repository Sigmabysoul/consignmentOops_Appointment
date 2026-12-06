/**
 * Panel redesign: sidebar navigation (which page is active, senior-only Approvals, desk URLs) and
 * the dashboard as the home page. Pure tests (no database).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NAV, findActiveKey, findParent, targetHref, visibleNav } from "../src/components/shell/nav-config";
import { parseUrlViewState, buildUrlViewSearch, DEFAULT_VIEW } from "../src/lib/url-view-state";

describe("Sidebar", () => {
  it("highlights the most specific page", () => {
    assert.equal(findActiveKey({ path: "/", view: "dashboard" }), "dashboard");
    assert.equal(findActiveKey({ path: "/", view: "booking", date: "all" }), "booking");
    assert.equal(findActiveKey({ path: "/", view: "booking", date: "overdue" }), "booking-missed");
    assert.equal(findActiveKey({ path: "/", view: "booking", date: "today" }), "booking");
    assert.equal(findActiveKey({ path: "/", view: "appointment", appt: "booked" }), "appt-booked");
    assert.equal(findActiveKey({ path: "/", view: "appointment" }), "appt-no-slip");
    assert.equal(findActiveKey({ path: "/documents" }), "documents");
    assert.equal(findActiveKey({ path: "/approvals" }), "approvals");
  });
  it("opens the section holding the active page", () => {
    assert.equal(findParent("booking-missed")?.key, "orders");
    assert.equal(findParent("kanban")?.key, "tracking");
    assert.equal(findParent("dashboard"), null);
  });
  it("shows Approvals to the senior only", () => {
    const keys = (items: typeof NAV) => items.map((i) => i.key);
    assert.ok(keys(visibleNav(true)).includes("approvals"));
    assert.ok(!keys(visibleNav(false)).includes("approvals"));
  });
  it("every desk page has a shareable URL", () => {
    assert.equal(targetHref({ view: "dashboard" }), "/");
    assert.equal(targetHref({ view: "booking", date: "overdue" }), "/?view=booking&date=overdue");
    assert.equal(targetHref({ view: "appointment", appt: "pod_pending" }), "/?view=appointment&appt=pod_pending");
    assert.equal(targetHref({ view: "appointment", appt: "no_slip" }), "/?view=appointment");
    assert.equal(targetHref({ href: "/documents" }), "/documents");
    // and those URLs open the same screen
    const s = parseUrlViewState("view=booking&date=overdue");
    assert.equal(s.view, "booking");
    assert.equal(s.date, "overdue");
  });
});

describe("Dashboard is the home page", () => {
  it("'/' opens the dashboard; old ?view=booking links still work", () => {
    assert.equal(DEFAULT_VIEW, "dashboard");
    assert.equal(parseUrlViewState("").view, undefined);
    assert.equal(parseUrlViewState("view=booking").view, "booking");
    assert.equal(buildUrlViewSearch({ view: "dashboard" }), "");
  });
  it("the page uses the panel shell, not the old header", () => {
    const page = fs.readFileSync(path.join(__dirname, "../src/app/page.tsx"), "utf8");
    assert.match(page, /<AppShell/);
    assert.match(page, /<DashboardView/);
    assert.ok(!page.includes("AppHeader"));
    for (const p of ["documents", "approvals"]) {
      const src = fs.readFileSync(path.join(__dirname, `../src/app/${p}/page.tsx`), "utf8");
      assert.match(src, /<AppShell/, `${p} page sits in the shell`);
    }
  });
});
