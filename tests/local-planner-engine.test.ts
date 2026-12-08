import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { orderToPlannerInput } from "../src/lib/local-planner-orders";
import { summarizeCartons } from "../src/lib/dimension-helper";
import {
  DEFAULT_TOLERANCES,
  buildLoads,
  checkFit,
  loadWithBuffer,
  planStop,
  usableCapacity,
  buildStops,
  normalizeAddress,
  stopKeyForOrder,
  type WarehousePresetLite,
  validateAssignment,
  toBookingLoads,
  type Load,
  type PlannerOrderInput,
  type TruckOption,
} from "../src/modules/local-planner";

const trucks: TruckOption[] = [
  { truckId: "t10", name: "Small", capacityCbm: 10, ratePerTrip: 1000 },
  { truckId: "t20", name: "Large", capacityCbm: 20, ratePerTrip: 1800 },
];

const order = (
  orderId: string,
  cbm: number,
  boxes: PlannerOrderInput["boxes"] = [],
): PlannerOrderInput => ({ orderId, roPoNumber: `PO-${orderId}`, cbm, boxes });

describe("fit rule", () => {
  test("buffer and usable capacity use the defaults", () => {
    assert.equal(loadWithBuffer(10, DEFAULT_TOLERANCES), 11.5);
    assert.equal(usableCapacity(20, DEFAULT_TOLERANCES), 20.4);
  });

  test("fits comfortably, not tight", () => {
    const r = checkFit([17.391], 20, DEFAULT_TOLERANCES);
    assert.equal(r.fits, true);
    assert.equal(r.tight, false);
  });

  test("over capacity but inside allowance is fits + tight", () => {
    const r = checkFit([17.6], 20, DEFAULT_TOLERANCES);
    assert.equal(r.fits, true);
    assert.equal(r.tight, true);
    assert.equal(r.utilisationPct, 101.2);
  });

  test("beyond allowance does not fit", () => {
    assert.equal(checkFit([17.8], 20, DEFAULT_TOLERANCES).fits, false);
  });

  test("exact boundary fits and is tight", () => {
    const r = checkFit([20.4 / 1.15], 20, DEFAULT_TOLERANCES);
    assert.equal(r.fits, true);
    assert.equal(r.tight, true);
  });

  test("sums several orders and keeps full precision in loadedCbm", () => {
    const r = checkFit([5, 5], 20, DEFAULT_TOLERANCES);
    assert.equal(r.loadedCbm, 5 * 1.15 + 5 * 1.15);
    assert.equal(r.utilisationPct, 57.5);
  });
});

describe("buildLoads", () => {
  test("whole order when it fits some truck", () => {
    const r = buildLoads([order("a", 5)], trucks, DEFAULT_TOLERANCES);
    assert.deepEqual(r.loads, [{ loadId: "a", orderId: "a", cbm: 5, boxes: null }]);
    assert.deepEqual(r.splitOrderIds, []);
    assert.deepEqual(r.unplaceable, []);
  });

  test("oversize order splits into one load per box", () => {
    const r = buildLoads(
      [order("b", 30, [{ cbmPerBox: 1, count: 30 }])],
      trucks,
      DEFAULT_TOLERANCES,
    );
    assert.equal(r.loads.length, 30);
    assert.ok(r.loads.every((l) => l.boxes === 1 && l.cbm === 1 && l.orderId === "b"));
    assert.equal(r.loads[0].loadId, "b#1");
    assert.equal(r.loads[29].loadId, "b#30");
    assert.deepEqual(r.splitOrderIds, ["b"]);
  });

  test("a single box that fits no truck is unplaceable", () => {
    const r = buildLoads(
      [order("c", 25, [{ cbmPerBox: 25, count: 1 }])],
      trucks,
      DEFAULT_TOLERANCES,
    );
    assert.equal(r.loads.length, 0);
    assert.equal(r.unplaceable.length, 1);
    assert.equal(r.unplaceable[0].orderId, "c");
  });

  test("no trucks means every order is a whole load", () => {
    const r = buildLoads([order("d", 99, [{ cbmPerBox: 1, count: 99 }])], [], DEFAULT_TOLERANCES);
    assert.equal(r.loads.length, 1);
    assert.equal(r.loads[0].boxes, null);
    assert.deepEqual(r.splitOrderIds, []);
  });
});

