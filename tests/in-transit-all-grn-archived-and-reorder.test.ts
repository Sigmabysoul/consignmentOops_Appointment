/** In-Transit desk: All data / GRN / Archived tabs, read-only archived access, drag-reorder of the team's tabs (pure, no DB). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isRecordSubview, parseApptSubview, validateStatusLabel } from "../src/lib/appointment-status";
import { reorderMovableKeys } from "../src/components/shell/StatusRail";
import { parseUrlViewState } from "../src/lib/url-view-state";
import {
  APPOINTMENT_GRN_CONDITION,
  APPOINTMENT_ARCHIVED_VISIBILITY,
  appointmentSubviewCondition,
  isReadableInAppointmentApp,
  isVisibleInAppointmentApp,
} from "../src/lib/order-filters";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("New In-Transit tabs", () => {
  it("all / grn / archived are valid subviews and URL states", () => {
    for (const v of ["all", "grn", "archived"]) {
      assert.equal(parseApptSubview(v), v);
      assert.equal(parseUrlViewState(`?view=appointment&appt=${v}`).appt, v);
    }
  });
  it("GRN and Archived use the read-only record layout, All data the action rows", () => {
    assert.equal(isRecordSubview("delivered"), true);
    assert.equal(isRecordSubview("grn"), true);
    assert.equal(isRecordSubview("archived"), true);
    assert.equal(isRecordSubview("all"), false);
    assert.equal(isRecordSubview("custom:hold"), false);
  });
  it("All data adds no split on top of the in-transit conditions; GRN matches the main app's GRN Issue tab", () => {
    assert.deepEqual(appointmentSubviewCondition("all"), {});
    assert.equal(appointmentSubviewCondition("grn"), APPOINTMENT_GRN_CONDITION);
    assert.match(JSON.stringify(APPOINTMENT_GRN_CONDITION), /GRN Issue.*Shortage.*Damaged/);
  });
  it("Archived lists post-GRN archives only (not cancelled / rejected)", () => {
    const s = JSON.stringify(APPOINTMENT_ARCHIVED_VISIBILITY);
    assert.match(s, /"Archive"/);
    assert.doesNotMatch(s, /Cancelled|Rejected/);
  });
  it("the built-in names cannot be taken by a custom status", () => {
    for (const n of ["All data", "GRN", "Archived"]) assert.ok(validateStatusLabel(n));
  });
  it("the orders route and the stats route know the new tabs", () => {
    const route = read("src/app/api/orders/route.ts");
    assert.match(route, /apptView === "grn"/);
    assert.match(route, /apptView === "archived"/);
    assert.match(route, /apptView === "all"/);
    const stats = read("src/app/api/dashboard/stats/route.ts");
    assert.match(stats, /appointmentGrnCount/);
    assert.match(stats, /appointmentArchivedCount/);
  });
});

describe("Archived orders are readable, not editable", () => {
  const archived = { status: "Archive", isArchived: true, isDeleted: false };
  it("details / documents / POD may open them", () => {
    assert.equal(isVisibleInAppointmentApp(archived), false);
    assert.equal(isReadableInAppointmentApp(archived), true);
  });
  it("cancelled or deleted orders stay hidden", () => {
    assert.equal(isReadableInAppointmentApp({ status: "Cancelled", isArchived: true }), false);
    assert.equal(isReadableInAppointmentApp({ status: "Archive", isArchived: true, isDeleted: true }), false);
  });
});

describe("Drag-reorder of the team's own tabs", () => {
  const items = [
    { key: "no_slip", label: "Not booked" },
    { key: "custom:a", label: "A", movable: true },
    { key: "custom:b", label: "B", movable: true },
    { key: "custom:c", label: "C", movable: true, count: 0 },
    { key: "delivered", label: "Delivered" },
  ];
  it("moves down and up among movable tabs only", () => {
    assert.deepEqual(reorderMovableKeys(items, "custom:a", "custom:c"), ["custom:b", "custom:c", "custom:a"]);
    assert.deepEqual(reorderMovableKeys(items, "custom:c", "custom:a"), ["custom:c", "custom:a", "custom:b"]);
  });
  it("ignores built-in tabs and no-op drops", () => {
    assert.equal(reorderMovableKeys(items, "custom:a", "delivered"), null);
    assert.equal(reorderMovableKeys(items, "custom:a", "custom:a"), null);
  });
  it("is saved through PUT /api/appointment-statuses", () => {
    assert.match(read("src/app/api/appointment-statuses/route.ts"), /export async function PUT/);
    assert.match(read("src/app/page.tsx"), /method: "PUT"/);
  });
});
