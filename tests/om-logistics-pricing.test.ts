import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  calculateOmDeliveryCost,
  ALL_STATES,
  getZoneForState,
  DEFAULT_OM_CONFIG,
  DEFAULT_OM_RATE_CARD,
  DEFAULT_ODA_MATRIX,
  getOdaCharge,
} from "../src/modules/pricing/om-logistics";
import {
  compareShippingCarriers,
  DEFAULT_CARRIER_PRESETS,
} from "../src/modules/pricing/multi-carrier/carrier-comparison-engine";
import {
  detectStateFromOrder,
  getOrderTotalWeightKg,
  getOrderInvoiceValue,
  getInitialLogisticsInput,
} from "../src/lib/order-logistics-autofill";

describe("OM Logistics Pure Pricing Module — Specification Verification", () => {
  describe("Worked Examples: one rate per kg (temporary ₹6.50) + 20% fuel + ₹100 CN", () => {
    test("Example 1: West, 250 kg -> Freight 1625, Fuel 325, CN 100, GST 369, Total ₹2,419", () => {
      const result = calculateOmDeliveryCost({
        state: "Maharashtra",
        weightKg: 250,
        mode: "surface",
        odaDistanceKm: 0,
        appointmentDelivery: false,
        rovCover: "none",
      });

      assert.strictEqual(result.success, true);
      if (!result.success) return;

      assert.strictEqual(result.zone, "West");
      assert.strictEqual(result.ratePerKg, 6.5);
      assert.strictEqual(result.freight, 1625);
      assert.strictEqual(result.fuel, 325);
      assert.strictEqual(result.cn, 100);
      assert.strictEqual(result.oda, 0);
      assert.strictEqual(result.appointment, 0);
      assert.strictEqual(result.subtotal, 2050);
      assert.strictEqual(result.gstAmount, 369);
      assert.strictEqual(result.totalAmount, 2419);
    });

    test("Example 2: West, 400 kg -> same rate above 250 kg, fuel and CN still charged: 2600 + 520 + 100 = 3220, Total ₹3,799.60", () => {
      const result = calculateOmDeliveryCost({
        state: "Gujarat",
        weightKg: 400,
        mode: "surface",
        odaDistanceKm: 0,
        appointmentDelivery: false,
        rovCover: "none",
      });

      assert.strictEqual(result.success, true);
      if (!result.success) return;

      assert.strictEqual(result.zone, "West");
      assert.strictEqual(result.ratePerKg, 6.5);
      assert.strictEqual(result.freight, 2600);
      assert.strictEqual(result.fuel, 520);
      assert.strictEqual(result.cn, 100);
      assert.strictEqual(result.subtotal, 3220);
      assert.strictEqual(result.gstAmount, 579.6);
      assert.strictEqual(result.totalAmount, 3799.6);
      assert.strictEqual(result.costPerKg, 9.5);
    });

    test("Example 3: every zone uses the same temporary rate and 20% fuel (Northeast 300 kg now priced)", () => {
      for (const state of ALL_STATES.filter((s) => getZoneForState(s))) {
        const r = calculateOmDeliveryCost({ state, weightKg: 300 });
        assert.strictEqual(r.success, true, state);
        if (!r.success) continue;
        assert.strictEqual(r.ratePerKg, 6.5, state);
        assert.strictEqual(r.fuel, 390, state);
        assert.strictEqual(r.cn, 100, state);
      }
    });

    test("Example 4: West, 400 kg, ODA at 120 km, appointment -> 3220 + 3450 + 750 = 7420, GST 1335.60, Total ₹8,755.60", () => {
      const result = calculateOmDeliveryCost({
        state: "Maharashtra",
        weightKg: 400,
        mode: "surface",
        odaDistanceKm: 120,
        appointmentDelivery: true,
        rovCover: "none",
      });

      assert.strictEqual(result.success, true);
      if (!result.success) return;

      assert.strictEqual(result.zone, "West");
      assert.strictEqual(result.freight, 2600);
      assert.strictEqual(result.fuel, 520);
      assert.strictEqual(result.cn, 100);
      assert.strictEqual(result.oda, 3450);
      assert.strictEqual(result.appointment, 750);
      assert.strictEqual(result.subtotal, 7420);
      assert.strictEqual(result.gstAmount, 1335.6);
      assert.strictEqual(result.totalAmount, 8755.6);
      assert.strictEqual(result.costPerKg, 21.89);
    });

    test("Example 5: ODA warehouse Jaipur J4, 200 kg -> ₹1,380 added automatically", () => {
      const result = calculateOmDeliveryCost({
        state: "Rajasthan",
        weightKg: 200,
        warehouseName: "Blinkit Jaipur J4 Feeder Warehouse",
      });
      assert.strictEqual(result.success, true);
      if (!result.success) return;
      assert.strictEqual(result.oda, 1380);
      assert.match(result.lineItems.find((l) => l.key === "oda")!.note, /Jaipur J4/);
      assert.strictEqual(result.subtotal, 1300 + 260 + 100 + 1380);

      // Whole words only: J40 is not J4; the operator can still tick or untick it.
      const j40 = calculateOmDeliveryCost({ state: "Rajasthan", weightKg: 200, warehouseName: "Jaipur J40" });
      assert.ok(j40.success && j40.oda === 0);
      const ticked = calculateOmDeliveryCost({ state: "Rajasthan", weightKg: 200, warehouseName: "Jaipur J40", odaWarehouse: true });
      assert.ok(ticked.success && ticked.oda === 1380);
      const unticked = calculateOmDeliveryCost({ state: "Rajasthan", weightKg: 200, warehouseName: "Jaipur J4", odaWarehouse: false });
      assert.ok(unticked.success && unticked.oda === 0);

      // Other warehouses come from the OM config list (Shipping Presets).
      const custom = calculateOmDeliveryCost(
        { state: "Rajasthan", weightKg: 200, warehouseName: "Instamart Jodhpur DS2" },
        { customConfig: { ...DEFAULT_OM_CONFIG, odaWarehouses: ["Jaipur J4", "jodhpur ds2"] } }
      );
      assert.ok(custom.success && custom.oda === 1380);
    });

    test("Example 6: optional hamali is added before GST", () => {
      const result = calculateOmDeliveryCost({ state: "Maharashtra", weightKg: 250, hamali: 300 });
      assert.strictEqual(result.success, true);
      if (!result.success) return;
      assert.strictEqual(result.hamali, 300);
      assert.strictEqual(result.subtotal, 2350);
      assert.strictEqual(result.gstAmount, 423);
      const none = calculateOmDeliveryCost({ state: "Maharashtra", weightKg: 250 });
      assert.ok(none.success && none.hamali === 0 && !none.lineItems.some((l) => l.key === "hamali"));
    });

    test("Example 7: West, 5000 kg -> one rate for every weight", () => {
      const result = calculateOmDeliveryCost({
        state: "Maharashtra",
        weightKg: 5000,
        mode: "surface",
      });

      assert.strictEqual(result.success, true);
      if (!result.success) return;
      assert.strictEqual(result.freight, 32500);
      assert.strictEqual(result.fuel, 6500);
      assert.strictEqual(result.cn, 100);
    });

    test("Example 8: Unmapped state -> Error: Destination not mapped, confirm zone with Om Logistics", () => {
      const result = calculateOmDeliveryCost({
        state: "Dadra & Nagar Haveli and Daman & Diu",
        weightKg: 200,
        mode: "surface",
      });

      assert.strictEqual(result.success, false);
      if (result.success) return;

      assert.strictEqual(
        result.error,
        "Destination not mapped, confirm zone with Om Logistics"
      );
    });
  });

  describe("Boundary Conditions and Additional Invariants", () => {
    test("Weight 0 or negative produces error", () => {
      const r0 = calculateOmDeliveryCost({ state: "Maharashtra", weightKg: 0 });
      assert.strictEqual(r0.success, false);
      if (!r0.success) {
        assert.match(r0.error, /Weight must be greater than 0/i);
      }

      const rNeg = calculateOmDeliveryCost({ state: "Maharashtra", weightKg: -5 });
      assert.strictEqual(rNeg.success, false);
      if (!rNeg.success) {
        assert.match(rNeg.error, /Weight must be greater than 0/i);
      }
    });

    test("ODA distance: exactly 40 km results in ODA = 0; 41 km triggers ODA lookup", () => {
      // 40 km -> no ODA
      const r40 = calculateOmDeliveryCost({
        state: "Karnataka",
        weightKg: 200,
        odaDistanceKm: 40,
      });
      assert.strictEqual(r40.success, true);
      if (!r40.success) return;
      assert.strictEqual(r40.oda, 0);

      // 41 km (weight 200kg falls in 1-350kg band, 41-100km distance band -> ₹1380)
      const r41 = calculateOmDeliveryCost({
        state: "Karnataka",
        weightKg: 200,
        odaDistanceKm: 41,
      });
      assert.strictEqual(r41.success, true);
      if (!r41.success) return;
      assert.strictEqual(r41.oda, 1380);
    });

    test("ODA outside matrix triggers error: distance > 350 km or weight > 5000 kg", () => {
      const rDist = calculateOmDeliveryCost({
        state: "Karnataka",
        weightKg: 200,
        odaDistanceKm: 351,
      });
      assert.strictEqual(rDist.success, false);
      if (!rDist.success) {
        assert.strictEqual(rDist.error, "ODA outside matrix, request a quote");
      }
    });

    test("ROV calculations and minimums: invoice ₹10,000 gives ₹100 shipper and ₹300 carrier", () => {
      // Shipper risk: 0.3% of 10,000 = 30 -> min ₹100 applied
      const rShipper = calculateOmDeliveryCost({
        state: "Delhi",
        weightKg: 200,
        rovCover: "shipper",
        invoiceValue: 10000,
      });
      assert.strictEqual(rShipper.success, true);
      if (!rShipper.success) return;
      assert.strictEqual(rShipper.rov, 100);

      // Carrier risk: 0.8% of 10,000 = 80 -> min ₹300 applied
      const rCarrier = calculateOmDeliveryCost({
        state: "Delhi",
        weightKg: 200,
        rovCover: "carrier",
        invoiceValue: 10000,
      });
      assert.strictEqual(rCarrier.success, true);
      if (!rCarrier.success) return;
      assert.strictEqual(rCarrier.rov, 300);

      // High invoice value: ₹100,000
      // Shipper: 0.3% of 100,000 = 300
      const rShipperHigh = calculateOmDeliveryCost({
        state: "Delhi",
        weightKg: 200,
        rovCover: "shipper",
        invoiceValue: 100000,
      });
      assert.strictEqual(rShipperHigh.success, true);
      if (!rShipperHigh.success) return;
      assert.strictEqual(rShipperHigh.rov, 300);

      // Carrier: 0.8% of 100,000 = 800
      const rCarrierHigh = calculateOmDeliveryCost({
        state: "Delhi",
        weightKg: 200,
        rovCover: "carrier",
        invoiceValue: 100000,
      });
      assert.strictEqual(rCarrierHigh.success, true);
      if (!rCarrierHigh.success) return;
      assert.strictEqual(rCarrierHigh.rov, 800);
    });

    test("Air Express: ₹135/kg, all-inclusive, no fuel and no CN for all zones", () => {
      const rAir = calculateOmDeliveryCost({
        state: "Assam (Guwahati)",
        weightKg: 100,
        mode: "air",
        appointmentDelivery: false,
      });
      assert.strictEqual(rAir.success, true);
      if (!rAir.success) return;
      assert.strictEqual(rAir.freight, 13500);
      assert.strictEqual(rAir.fuel, 0);
      assert.strictEqual(rAir.cn, 0);
      assert.strictEqual(rAir.subtotal, 13500);
      assert.strictEqual(rAir.gstAmount, 2430);
      assert.strictEqual(rAir.totalAmount, 15930);
    });

    test("Appointment delivery charge: flat ₹750 at any weight", () => {
      for (const weightKg of [50, 500, 1200]) {
        const r = calculateOmDeliveryCost({ state: "West Bengal (Other)", weightKg, appointmentDelivery: true });
        assert.strictEqual(r.success, true);
        if (!r.success) return;
        assert.strictEqual(r.appointment, 750, `${weightKg} kg`);
      }
    });
  });

  describe("Multi-Carrier Comparison Engine (Rule 1: Land Surface Only)", () => {
    test("Correctly generates comparisons for Land Surface Carriers (OM Surface, Delhivery One, Ekart, Amazon ATS)", () => {
      const comparison = compareShippingCarriers({
        state: "Maharashtra",
        weightKg: 400,
        mode: "surface",
        appointmentDelivery: true,
        odaDistanceKm: 0,
        rovCover: "none",
      });

      // 4 rate-card land carriers + Delhivery Enterprise (live quote only, no air express)
      assert.strictEqual(comparison.carriers.length, 5);
      assert.strictEqual(comparison.carriers.filter((c) => !c.liveQuoteOnly).length, 4);
      assert.strictEqual(comparison.carriers.some((c) => c.isAirExpress), false, "No air carriers allowed per Rule 1");
      assert.strictEqual(typeof comparison.lowestCostAmount, "number");
      assert.strictEqual(typeof comparison.omSurfaceTotal, "number");

      // OM Surface = Ex 2 + flat appointment (3220 + 750 = 3970, GST 714.60 -> 4684.60)
      const omSurface = comparison.carriers.find((c) => c.id === "om-surface");
      assert.ok(omSurface);
      assert.strictEqual(omSurface?.estimatedTotal, 4684.6);
    });

    test("Enforces channel-specific courier filtering per Rules 4, 5, 6", () => {
      // Amazon VC -> only Amazon ATS
      const amzComp = compareShippingCarriers(
        { state: "Maharashtra", weightKg: 100, mode: "surface" },
        { channel: "AMAZON_VC" }
      );
      assert.strictEqual(amzComp.carriers.length, 1);
      assert.strictEqual(amzComp.carriers[0].name, "Amazon ATS");

      // Flipkart FBF -> only Ekart
      const fkComp = compareShippingCarriers(
        { state: "Maharashtra", weightKg: 100, mode: "surface" },
        { channel: "FLIPKART_FBF" }
      );
      assert.strictEqual(fkComp.carriers.length, 1);
      assert.strictEqual(fkComp.carriers[0].name, "Ekart");

      // Swiggy -> only Delhivery One, OM Logistics and Delhivery Enterprise
      const swiggyComp = compareShippingCarriers(
        { state: "Maharashtra", weightKg: 100, mode: "surface" },
        { channel: "SWIGGY" }
      );
      assert.strictEqual(swiggyComp.carriers.length, 3);
      const names = swiggyComp.carriers.map((c) => c.name);
      assert.ok(names.includes("OM Logistics"));
      assert.ok(names.includes("Delhivery One"));
      assert.ok(names.includes("Delhivery Enterprise"));
    });
  });

  describe("Order Logistics Autofill", () => {
    test("detectStateFromOrder extracts state accurately from warehouseAddress or deliveredTo", () => {
      const mockOrder1 = {
        warehouseAddress: "Plot 45, Bhiwandi Logistics Park, Thane, Maharashtra - 421302",
        warehouseName: "Bhiwandi Hub",
      };
      assert.strictEqual(detectStateFromOrder(mockOrder1), "Maharashtra");

      const mockOrder2 = {
        warehouseAddress: "Whitefield Industrial Area, Bengaluru, Karnataka 560066",
        warehouseName: "BLR Warehouse",
      };
      assert.strictEqual(detectStateFromOrder(mockOrder2), "Karnataka");

      const mockOrder3 = {
        warehouseName: "Kolkata Central Hub",
        deliveredTo: "Salt Lake Sector V, Kolkata, West Bengal 700091",
      };
      assert.strictEqual(detectStateFromOrder(mockOrder3), "West Bengal (Kolkata)");
    });

    test("getOrderTotalWeightKg calculates total weight from box dimension groups", () => {
      const mockOrder = {
        boxDimensionGroups: [
          { boxCount: 10, weightKg: 15 },
          { boxCount: 5, weightKg: 20 },
        ],
      };
      // 10 * 15 + 5 * 20 = 150 + 100 = 250 kg
      assert.strictEqual(getOrderTotalWeightKg(mockOrder), 250);
    });

    test("getInitialLogisticsInput builds full initial logistics input", () => {
      const mockOrder = {
        warehouseAddress: "Narol, Ahmedabad, Gujarat 382405",
        boxDimensionGroups: [{ boxCount: 20, weightKg: 20 }],
        invoiceValue: 85000,
      };
      const initial = getInitialLogisticsInput(mockOrder as any);
      assert.strictEqual(initial.state, "Gujarat");
      assert.strictEqual(initial.weightKg, 400);
      assert.strictEqual(initial.invoiceValue, 85000);
      assert.strictEqual(initial.mode, "surface");
      assert.strictEqual(initial.appointmentDelivery, true);
    });
  });
});
