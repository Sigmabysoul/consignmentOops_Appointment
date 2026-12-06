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

describe("Appointment booked does not need a slip", () => {
  it("a date alone, or a slip alone, counts as booked", async () => {
    const { isAppointmentBooked, APPOINTMENT_NO_SLIP_CONDITION, APPOINTMENT_HAS_SLIP_CONDITION } = await import("../src/lib/order-filters");
    assert.equal(isAppointmentBooked({ appointmentDate: "2026-12-14T00:00:00.000Z", documents: [] }), true);
    assert.equal(isAppointmentBooked({ appointmentDate: null, documents: [{ docType: "APPOINTMENT_SLIP" }] }), true);
    assert.equal(isAppointmentBooked({ appointmentDate: null, documents: [] }), false);
    // Not booked = no date AND no slip; booked = date OR slip
    const notBooked = JSON.stringify(APPOINTMENT_NO_SLIP_CONDITION);
    assert.match(notBooked, /"appointmentDate":null/);
    const booked = JSON.stringify(APPOINTMENT_HAS_SLIP_CONDITION);
    assert.match(booked, /"OR":\[\{"appointmentDate":\{"not":null\}\}/);
  });
  it("the list is called Not booked everywhere", () => {
    for (const f of ["src/components/shell/nav-config.ts", "src/app/page.tsx", "src/components/dashboard/DashboardView.tsx", "src/components/appointment/AppointmentView.tsx"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      assert.ok(!/no slip"/i.test(src) && !src.includes("no appointment slip\""), `${f} still says "no slip"`);
    }
  });
});
