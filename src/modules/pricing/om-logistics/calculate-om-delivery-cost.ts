import {
  OmDeliveryInput,
  OmDeliveryResult,
  OmEstimateLineItem,
  OmRateRow,
  OdaBand,
  OmPricingConfig,
} from "./types";
import { DEFAULT_OM_RATE_CARD } from "./om-rate-card";
import { getZoneForState } from "./state-zone-mapping";
import { getOdaCharge, ODA_DISTANCE_BANDS } from "./oda-matrix";
import { findSlab } from "./slab-match";
import { DEFAULT_OM_CONFIG } from "./pricing-config";

/** Cubic metres in one cubic foot. */
export const CBM_PER_CFT = 0.028316846592;

/**
 * OM bills the higher of actual weight and volumetric weight (carton volume × kg per CFT).
 * Unknown volume = actual weight only.
 */
export function omChargeableWeight(
  actualKg: number,
  volumeCbm: number | null | undefined,
  kgPerCft: number | null | undefined
): { chargeableKg: number; volumetricKg: number; basis: "actual" | "volumetric" } {
  const factor = typeof kgPerCft === "number" && kgPerCft > 0 ? kgPerCft : 0;
  const volumetricKg =
    factor > 0 && typeof volumeCbm === "number" && volumeCbm > 0 ? Number(((volumeCbm / CBM_PER_CFT) * factor).toFixed(2)) : 0;
  return volumetricKg > actualKg
    ? { chargeableKg: volumetricKg, volumetricKg, basis: "volumetric" }
    : { chargeableKg: actualKg, volumetricKg, basis: "actual" };
}

const normalizeName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The ODA warehouse entry a warehouse name matches ("Blinkit Jaipur J4 Feeder" matches "Jaipur J4"),
 * or null. Case, punctuation and spacing are ignored; the entry must match whole words, so
 * "Jaipur J4" never matches "Jaipur J40".
 */
export function matchOmOdaWarehouse(
  warehouseName: string | null | undefined,
  odaWarehouses: string[] | null | undefined
): string | null {
  const name = ` ${normalizeName(String(warehouseName ?? ""))} `;
  if (!name.trim() || !Array.isArray(odaWarehouses)) return null;
  for (const entry of odaWarehouses) {
    const key = normalizeName(String(entry ?? ""));
    if (key && name.includes(` ${key} `)) return entry;
  }
  return null;
}

export interface PricingOptions {
  customRateCard?: OmRateRow[];
  customStateZoneMap?: Record<string, string>;
  customOdaMatrix?: OdaBand[];
  customConfig?: OmPricingConfig;
}

/**
 * Pure pricing module for OM Logistics Supply Chain Pvt Ltd delivery cost estimation.
 * No UI, no network calls, no framework imports.
 *
 * Surface: one rate per kg for every weight + fuel % + CN charge (see om-rate-card.ts).
 */
