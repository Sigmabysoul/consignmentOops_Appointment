/** Dynamic tabs, search across tabs, appointment status dropdown + own statuses, Delivered story, logo (pure, no DB). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildOrderJourney, daysBetween, parseApptSubview, slugForStatus, validateStatusLabel } from "../src/lib/appointment-status";
import { locateOrder, isSameTab } from "../src/lib/order-location";
import { visibleRailItems } from "../src/components/shell/StatusRail";
import { parseUrlViewState } from "../src/lib/url-view-state";
import { appointmentSubviewCondition } from "../src/lib/order-filters";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("Dynamic tabs", () => {
  it("hides tabs with 0 orders, keeps the open one, 'All' and not-yet-loaded counts", () => {
    const items = [
      { key: "overdue", label: "Missed", count: 7 },
      { key: "tomorrow", label: "Tomorrow", count: 0 },
      { key: "unplanned", label: "No date", count: 0 },
      { key: "loading", label: "Loading", count: undefined },
      { key: "all", label: "All dates", count: 0, keep: true },
    ];
    assert.deepEqual(visibleRailItems(items, "unplanned").map((i) => i.key), ["overdue", "unplanned", "loading", "all"]);
  });
  it("the sidebar hides empty pages too", () => {
    assert.match(read("src/components/shell/Sidebar.tsx"), /countOf\(c\) !== 0/);
  });
});

describe("Appointment subviews", () => {
  it("accepts Delivered and the team's own statuses, nothing else", () => {
    assert.equal(parseApptSubview("delivered"), "delivered");
    assert.equal(parseApptSubview("custom:waiting-at-dock"), "custom:waiting-at-dock");
    assert.equal(parseApptSubview("custom:Bad Id!"), null);
    assert.equal(parseApptSubview("whatever"), null);
    assert.equal(parseUrlViewState("?view=appointment&appt=custom:hold-1").appt, "custom:hold-1");
    assert.equal(parseUrlViewState("?view=appointment&appt=delivered").appt, "delivered");
  });
  it("own-status names: slug, and no clash with built-in names", () => {
    assert.equal(slugForStatus("Waiting at Dock!"), "waiting-at-dock");
    assert.match(validateStatusLabel("RTO") || "", /built-in/);
    assert.match(validateStatusLabel("x") || "", /at least 2/);
    assert.equal(validateStatusLabel("Hold by warehouse"), null);
  });
  it("Not booked / booked leave out orders with an own status; Delivered is its own list", () => {
    const c = appointmentSubviewCondition("booked", ["o1"]) as any;
    assert.deepEqual(c.AND[1], { id: { notIn: ["o1"] } });
    assert.ok(JSON.stringify(appointmentSubviewCondition("delivered")).includes("Delivered"));
  });
});

describe("Change history (journey)", () => {
  const audits = [
    { fieldChanged: "appointmentDate", oldValue: "(none)", newValue: "2026-12-10T00:00:00.000Z", userName: "Ravi", timestamp: "2026-12-01T10:00:00Z" },
    { fieldChanged: "appointmentDate", oldValue: "2026-12-10T00:00:00.000Z", newValue: "2026-12-12T00:00:00.000Z", userName: "Asha", timestamp: "2026-12-05T10:00:00Z" },
    { fieldChanged: "appointmentDate", oldValue: "2026-12-12T00:00:00.000Z", newValue: "2026-12-12T00:00:00.000Z", userName: "Asha", timestamp: "2026-12-05T11:00:00Z" },
    { fieldChanged: "appointmentDate", oldValue: "2026-12-12T00:00:00.000Z", newValue: "2026-12-17T00:00:00.000Z", userName: "Asha", timestamp: "2026-12-08T10:00:00Z" },
    { action: "STATUS_CHANGE", fieldChanged: "status", oldValue: "In Transit", newValue: "Delivered", userName: "Ravi", timestamp: "2026-12-17T09:00:10Z" },
  ];
  const statuses = [{ fromStatus: "In Transit", toStatus: "Delivered", userName: "Ravi", timestamp: "2026-12-17T09:00:00Z" }];
  const j = buildOrderJourney(audits, statuses);
  it("counts appointment moves (not the first booking, not a same-day re-save)", () => {
    assert.equal(j.appointmentHistory.length, 3);
    assert.equal(j.appointmentReschedules, 2);
  });
  it("counts every change and who made them; a status move logged twice counts once", () => {
    assert.equal(j.totalChanges, 4);
    assert.deepEqual(j.people, [{ name: "Asha", count: 2 }, { name: "Ravi", count: 2 }]);
    assert.equal(j.fields[0].label, "Appointment date");
  });
  it("days on the road", () => {
    assert.equal(daysBetween("2026-12-01T00:00:00Z", "2026-12-04T00:00:00Z"), 3);
    assert.equal(daysBetween(null, "2026-12-04"), null);
  });
});

describe("Search across tabs", () => {
  const transit = { status: "In Transit", courierStatus: "In Transit", isDeleted: false, isArchived: false };
  it("says which tab an order is in", () => {
    assert.equal(locateOrder({ ...transit }).appt, "no_slip");
    assert.equal(locateOrder({ ...transit, appointmentDate: "2026-12-17" }).appt, "booked");
    assert.equal(locateOrder({ ...transit, courierStatus: "RTO" }).appt, "rto");
    assert.equal(locateOrder({ ...transit }, { id: "hold", label: "Hold" }).appt, "custom:hold");
    assert.equal(locateOrder({ ...transit, status: "Delivered", courierStatus: "Delivered" }).appt, "delivered");
    assert.equal(locateOrder({ status: "Draft" }).view, null);
  });
  it("only other tabs are pointed at", () => {
    const loc = locateOrder({ ...transit, appointmentDate: "2026-12-17" });
    assert.ok(isSameTab(loc, "appointment", "booked"));
    assert.ok(!isSameTab(loc, "appointment", "no_slip"));
  });
  it("the desk shows the matches with a jump", () => {
    const page = read("src/app/page.tsx");
    assert.match(page, /\/api\/orders\/locate\?search=/);
    assert.match(page, /Also found in other tabs/);
  });
});

describe("Delivered tab and logo", () => {
  it("Delivered has its own page, sidebar entry and count", () => {
    assert.match(read("src/app/page.tsx"), /<DeliveredView/);
    assert.match(read("src/components/shell/nav-config.ts"), /appt: "delivered"/);
    assert.match(read("src/app/api/dashboard/stats/route.ts"), /appointmentDeliveredCount/);
  });
  it("the app has a tab icon", () => {
    assert.ok(fs.existsSync(path.join(process.cwd(), "src/app/icon.svg")));
    assert.ok(fs.existsSync(path.join(process.cwd(), "src/app/favicon.ico")));
  });
});
