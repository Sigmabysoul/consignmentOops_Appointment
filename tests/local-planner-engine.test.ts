import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TOLERANCES,
  buildLoads,
  checkFit,
  loadWithBuffer,
  usableCapacity,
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
