import { describe, test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import {
  LOCAL_COURIER_NAME,
  isLocalCourier,
  requiresCarrierBooking,
  courierOptionLabel,
  getSelectableCouriersForChannel,
  getAllowedCouriersForChannel,
  resolveCourierForChannel,
  getEffectiveCourierPartner,
  normalizeCourierName,
} from "../src/lib/courier-defaults";

/** Every platform the appointment desk serves, across all three channel rule groups. */
const ALL_CHANNELS = [
  "AMAZON_VC",
  "AMAZON_FBA",
  "FLIPKART_FBF",
  "FKSB_FLIPKART",
  "SWIGGY",
  "BLINKIT_STO",
  "FLIPKART_MINUTES",
];

describe("Local courier is selectable on every platform", () => {
  test("the picker list offers Local for every channel", () => {
    for (const channel of ALL_CHANNELS) {
      assert.ok(
        getSelectableCouriersForChannel(channel).includes(LOCAL_COURIER_NAME),
        `${channel} must offer Local`
      );
    }
    // Also with no channel known at all.
    assert.ok(getSelectableCouriersForChannel(null).includes(LOCAL_COURIER_NAME));
    assert.ok(getSelectableCouriersForChannel(undefined).includes(LOCAL_COURIER_NAME));
  });

  test("the server accepts Local for every channel, in any spelling", () => {
    for (const channel of ALL_CHANNELS) {
      assert.deepStrictEqual(
        resolveCourierForChannel(channel, "Local"),
        { ok: true, courier: "Local" },
        channel
      );
      assert.deepStrictEqual(resolveCourierForChannel(channel, "  local  "), { ok: true, courier: "Local" }, channel);
      assert.deepStrictEqual(resolveCourierForChannel(channel, "LOCAL"), { ok: true, courier: "Local" }, channel);
    }
  });

  test("a stored lower-case 'local' displays as the canonical name", () => {
    assert.strictEqual(getEffectiveCourierPartner("SWIGGY", "local"), "Local");
    assert.strictEqual(getEffectiveCourierPartner("AMAZON_VC", "Local"), "Local");
    assert.strictEqual(normalizeCourierName("local"), "Local");
  });
});

describe("Adding Local did not loosen the channel rules", () => {
  test("the bookable-carrier list is unchanged and never contains Local", () => {
    assert.deepStrictEqual(getAllowedCouriersForChannel("AMAZON_VC"), ["Amazon ATS"]);
    assert.deepStrictEqual(getAllowedCouriersForChannel("AMAZON_FBA"), ["Amazon ATS"]);
    assert.deepStrictEqual(getAllowedCouriersForChannel("FLIPKART_FBF"), ["Ekart"]);
    assert.deepStrictEqual(getAllowedCouriersForChannel("FKSB_FLIPKART"), ["Ekart"]);
    assert.deepStrictEqual(getAllowedCouriersForChannel("SWIGGY"), [
      "Delhivery One",
      "OM Logistics",
      "Shiprocket Cargo",
    ]);
    for (const channel of ALL_CHANNELS) {
      assert.ok(
        !getAllowedCouriersForChannel(channel).includes(LOCAL_COURIER_NAME),
        `${channel}: Local must stay out of the carrier list (booking + rate comparison)`
      );
    }
  });

  test("a carrier still cannot be used on a channel that forbids it", () => {
    assert.strictEqual(resolveCourierForChannel("AMAZON_VC", "Delhivery One").ok, false);
    assert.strictEqual(resolveCourierForChannel("AMAZON_FBA", "Ekart").ok, false);
    assert.strictEqual(resolveCourierForChannel("FLIPKART_FBF", "OM Logistics").ok, false);
    assert.strictEqual(resolveCourierForChannel("SWIGGY", "Ekart").ok, false);
    assert.strictEqual(resolveCourierForChannel("SWIGGY", "Amazon ATS").ok, false);
  });

  test("an unknown courier is still refused", () => {
    assert.strictEqual(resolveCourierForChannel("SWIGGY", "Blue Dart").ok, false);
    assert.strictEqual(resolveCourierForChannel("AMAZON_VC", "Local Transport Co").ok, false);
  });

  test("an empty courier still clears the field", () => {
    assert.deepStrictEqual(resolveCourierForChannel("SWIGGY", ""), { ok: true, courier: null });
  });
});

describe("Local means no carrier booking and no shipping label", () => {
  test("isLocalCourier recognises Local and nothing else", () => {
    for (const name of ["Local", "local", " LOCAL ", "lOcAl"]) {
      assert.ok(isLocalCourier(name), name);
    }
    for (const name of ["Delhivery One", "Ekart", "Amazon ATS", "Shiprocket Cargo", "Blue Dart", "", null, undefined]) {
      assert.ok(!isLocalCourier(name as any), String(name));
    }
  });

  test("requiresCarrierBooking is false for Local, true for real carriers", () => {
    assert.strictEqual(requiresCarrierBooking("Local"), false);
    assert.strictEqual(requiresCarrierBooking("local"), false);
    assert.strictEqual(requiresCarrierBooking("Delhivery One"), true);
    assert.strictEqual(requiresCarrierBooking("Delhivery"), true);
    assert.strictEqual(requiresCarrierBooking("Shiprocket Cargo"), true);
    // Nothing selected is not a booking either.
    assert.strictEqual(requiresCarrierBooking(""), false);
    assert.strictEqual(requiresCarrierBooking(null), false);
  });

  test("the picker labels Local as carrying no shipping label", () => {
    assert.strictEqual(courierOptionLabel("Local"), "Local (No Shipping Label)");
    assert.strictEqual(courierOptionLabel("Delhivery One"), "Delhivery One");
    assert.strictEqual(courierOptionLabel("Ekart"), "Ekart");
  });

  test("the carrier booking guards refuse a Local order", () => {
    const delhivery = fs.readFileSync("src/lib/delhivery-orders.ts", "utf8");
    const shiprocket = fs.readFileSync("src/lib/shiprocket-orders.ts", "utf8");
    for (const [name, src] of [["delhivery", delhivery], ["shiprocket", shiprocket]] as const) {
      assert.ok(src.includes("isLocalCourier(order.courierPartner)"), `${name} must guard on Local`);
      assert.ok(/status:\s*422/.test(src), `${name} must refuse with 422`);
    }
  });
});

describe("Pickers read the selectable list, not the carrier list", () => {
  test("every courier picker offers the selectable couriers", () => {
    const pickers = [
      "src/components/drawer/OrderDetailsDrawer.tsx",
      "src/components/table/OrdersTable.tsx",
      "src/components/booking/BookingView.tsx",
    ];
    for (const p of pickers) {
      const src = fs.readFileSync(p, "utf8");
      assert.ok(src.includes("getSelectableCouriersForChannel"), `${p} must use the selectable list`);
      assert.ok(src.includes("courierOptionLabel"), `${p} must label Local`);
    }
  });

  test("a courier stored elsewhere is never silently dropped from a picker", () => {
    for (const p of [
      "src/components/drawer/OrderDetailsDrawer.tsx",
      "src/components/table/OrdersTable.tsx",
      "src/components/booking/BookingView.tsx",
    ]) {
      const src = fs.readFileSync(p, "utf8");
      assert.ok(
        /!getSelectableCouriersForChannel\([^)]*\)\.includes\(|!selectableCouriers\.includes\(/.test(src),
        `${p} must keep an unlisted stored courier selectable`
      );
    }
  });
});
