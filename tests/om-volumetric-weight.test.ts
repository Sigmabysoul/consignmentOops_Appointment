/**
 * OM Logistics bills the higher of actual weight and volumetric weight
 * (6.2926 kg per CFT = the booking sheet's L × B × H cm ÷ 4500).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateOmDeliveryCost, omChargeableWeight, CBM_PER_CFT, DEFAULT_OM_CONFIG } from "../src/modules/pricing/om-logistics";
import { upgradeLegacyOmConfig } from "../src/lib/shipping-presets-storage";

const base = { state: "Maharashtra", mode: "surface" as const, appointmentDelivery: false, rovCover: "none" as const };

describe("OM volumetric weight", () => {
  it("default matches the sheet: 6.2926 kg per CFT (1 CBM = 222.22 kg = 1,000,000 cm³ ÷ 4500)", () => {
    assert.equal(DEFAULT_OM_CONFIG.volumetricKgPerCft, 6.2926);
    assert.equal(omChargeableWeight(1, 1, DEFAULT_OM_CONFIG.volumetricKgPerCft).volumetricKg, 222.22);
    // A 120 × 80 × 60 cm carton: sheet says 576,000 ÷ 4500 = 128 kg
    assert.equal(omChargeableWeight(1, 0.576, DEFAULT_OM_CONFIG.volumetricKgPerCft).volumetricKg, 128);
  });
  it("bills volumetric when it is higher (bulky, light cartons)", () => {
    // 0.899 CBM, 113.37 kg actual → 899,000 cm³ ÷ 4500 = 199.78 kg billed
    const r = calculateOmDeliveryCost({ ...base, weightKg: 113.37, volumeCbm: 0.899 });
    assert.ok(r.success);
    if (!r.success) return;
    assert.equal(r.weightBasis, "volumetric");
    assert.equal(r.actualWeightKg, 113.37);
    assert.equal(r.weightKg, Number(((0.899 / CBM_PER_CFT) * 6.2926).toFixed(2)));
    assert.equal(r.weightKg, 199.78);
    assert.equal(r.freight, Number((r.ratePerKg! * r.weightKg).toFixed(2)));
    assert.match(r.lineItems[0].note, /volumetric/);
    // per kg of goods actually shipped
    assert.equal(r.costPerKg, Number((r.totalAmount / 113.37).toFixed(2)));
  });
  it("bills actual when it is higher (dense cartons)", () => {
    const r = calculateOmDeliveryCost({ ...base, weightKg: 200, volumeCbm: 0.1 });
    assert.ok(r.success && r.weightBasis === "actual" && r.weightKg === 200);
  });
  it("heavy volumetric weight still pays fuel and CN (one rate for every weight)", () => {
    const r = calculateOmDeliveryCost({ ...base, weightKg: 100, volumeCbm: 2 });
    assert.ok(r.success);
    if (!r.success) return;
    assert.equal(r.weightKg, 444.44);
    assert.equal(r.fuel, Number((r.freight * 0.2).toFixed(2)));
    assert.equal(r.cn, 100);
  });
  it("unknown volume or factor 0 = actual weight only", () => {
    const a = calculateOmDeliveryCost({ ...base, weightKg: 50 });
    assert.ok(a.success && a.weightKg === 50);
    const b = calculateOmDeliveryCost({ ...base, weightKg: 50, volumeCbm: 1 }, { customConfig: { ...DEFAULT_OM_CONFIG, volumetricKgPerCft: 0 } });
    assert.ok(b.success && b.weightKg === 50);
  });
  it("older saved presets without the field use the sheet default", () => {
    const { volumetricKgPerCft, ...old } = DEFAULT_OM_CONFIG;
    const r = calculateOmDeliveryCost({ ...base, weightKg: 100, volumeCbm: 1 }, { customConfig: old as any });
    assert.ok(r.success && r.weightKg === 222.22);
  });
  it("saved presets still on the old 10.2 default move to 6.2926; an admin's own value is kept", () => {
    assert.equal(upgradeLegacyOmConfig({ ...DEFAULT_OM_CONFIG, volumetricKgPerCft: 10.2 }).volumetricKgPerCft, 6.2926);
    assert.equal(upgradeLegacyOmConfig({ ...DEFAULT_OM_CONFIG, volumetricKgPerCft: 8 }).volumetricKgPerCft, 8);
  });
});

describe("OM saved presets upgrade", () => {
  it("an untouched Aug 2026 slab card becomes the single-rate card; an edited card is kept", async () => {
    const { upgradeLegacyOmRateCard } = await import("../src/lib/shipping-presets-storage");
    const { LEGACY_OM_RATE_CARD_2026_08, DEFAULT_OM_RATE_CARD } = await import("../src/modules/pricing/om-logistics");
    assert.deepEqual(upgradeLegacyOmRateCard(JSON.parse(JSON.stringify(LEGACY_OM_RATE_CARD_2026_08))), DEFAULT_OM_RATE_CARD);
    const edited = JSON.parse(JSON.stringify(LEGACY_OM_RATE_CARD_2026_08));
    edited[0].ratePerKg = 7;
    assert.deepEqual(upgradeLegacyOmRateCard(edited), edited);
  });
  it("old appointment max(₹1,000, ₹1/kg) becomes flat ₹750; ODA list is filled in", () => {
    const old = upgradeLegacyOmConfig({ ...DEFAULT_OM_CONFIG, appointmentMinFee: 1000, appointmentPerKgFee: 1, odaWarehouses: undefined });
    assert.equal(old.appointmentMinFee, 750);
    assert.equal(old.appointmentPerKgFee, 0);
    assert.deepEqual(old.odaWarehouses, ["Jaipur J4"]);
  });
});
