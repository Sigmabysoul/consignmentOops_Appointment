import { OmRateRow } from "./types";

/** Temporary flat rate (₹/kg) until OM Logistics confirms the real per-zone rates. */
export const OM_TEMP_RATE_PER_KG = 6.5;

/** Top of the single weight slab: one rate applies to every weight. */
export const OM_MAX_SLAB_KG = 100000;

const ZONE_GROUPS: Array<{ id: string; zones: string[]; label: string }> = [
  { id: "om-main", zones: ["West", "South", "East", "North", "Central"], label: "West, South, East, North, Central" },
  { id: "om-kolkata", zones: ["East-Kolkata"], label: "Local Kolkata" },
  { id: "om-northeast", zones: ["Northeast"], label: "Northeast" },
  { id: "om-guwahati", zones: ["Guwahati"], label: "Guwahati" },
  { id: "om-special", zones: ["Special Zone"], label: "Special Zone" },
  { id: "om-7sister", zones: ["7 Sister"], label: "7 Sister" },
];

/**
 * OM Logistics surface rate card: ONE rate per kg for every weight, plus 20% fuel on freight and
 * a ₹100 CN (docket) charge. Every zone uses the temporary ₹6.50/kg until OM confirms its rates;
 * change them per zone in Shipping Presets → OM rates.
 */
export const DEFAULT_OM_RATE_CARD: OmRateRow[] = ZONE_GROUPS.map((g) => ({
  id: g.id,
  zones: g.zones,
  minKg: 0,
  maxKg: OM_MAX_SLAB_KG,
  ratePerKg: OM_TEMP_RATE_PER_KG,
  fuelPercent: 20,
  cnCharge: 100,
  note: `${g.label}: temporary ₹${OM_TEMP_RATE_PER_KG.toFixed(2)}/kg, all weights (awaiting OM's confirmed rate)`,
}));

/**
 * The previous slab card (Commercial Ex Kolkata, revised 1 Aug 2026: light slab up to 250 kg with
 * fuel + CN, all-inclusive heavy slabs above). Kept only so saved presets that still hold it
 * unchanged are upgraded to DEFAULT_OM_RATE_CARD. Not used for pricing.
 */
export const LEGACY_OM_RATE_CARD_2026_08: OmRateRow[] = [
  // ── Light Slab (0–250 kg): Subject to DPH/Fuel % + CN Charge ₹100 ──
  {
    id: "om-light-main",
    zones: ["West", "South", "East", "North", "Central"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 6.55,
    fuelPercent: 20,
    cnCharge: 100,
    note: "Light slab base rate for West, South, East, North, Central",
  },
  {
    id: "om-light-kolkata",
    zones: ["East-Kolkata"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 6.0,
    fuelPercent: 20,
    cnCharge: 100,
    note: "Local Kolkata light slab",
  },
  {
    id: "om-light-northeast",
    zones: ["Northeast"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 13.0,
    fuelPercent: 50,
    cnCharge: 100,
    note: "Northeast light slab (50% fuel)",
  },
  {
    id: "om-light-guwahati",
    zones: ["Guwahati"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 11.0,
    fuelPercent: 50,
    cnCharge: 100,
    note: "Guwahati light slab (50% fuel)",
  },
  {
    id: "om-light-special",
    zones: ["Special Zone"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 14.0,
    fuelPercent: 50,
    cnCharge: 100,
    note: "Special Zone light slab (50% fuel)",
  },
  {
    id: "om-light-7sister",
    zones: ["7 Sister"],
    minKg: 0,
    maxKg: 250,
    ratePerKg: 15.0,
    fuelPercent: 50,
    cnCharge: 100,
    note: "7 Sister light slab (50% fuel)",
  },

  // ── Heavy Slabs (>250 kg): All-inclusive, no fuel surcharge, no CN charge ──
  {
    id: "om-heavy-main-251-500",
    zones: ["East", "West", "North", "South"],
    minKg: 251,
    maxKg: 500,
    ratePerKg: 10.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "All-inclusive heavy slab 251–500 kg",
  },
  {
    id: "om-heavy-main-501-1000",
    zones: ["East", "West", "North", "South"],
    minKg: 501,
    maxKg: 1000,
    ratePerKg: 9.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "All-inclusive heavy slab 501–1000 kg",
  },
  {
    id: "om-heavy-main-1001-2000",
    zones: ["East", "West", "North", "South"],
    minKg: 1001,
    maxKg: 2000,
    ratePerKg: 8.5,
    fuelPercent: 0,
    cnCharge: 0,
    note: "All-inclusive heavy slab 1001–2000 kg",
  },
  {
    id: "om-heavy-main-2001-4000",
    zones: ["East", "West", "North", "South"],
    minKg: 2001,
    maxKg: 4000,
    ratePerKg: 8.3,
    fuelPercent: 0,
    cnCharge: 0,
    note: "All-inclusive heavy slab 2001–4000 kg",
  },
  {
    id: "om-heavy-kolkata-251-500",
    zones: ["East-Kolkata"],
    minKg: 251,
    maxKg: 500,
    ratePerKg: 10.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "Local Kolkata heavy slab 251–500 kg",
  },
  {
    id: "om-heavy-kolkata-501-1000",
    zones: ["East-Kolkata"],
    minKg: 501,
    maxKg: 1000,
    ratePerKg: 18.0,
    fuelPercent: 0,
    cnCharge: 0,
    // Note: The East-Kolkata 501–1000 kg rate of ₹18 is flagged as unconfirmed in sheet.
    note: "UNCONFIRMED: East-Kolkata 501–1000 kg rate of ₹18 is flagged as unconfirmed in sheet",
  },
  {
    id: "om-heavy-central-251-1000",
    zones: ["Central"],
    minKg: 251,
    maxKg: 1000,
    ratePerKg: 18.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "Central heavy slab 251–1000 kg",
  },
  {
    id: "om-heavy-northeast-501-1000",
    zones: ["Northeast"],
    minKg: 501,
    maxKg: 1000,
    ratePerKg: 17.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "Northeast heavy slab 501–1000 kg (Northeast has no rate for 251–500 kg)",
  },
  {
    id: "om-heavy-guwahati-501-1000",
    zones: ["Guwahati"],
    minKg: 501,
    maxKg: 1000,
    ratePerKg: 13.0,
    fuelPercent: 0,
    cnCharge: 0,
    note: "Guwahati heavy slab 501–1000 kg",
  },
];
