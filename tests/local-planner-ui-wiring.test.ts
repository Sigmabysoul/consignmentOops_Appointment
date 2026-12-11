/** Local planner UI wiring: static source checks (no DB, no browser). */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NAV } from "../src/components/shell/nav-config";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("Local planner navigation", () => {
  test("the nav item sits right after Documents & RO vault and opens /local-planner", () => {
    // Rate presets moved out of the sidebar into the top bar's Quick actions menu
    assert.equal(NAV.findIndex((i) => i.key === "presets"), -1);
    const docs = NAV.findIndex((i) => i.key === "documents");
    const local = NAV.findIndex((i) => i.key === "local-planner");
    assert.ok(docs >= 0);
    assert.equal(local, docs + 1);
    const item = NAV[local];
    assert.equal(item.target?.href, "/local-planner");
    assert.equal(item.label, "Local planner");
    assert.equal(item.icon, "truck");
    assert.equal(item.count, "localPlannerCount");
    assert.equal(item.hint, "Plan and book local trucks for mainly-local warehouses");
  });
  test("the sidebar knows the truck icon", () => {
    const src = read("src/components/shell/Sidebar.tsx");
    assert.match(src, /\btruck:\s*Truck\b/);
  });
});

describe("Local planner page and components", () => {
  test("the page sits in the shell", () => {
    const src = read("src/app/local-planner/page.tsx");
    assert.match(src, /<AppShell/);
    assert.match(src, /useShellData/);
  });
  test("the stop panel shows the Tight badge and re-checks edits with validateAssignment", () => {
    const src = read("src/components/local-planner/StopPlanPanel.tsx");
    assert.ok(src.includes("validateAssignment"));
    assert.match(src, /import [^;]*validateAssignment[^;]*from "@\/modules\/local-planner"/);
    const card = src + (fs.existsSync(path.join(__dirname, "../src/components/local-planner/VehicleCard.tsx")) ? read("src/components/local-planner/VehicleCard.tsx") : "");
    assert.ok(card.includes("Tight: overload / use cabin"));
  });
  test("a failed re-plan rolls the ticks back and keeps Book disabled", () => {
    const src = read("src/components/local-planner/StopPlanPanel.tsx");
    const canBook = src.match(/const canBook = ([^;]+);/);
    assert.ok(canBook, "canBook is defined");
    assert.match(canBook![1], /!planFailed/);
    assert.match(canBook![1], /check\.ok/);
    assert.match(src, /disabled=\{!canBook\}/);
    const onError = src.slice(src.indexOf("} catch (err: any) {"), src.indexOf("} finally {"));
    assert.match(onError, /setSelected\(planned\.current\)/);
    assert.match(onError, /setPlanFailed\(true\)/);
    assert.match(onError, /setError\(/);
  });
  test("manual edits warn that changing the ticks replaces them", () => {
    const src = read("src/components/local-planner/StopPlanPanel.tsx");
    assert.ok(src.includes("Changing the ticked orders replaces your manual changes with a fresh plan."));
  });
  test("booking sends loads built by toBookingLoads", () => {
    const src = read("src/components/local-planner/StopPlanPanel.tsx") + read("src/components/local-planner/BookTripDialog.tsx");
    assert.ok(src.includes("toBookingLoads"));
  });
  test("the settings dialog has the four tabs", () => {
    const src = read("src/components/local-planner/PlannerSettingsDialog.tsx");
    for (const label of ["Trucks", "Local warehouses", "Rates", "Tolerances"]) {
      assert.ok(src.includes(`"${label}"`), `tab ${label}`);
    }
    assert.ok(src.includes("buildStops"));
  });
  test("the trips list has the three tabs", () => {
    const src = read("src/components/local-planner/TripsList.tsx");
    for (const label of ["Upcoming", "Past", "Cancelled"]) assert.ok(src.includes(label), label);
  });
  test("other components exist", () => {
    for (const f of ["StopList", "BookTripDialog"]) {
      assert.ok(fs.existsSync(path.join(__dirname, `../src/components/local-planner/${f}.tsx`)), f);
    }
  });
});

describe("Booking desk trip tag", () => {
  test("rows on a trip show the Trip T-n chip linking to the planner", () => {
    const src = read("src/components/booking/BookingView.tsx");
    assert.ok(src.includes("localTrip"));
    assert.ok(src.includes("/local-planner"));
    assert.match(src, /Trip T-/);
  });
});
