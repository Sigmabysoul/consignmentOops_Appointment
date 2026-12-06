/**
 * OM Logistics bills the higher of actual weight and volumetric weight (10.2 kg per CFT).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateOmDeliveryCost, omChargeableWeight, CBM_PER_CFT, DEFAULT_OM_CONFIG } from "../src/modules/pricing/om-logistics";

const base = { state: "Maharashtra", mode: "surface" as const, appointmentDelivery: false, rovCover: "none" as const };

describe("OM volumetric weight", () => {
  it("default is 10.2 kg per CFT (≈360.2 kg per CBM)", () => {
    assert.equal(DEFAULT_OM_CONFIG.volumetricKgPerCft, 10.2);
    assert.equal(omChargeableWeight(1, 1, 10.2).volumetricKg, 360.21);
  });
  it("bills volumetric when it is higher (bulky, light cartons)", () => {
    // 0.899 CBM, 113.37 kg actual → 0.899 / 0.0283168 × 10.2 = 323.83 kg billed
    const r = calculateOmDeliveryCost({ ...base, weightKg: 113.37, volumeCbm: 0.899 });
    assert.ok(r.success);
    if (!r.success) return;
    assert.equal(r.weightBasis, "volumetric");
    assert.equal(r.actualWeightKg, 113.37);
    assert.equal(r.weightKg, Number(((0.899 / CBM_PER_CFT) * 10.2).toFixed(2)));
    assert.equal(r.freight, Number((r.ratePerKg! * r.weightKg).toFixed(2)));
    assert.match(r.lineItems[0].note, /volumetric/);
    // per kg of goods actually shipped
    assert.equal(r.costPerKg, Number((r.totalAmount / 113.37).toFixed(2)));
  });
  it("bills actual when it is higher (dense cartons)", () => {
    const r = calculateOmDeliveryCost({ ...base, weightKg: 200, volumeCbm: 0.1 });
    assert.ok(r.success && r.weightBasis === "actual" && r.weightKg === 200);
  });
  it("volumetric weight can push the order into the heavy slab", () => {
    const r = calculateOmDeliveryCost({ ...base, weightKg: 100, volumeCbm: 1 });
    assert.ok(r.success);
    if (!r.success) return;
    assert.equal(r.weightKg, 360.21);
    assert.equal(r.fuel, 0, "heavy slab (>250 kg) is all-inclusive");
    assert.equal(r.cn, 0);
  });
  it("unknown volume or factor 0 = actual weight only", () => {
    const a = calculateOmDeliveryCost({ ...base, weightKg: 50 });
    assert.ok(a.success && a.weightKg === 50);
    const b = calculateOmDeliveryCost({ ...base, weightKg: 50, volumeCbm: 1 }, { customConfig: { ...DEFAULT_OM_CONFIG, volumetricKgPerCft: 0 } });
    assert.ok(b.success && b.weightKg === 50);
  });
  it("older saved presets without the field still use 10.2", () => {
    const { volumetricKgPerCft, ...old } = DEFAULT_OM_CONFIG;
    const r = calculateOmDeliveryCost({ ...base, weightKg: 100, volumeCbm: 1 }, { customConfig: old as any });
    assert.ok(r.success && r.weightKg === 360.21);
  });
});