describe("planStop", () => {
  const ace = (rate = 2200): TruckOption => ({ truckId: "ace", name: "Ace", capacityCbm: 6, ratePerTrip: rate });
  const ft14: TruckOption = { truckId: "14ft", name: "14ft", capacityCbm: 16, ratePerTrip: 4500 };
  const big: TruckOption = { truckId: "big", name: "Big", capacityCbm: 20, ratePerTrip: 4000 };

  test("one 14ft beats a mix when everything fits it", () => {
    const r = planStop([order("a", 5), order("b", 6), order("c", 2)], [ace(), ft14], DEFAULT_TOLERANCES);
    assert.ok(r.best);
    assert.equal(r.best.totalCost, 4500);
    assert.equal(r.best.method, "exact");
    assert.equal(r.best.vehicles.length, 1);
    assert.equal(r.best.vehicles[0].truckId, "14ft");
    assert.deepEqual(r.best.vehicles[0].loads.map((l) => l.cbm), [6, 5, 2]);
    assert.equal(r.reason, null);
  });

  test("exact search beats greedy", () => {
    const trucksAB = [ace(1500), big];
    const exact = planStop([order("a", 4)], trucksAB, DEFAULT_TOLERANCES);
    assert.equal(exact.best?.totalCost, 1500);
    assert.equal(exact.best?.method, "exact");
    const greedy = planStop([order("a", 4)], trucksAB, DEFAULT_TOLERANCES, { exactLoadLimit: 0 });
    assert.equal(greedy.best?.method, "greedy");
    assert.equal(greedy.best?.totalCost, 4000);
  });

  test("two orders of one stop share a vehicle when they fit together", () => {
    const r = planStop([order("a", 2), order("b", 3)], [ace(), ft14], DEFAULT_TOLERANCES);
    assert.ok(r.best);
    assert.equal(r.best.vehicles.length, 1);
    const ids = r.best.vehicles[0].loads.map((l) => l.orderId).sort();
    assert.deepEqual(ids, ["a", "b"]);
  });

  test("oversize order is split by boxes across vehicles", () => {
    const t = performance.now();
    const r = planStop(
      [order("x", 30, [{ cbmPerBox: 1, count: 30 }])],
      [{ truckId: "t16", name: "16cbm", capacityCbm: 16, ratePerTrip: 4000 }],
      DEFAULT_TOLERANCES,
    );
    assert.ok(performance.now() - t < 1000);
    assert.ok(r.best);
    const loads = r.best.vehicles.flatMap((v) => v.loads);
    assert.equal(loads.reduce((s, l) => s + (l.boxes ?? 0), 0), 30);
    assert.equal(new Set(loads.map((l) => l.loadId)).size, 30);
    assert.equal(loads.length, 30);
    assert.ok(loads.every((l) => l.orderId === "x"));
    assert.deepEqual(r.splitOrderIds, ["x"]);
    assert.equal(r.best.vehicles.length, 3);
    assert.ok(r.best.vehicles.every((v) => checkFit(v.loads.map((l) => l.cbm), 16, DEFAULT_TOLERANCES).fits));
  });

  test("no trucks gives no plan and a reason", () => {
    const r = planStop([order("a", 3)], [], DEFAULT_TOLERANCES);
    assert.equal(r.best, null);
    assert.match(r.reason ?? "", /no truck/i);
  });

  test("unplaceable orders pass through, the rest are planned", () => {
    const r = planStop(
      [order("a", 3), order("huge", 40, [{ cbmPerBox: 40, count: 1 }])],
      [ace(), ft14],
      DEFAULT_TOLERANCES,
    );
    assert.equal(r.best?.totalCost, 2200);
    assert.deepEqual(r.unplaceable.map((u) => u.orderId), ["huge"]);
    const only = planStop([order("huge", 40, [{ cbmPerBox: 40, count: 1 }])], [ace()], DEFAULT_TOLERANCES);
    assert.equal(only.best, null);
    assert.ok(only.reason);
  });

  test("25 small orders use the quick greedy plan, fast", () => {
    const orders = Array.from({ length: 25 }, (_, i) => order(`o${i}`, 0.5 + (i % 5) * 0.3));
    const t = performance.now();
    const r = planStop(orders, [ace(), ft14, big], DEFAULT_TOLERANCES);
    assert.ok(performance.now() - t < 1000);
    assert.equal(r.best?.method, "greedy");
    const placed = r.best!.vehicles.flatMap((v) => v.loads.map((l) => l.orderId));
    assert.equal(placed.length, 25);
    assert.equal(new Set(placed).size, 25);
  });

  test("20 mixed orders stay exact and fast", () => {
    const orders = Array.from({ length: 20 }, (_, i) => order(`o${i}`, 0.7 + ((i * 7) % 11) * 0.45));
    const t = performance.now();
    const r = planStop(orders, [ace(), ft14, big, { truckId: "t10", name: "10ft", capacityCbm: 10, ratePerTrip: 3000 }], DEFAULT_TOLERANCES);
    assert.ok(performance.now() - t < 1000, `took ${performance.now() - t}ms`);
    assert.equal(r.best?.method, "exact");
    assert.equal(r.best!.vehicles.flatMap((v) => v.loads).length, 20);
  });

  test("alternatives are distinct mixes, never cheaper than best", () => {
    const r = planStop([order("a", 5), order("b", 6), order("c", 2)], [ace(), ft14, big], DEFAULT_TOLERANCES);
    assert.ok(r.best);
    assert.ok(r.alternatives.length <= 2);
    assert.ok(r.alternatives.length > 0);
    const key = (p: { vehicles: Array<{ truckId: string }> }) => p.vehicles.map((v) => v.truckId).sort().join(",");
    const keys = [r.best, ...r.alternatives].map(key);
    assert.equal(new Set(keys).size, keys.length);
    let prev = r.best.totalCost;
    for (const a of r.alternatives) {
      assert.ok(a.totalCost >= prev);
      prev = a.totalCost;
      assert.ok(a.vehicles.every((v) => v.loads.length > 0));
    }
  });

  test("equal cost prefers fewer vehicles", () => {
    const r = planStop(
      [order("a", 4), order("b", 4)],
      [ace(2000), { truckId: "m", name: "Mid", capacityCbm: 12, ratePerTrip: 4000 }],
      DEFAULT_TOLERANCES,
    );
    assert.equal(r.best?.totalCost, 4000);
    assert.equal(r.best?.vehicles.length, 1);
  });

  test("validateAssignment flags an overfull vehicle", () => {
    const loads = [
      { loadId: "a", orderId: "a", cbm: 10, boxes: null },
      { loadId: "b", orderId: "b", cbm: 5, boxes: null },
    ];
    const r = validateAssignment([{ truck: ft14, loads }], DEFAULT_TOLERANCES);
    assert.equal(r.ok, false);
    assert.match(r.problems[0], /14ft/);
    assert.equal(r.problems[0], "14ft is over capacity: 17.25 of 16.32 CBM");
    assert.equal(r.vehicles[0].loadedCbm, 17.25);
  });

  test("validateAssignment flags a load in two vehicles and passes a good plan", () => {
    const a = { loadId: "a", orderId: "a", cbm: 1, boxes: null };
    const dup = validateAssignment([{ truck: ft14, loads: [a] }, { truck: ace(), loads: [a] }], DEFAULT_TOLERANCES);
    assert.equal(dup.ok, false);
    assert.match(dup.problems.join(" "), /\ba\b.*more than one vehicle/);
    const ok = validateAssignment([{ truck: ft14, loads: [a] }], DEFAULT_TOLERANCES);
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.problems, []);
  });
});