export function calculateOmDeliveryCost(
  input: OmDeliveryInput,
  options?: PricingOptions
): OmDeliveryResult {
  const {
    state,
    weightKg: actualW,
    mode = "surface",
    odaDistanceKm = 0,
    appointmentDelivery = false,
    rovCover = "none",
    invoiceValue = 0,
    hamali: rawHamali = 0,
  } = input;

  const config = options?.customConfig || DEFAULT_OM_CONFIG;
  const rateCard = options?.customRateCard || DEFAULT_OM_RATE_CARD;

  // 1. Validation: Weight must be positive
  if (typeof actualW !== "number" || isNaN(actualW) || actualW <= 0) {
    return {
      success: false,
      error: "Weight must be greater than 0 kg",
    };
  }

  // Chargeable weight: OM bills the higher of actual and volumetric (surface only; air is per actual kg)
  const kgPerCft = config.volumetricKgPerCft ?? DEFAULT_OM_CONFIG.volumetricKgPerCft;
  const weights =
    mode === "air"
      ? { chargeableKg: actualW, volumetricKg: 0, basis: "actual" as const }
      : omChargeableWeight(actualW, input.volumeCbm, kgPerCft);
  const W = weights.chargeableKg;
  const weightNote =
    weights.basis === "volumetric"
      ? ` volumetric (${(input.volumeCbm || 0).toFixed(3)} CBM × ${kgPerCft} kg/CFT; actual ${actualW} kg)`
      : "";

  // 2. Step 1: Zone Lookup
  const zone = getZoneForState(state, options?.customStateZoneMap);
  if (!zone) {
    return {
      success: false,
      error: "Destination not mapped, confirm zone with Om Logistics",
    };
  }

  const lineItems: OmEstimateLineItem[] = [];

  let freight = 0;
  let fuel = 0;
  let cn = 0;
  let appliedRatePerKg: number | undefined;

  // 3. Step 2: Freight, by Mode
  if (mode === "air") {
    appliedRatePerKg = config.airExpressRatePerKg;
    freight = Number((config.airExpressRatePerKg * W).toFixed(2));
    lineItems.push({
      key: "freight",
      label: "Air Express Freight",
      amount: freight,
      note: `₹${config.airExpressRatePerKg}/kg × ${W} kg (all-inclusive)`,
    });
  } else {
    // Surface Mode: one rate per kg for every weight, plus the row's fuel % and CN charge.
    const matchingRow = findSlab(
      rateCard.filter((r) => r.zones.includes(zone)),
      W,
      (r) => ({ min: r.minKg, max: r.maxKg })
    );

    if (!matchingRow) {
      return {
        success: false,
        error: "No rate listed for this zone and weight, confirm with Om Logistics",
      };
    }

    appliedRatePerKg = matchingRow.ratePerKg;
    freight = Number((matchingRow.ratePerKg * W).toFixed(2));
    lineItems.push({
      key: "freight",
      label: "Surface Freight",
      amount: freight,
      note: `₹${matchingRow.ratePerKg.toFixed(2)}/kg × ${W} kg${weightNote}`,
    });

    if (matchingRow.fuelPercent > 0) {
      fuel = Number(((freight * matchingRow.fuelPercent) / 100).toFixed(2));
      lineItems.push({
        key: "fuel",
        label: "DPH / Fuel Surcharge",
        amount: fuel,
        note: `${matchingRow.fuelPercent}% of freight`,
      });
    }

    if (matchingRow.cnCharge > 0) {
      cn = matchingRow.cnCharge;
      lineItems.push({
        key: "cn",
        label: "Consignment Note (CN)",
        amount: cn,
        note: "Docket documentation charge",
      });
    }
  }

  // 4. Step 3: ODA (Out of Delivery Area / ESS)
  let oda = 0;
  if (odaDistanceKm > 40) {
    const odaRes = getOdaCharge(W, odaDistanceKm, options?.customOdaMatrix);
    if (odaRes.error) {
      return {
        success: false,
        error: odaRes.error,
      };
    }
    oda = odaRes.amount;
    lineItems.push({
      key: "oda",
      label: "ODA Delivery Surcharge",
      amount: oda,
      note: odaRes.bandNote || `${odaDistanceKm} km`,
    });
  } else {
    // A warehouse OM treats as ODA: first ODA band (41–100 km), ₹1,380 up to 350 kg.
    const odaList = config.odaWarehouses ?? DEFAULT_OM_CONFIG.odaWarehouses;
    const matched = matchOmOdaWarehouse(input.warehouseName, odaList);
    const isOdaWarehouse = input.odaWarehouse ?? Boolean(matched);
    if (isOdaWarehouse) {
      const odaRes = getOdaCharge(W, ODA_DISTANCE_BANDS[0].maxKm, options?.customOdaMatrix);
      if (odaRes.error) {
        return { success: false, error: odaRes.error };
      }
      oda = odaRes.amount;
      lineItems.push({
        key: "oda",
        label: "ODA Delivery Surcharge",
        amount: oda,
        note: `ODA warehouse${matched ? ` (${matched})` : ""}, ${ODA_DISTANCE_BANDS[0].label} band`,
      });
    }
  }

  // 5. Step 4: Appointment Delivery
  let appointment = 0;
  if (appointmentDelivery) {
    appointment = Math.max(
      config.appointmentMinFee,
      config.appointmentPerKgFee * W
    );
    lineItems.push({
      key: "appointment",
      label: "Appointment Delivery",
      amount: appointment,
      note:
        !(config.appointmentPerKgFee > 0)
          ? `Flat ₹${config.appointmentMinFee.toLocaleString("en-IN")} per docket`
          : appointment > config.appointmentMinFee
            ? `₹${config.appointmentPerKgFee}/kg × ${W} kg`
            : `Flat minimum ₹${config.appointmentMinFee.toLocaleString("en-IN")}`,
    });
  }

  // 6. Step 5: ROV (Risk of Value)
  let rov = 0;
  const safeInvoice = typeof invoiceValue === "number" && invoiceValue > 0 ? invoiceValue : 0;
  if (rovCover === "shipper") {
    const calculatedRov = (config.rovShipperRiskPercent / 100) * safeInvoice;
    rov = Number(Math.max(config.rovShipperRiskMin, calculatedRov).toFixed(2));
    lineItems.push({
      key: "rov",
      label: "ROV (Shipper's Risk)",
      amount: rov,
      note: `${config.rovShipperRiskPercent}% of ₹${safeInvoice.toLocaleString("en-IN")} (min ₹${config.rovShipperRiskMin})`,
    });
  } else if (rovCover === "carrier") {
    const calculatedRov = (config.rovCarrierRiskPercent / 100) * safeInvoice;
    rov = Number(Math.max(config.rovCarrierRiskMin, calculatedRov).toFixed(2));
    lineItems.push({
      key: "rov",
      label: "ROV (Carrier's Risk / Insurance)",
      amount: rov,
      note: `${config.rovCarrierRiskPercent}% of ₹${safeInvoice.toLocaleString("en-IN")} (min ₹${config.rovCarrierRiskMin})`,
    });
  }

  // 7. Step 6: Hamali (optional loading / unloading labour, entered by the operator)
  const hamali = typeof rawHamali === "number" && Number.isFinite(rawHamali) && rawHamali > 0 ? Number(rawHamali.toFixed(2)) : 0;
  if (hamali > 0) {
    lineItems.push({ key: "hamali", label: "Hamali (loading / unloading)", amount: hamali, note: "Entered by operator" });
  }

  // 8. Step 7: Totals & GST
  const subtotal = Number(
    (freight + fuel + cn + oda + appointment + rov + hamali).toFixed(2)
  );
  const gstAmount = Number(((subtotal * config.gstPercent) / 100).toFixed(2));
  const totalAmount = Number((subtotal + gstAmount).toFixed(2));
  // Per kg of goods shipped (actual weight), the same basis as the other carriers' cards
  const costPerKg = Number((totalAmount / actualW).toFixed(2));

  return {
    success: true,
    zone,
    state,
    mode,
    weightKg: W,
    actualWeightKg: actualW,
    volumetricWeightKg: weights.volumetricKg,
    weightBasis: weights.basis,
    ratePerKg: appliedRatePerKg,
    freight,
    fuel,
    cn,
    oda,
    appointment,
    rov,
    hamali,
    lineItems,
    subtotal,
    gstPercent: config.gstPercent,
    gstAmount,
    totalAmount,
    costPerKg,
    notes: config.informationalNotes,
  };
}
