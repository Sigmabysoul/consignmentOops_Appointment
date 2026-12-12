/** Box dimensions dialog: same sizes combined, each group shows its TOTAL weight (pure). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { toDisplayGroups } from "../src/components/booking/BoxDimensionCopyHelper";

const g = (id: string, boxCount: number, l: number, w: number, h: number, perBox: number) => ({
  id, key: `${l}x${w}x${h}`, boxCount, lengthCm: l, widthCm: w, heightCm: h,
  weightKg: perBox, weightPerBoxKg: perBox, totalWeightKg: Math.round(perBox * boxCount * 100) / 100,
  dimensionUnit: "cm", weightUnit: "kg",
});

describe("Box groups with total weight", () => {
  const rows = [
    g("a", 18, 69, 32, 42, 18.62),
    g("b", 2, 27, 27, 23, 3.28),
    g("c", 2, 27, 27, 23, 8.28),
    g("d", 90, 68, 34, 7, 1.16),
    g("e", 1, 46, 42, 30, 8.94),
    g("f", 1, 27, 27, 23, 2.27),
    g("h", 1, 46, 42, 30, 8.7),
  ];
  const out = toDisplayGroups(rows as any);
  it("combines rows of the same size, keeping first-seen order", () => {
    assert.deepEqual(out.map((o) => o.key), ["69x32x42", "27x27x23", "68x34x7", "46x42x30"]);
    assert.deepEqual(out.map((o) => o.boxCount), [18, 5, 90, 2]);
    assert.deepEqual(out.map((o) => o.mergedRows), [1, 3, 1, 2]);
  });
  it("each row's total is worked out first, then added", () => {
    assert.equal(out[0].weightKg, 335.16); // 18 × 18.62
    assert.equal(out[1].weightKg, 25.39); // 2×3.28 + 2×8.28 + 1×2.27
    assert.equal(out[3].weightKg, 17.64); // 8.94 + 8.70
  });
  it("the weight is unknown when any combined row has no weight", () => {
    const x = toDisplayGroups([g("a", 1, 10, 10, 10, 1), { ...g("b", 1, 10, 10, 10, 1), weightKg: null, weightPerBoxKg: null, totalWeightKg: null }] as any);
    assert.equal(x[0].weightKg, null);
  });
  it("copy string and copy row carry the total group weight", () => {
    const src = fs.readFileSync("src/components/booking/BoxDimensionCopyHelper.tsx", "utf8");
    assert.match(src, /`\$\{dimText\(group\)\} - \$\{wt\} kg`/);
    assert.match(src, /totalWtText\(group\)\}`;/);
    assert.match(src, /5\. Total wt/);
  });
});