describe("stops", () => {
  const p = (
    id: string,
    name: string,
    channel: string,
    address: string | null,
    code = id.toUpperCase(),
  ): WarehousePresetLite => ({ id, code, name, channel, city: null, address });
  const presets: WarehousePresetLite[] = [
    p("sw", "Swiggy Bhiwandi", "Swiggy", "Plot 12, Bhiwandi DC"),
    p("bl", "Blinkit Bhiwandi", "Blinkit", "plot 12 bhiwandi dc "),
    p("zp", "Zepto Pune", "Zepto", "Somewhere Else"),
    p("nb", "No Address", "Amazon", "  "),
  ];

  test("normalizeAddress lower-cases and collapses punctuation", () => {
    assert.equal(normalizeAddress("Plot 12, Bhiwandi DC"), "plot 12 bhiwandi dc");
    assert.equal(normalizeAddress(null), "");
    assert.equal(normalizeAddress(undefined), "");
  });

  test("same address merges channels into one stop; non-local ignored", () => {
    const stops = buildStops(presets, ["sw", "bl", "nb", "missing"]);
    assert.equal(stops.length, 2);
    const s = stops.find((x) => x.stopKey === "addr:plot 12 bhiwandi dc")!;
    assert.deepEqual(s.presetIds, ["bl", "sw"]);
    assert.deepEqual(s.channels, ["Blinkit", "Swiggy"]);
    assert.equal(s.label, "Blinkit Bhiwandi");
    assert.equal(s.address, "plot 12 bhiwandi dc ");
    assert.ok(!stops.some((x) => x.presetIds.includes("zp")));
  });

  test("blank address gets its own preset: stop, sorted by label", () => {
    const stops = buildStops(presets, ["sw", "bl", "nb"]);
    const nb = stops.find((x) => x.stopKey === "preset:nb")!;
    assert.equal(nb.address, null);
    assert.deepEqual(stops.map((x) => x.label), ["Blinkit Bhiwandi", "No Address"]);
  });

  test("stopKeyForOrder by clientId, then warehouseName, else null", () => {
    const stops = buildStops(presets, ["sw", "bl", "nb"]);
    assert.equal(stopKeyForOrder({ clientId: "sw" }, stops, presets), "addr:plot 12 bhiwandi dc");
    assert.equal(stopKeyForOrder({ warehouseName: "BLINKIT bhiwandi" }, stops, presets), "addr:plot 12 bhiwandi dc");
    assert.equal(stopKeyForOrder({ warehouseName: "sw" }, stops, presets), "addr:plot 12 bhiwandi dc");
    assert.equal(stopKeyForOrder({ warehouseName: "Nowhere" }, stops, presets), null);
    assert.equal(stopKeyForOrder({ clientId: "unknown", warehouseName: "No Address" }, stops, presets), "preset:nb");
  });

  test("non-local clientId does not fall back; ambiguous name is null", () => {
    const stops = buildStops(presets, ["sw", "bl"]);
    assert.equal(stopKeyForOrder({ clientId: "zp", warehouseName: "Swiggy Bhiwandi" }, stops, presets), null);
    const dup = [p("a", "Same", "X", "A1"), p("b", "Same", "Y", "B2")];
    assert.equal(stopKeyForOrder({ warehouseName: "same" }, buildStops(dup, ["a", "b"]), dup), null);
    assert.equal(stopKeyForOrder({}, stops, presets), null);
  });
});

