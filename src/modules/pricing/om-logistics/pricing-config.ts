import { OmPricingConfig } from "./types";

/**
 * Volumetric kg per cubic foot, matching the booking sheet's formula: L × B × H (cm) ÷ 4500.
 * One cubic foot is 28,316.85 cm³, so 28,316.85 ÷ 4500 = 6.2926 kg per CFT (1 CBM = 222.22 kg).
 */
export const OM_SHEET_KG_PER_CFT = 6.2926;

export const DEFAULT_OM_CONFIG: OmPricingConfig = {
  gstPercent: 18,
  cnChargeLightSlab: 100,
  airExpressRatePerKg: 135,
  // Appointment delivery is a flat ₹750 per docket (per-kg part 0).
  appointmentMinFee: 750,
  appointmentPerKgFee: 0,
  appointmentThresholdKg: 1000,
  rovShipperRiskPercent: 0.3,
  rovShipperRiskMin: 100,
  rovCarrierRiskPercent: 0.8,
  rovCarrierRiskMin: 300,
  lightSlabMaxKg: 250,
  volumetricKgPerCft: OM_SHEET_KG_PER_CFT,
  // Warehouses OM treats as ODA: an order delivered to one gets the first ODA band (₹1,380 up to 350 kg).
  odaWarehouses: ["Jaipur J4"],
  pickupPin: "700100",
  transporterId: "88AAECO4660K1Z7",
  informationalNotes: [
    "Transit time is about 8–9 days from Kolkata, and 12–14 days for Northeast and Special locations.",
    "Give one day's prior notice before pickup.",
    "An e-way bill is required for every shipment with invoice value above ₹50,000. OM Logistics' transporter ID for it is 88AAECO4660K1Z7.",
    "Payment terms are 7 days from the date of booking.",
  ],
};
