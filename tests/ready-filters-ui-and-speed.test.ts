/**
 * Turn 3: Ready to Pickup quick dates, cleaner tables, and the speed guards.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { getDeskDateConfig } from "../src/components/toolbar/FilterToolbar";

describe("Quick date pills", () => {
  it("Ready to Pickup: Not booked yet, Missed pickup, Today, Tomorrow, All dates last (by planned pickup date)", () => {
    const cfg = getDeskDateConfig("booking");
    assert.deepEqual(cfg.pills.map((p) => p.label), ["Not booked yet", "Missed pickup", "Today", "Tomorrow", "All dates"]);
    assert.equal(cfg.basis, "planned pickup date");
  });

  it("No desk offers 'This week' any more; the others keep Yesterday / Today / Tomorrow / overdue", () => {
    for (const [view, appt] of [["upcoming"], ["booking"], ["appointment", "no_slip"], ["appointment", "booked"], ["kanban"], ["timeline"]] as const) {
      const ids = getDeskDateConfig(view as any, (appt || "no_slip") as any).pills.map((p) => p.id);
      assert.ok(!ids.includes("week" as any), `${view} has no This week`);
      if (view === "upcoming") assert.deepEqual(ids, ["overdue", "yesterday", "today", "tomorrow", "unplanned", "ro_expired", "all"]);
      else if (view !== "booking") assert.deepEqual(ids, ["yesterday", "today", "tomorrow", "overdue", "all"]);
    }
  });

  it("switching desks drops a quick date the new desk does not offer", () => {
    const page = fs.readFileSync("src/app/page.tsx", "utf8");
    assert.ok(page.includes("cfg.pills.some((p) => p.id === q) ? q : \"all\""));
  });
});

describe("Tables", () => {
  it("row dividers are dark and the zebra is neutral", () => {
    const css = fs.readFileSync("src/app/globals.css", "utf8");
    assert.ok(css.includes(".ui-td { @apply border-b border-slate-400/80"));
    assert.ok(!css.includes("rgba(238, 242, 255, 0.5)"), "old indigo zebra gone");
  });
});

describe("Speed", () => {
  it("stats: no unused metric counts by default, desk totals from the platform groups, cached warehouses", () => {
    const stats = fs.readFileSync("src/app/api/dashboard/stats/route.ts", "utf8");
    assert.ok(stats.includes('const wantMetrics = req.nextUrl.searchParams.get("metrics") === "1"'));
    assert.ok(stats.includes("const bookingCount = sumGroups(bookingGroups)"));
    assert.ok(stats.includes("getCachedWarehouses(warehouseScope)"));
    assert.ok(!/db\.consignmentOrder\.count\(\{\s*where: bookingWhere/.test(stats), "no separate booking count query");
  });

  it("list: enrichment lookups run in parallel", () => {
    const list = fs.readFileSync("src/app/api/orders/route.ts", "utf8");
    assert.ok(list.includes("const [notesMap, plansMap, dispatchHistory, dispatchAudits, approvalsMap] = await Promise.all(["));
  });

  it("browser: stale requests are cancelled, polls never stack, search is debounced, polling is 10s / 30s", () => {
    const page = fs.readFileSync("src/app/page.tsx", "utf8");
    assert.ok(page.includes("signal: controller.signal"));
    assert.ok(page.includes("if (isBackground && ordersAbort.current) return;"));
    assert.ok(page.includes("search: debouncedSearch"));
    assert.ok(page.includes("}, 10000);") && !page.includes("}, 4000);"));
    assert.ok(page.includes("if (tick % 3 === 0) fetchStats();"));
  });
});