describe("local planner: order to planner input (pure)", () => {
  const sized = (id: string, items: any[]) => ({ id, roPoNumber: `RO-${id}`, items });
  test("a fully sized order maps cbm and boxes", () => {
    const order = sized("o1", [
      { boxCount: 2, lengthCm: 50, widthCm: 40, heightCm: 30 },
      { boxCount: 1, lengthCm: 100, widthCm: 50, heightCm: 20 },
    ]);
    const input = orderToPlannerInput(order)!;
    assert.ok(input);
    assert.equal(input.orderId, "o1");
    assert.equal(input.roPoNumber, "RO-o1");
    assert.equal(input.cbm, summarizeCartons(order).totalCbm);
    assert.equal(input.cbm, 0.22);
    assert.equal(input.boxes.reduce((n, b) => n + b.count, 0), 3);
    assert.ok(Math.abs(input.boxes.reduce((n, b) => n + b.cbmPerBox * b.count, 0) - 0.22) < 1e-9);
  });
  test("a group missing a height gives null", () => {
    const order = sized("o2", [
      { boxCount: 2, lengthCm: 50, widthCm: 40, heightCm: 30 },
      { boxCount: 1, lengthCm: 100, widthCm: 50, heightCm: null },
    ]);
    assert.equal(orderToPlannerInput(order), null);
  });
  test("an order with no cartons gives null", () => {
    assert.equal(orderToPlannerInput(sized("o3", [])), null);
  });
});

describe("toBookingLoads", () => {
  test("whole loads become { orderId, boxes: null } with no boxGroups", () => {
    const loads: Load[] = [
      { loadId: "a", orderId: "a", cbm: 2, boxes: null },
      { loadId: "b", orderId: "b", cbm: 3, boxes: null },
    ];
    assert.deepEqual(toBookingLoads(loads), [
      { orderId: "a", boxes: null },
      { orderId: "b", boxes: null },
    ]);
  });
  test("box loads of one order merge into one entry grouped by exact CBM, never rounded", () => {
    const small = (0.5 * 0.4 * 0.3); // 0.06000000000000001 style float
    const odd = 0.123456789;
    const loads: Load[] = [
      { loadId: "x#1", orderId: "x", cbm: small, boxes: 1 },
      { loadId: "w", orderId: "w", cbm: 1, boxes: null },
      { loadId: "x#2", orderId: "x", cbm: odd, boxes: 1 },
      { loadId: "x#3", orderId: "x", cbm: small, boxes: 1 },
    ];
    const out = toBookingLoads(loads);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0], {
      orderId: "x",
      boxes: 3,
      boxGroups: [
        { cbmPerBox: small, count: 2 },
        { cbmPerBox: odd, count: 1 },
      ],
    });
    assert.deepEqual(out[1], { orderId: "w", boxes: null });
    assert.equal(out[0].boxGroups![0].cbmPerBox, small);
  });
  test("two split orders on one vehicle stay separate entries", () => {
    const loads: Load[] = [
      { loadId: "p#1", orderId: "p", cbm: 1, boxes: 1 },
      { loadId: "q#1", orderId: "q", cbm: 2, boxes: 1 },
      { loadId: "p#2", orderId: "p", cbm: 1, boxes: 1 },
    ];
    assert.deepEqual(toBookingLoads(loads), [
      { orderId: "p", boxes: 2, boxGroups: [{ cbmPerBox: 1, count: 2 }] },
      { orderId: "q", boxes: 1, boxGroups: [{ cbmPerBox: 2, count: 1 }] },
    ]);
  });
  test("a plan's split vehicle loads book as the server expects", () => {
    const result = planStop([order("big", 30, [{ cbmPerBox: 2.5, count: 12 }])], trucks, DEFAULT_TOLERANCES);
    assert.ok(result.best);
    const total = result.best!.vehicles
      .flatMap((v) => toBookingLoads(v.loads))
      .reduce((n, l) => n + (l.boxes ?? 0), 0);
    assert.equal(total, 12);
    for (const v of result.best!.vehicles) {
      for (const l of toBookingLoads(v.loads)) {
        assert.equal(l.boxes, l.boxGroups!.reduce((n, g) => n + g.count, 0));
      }
    }
  });
});
