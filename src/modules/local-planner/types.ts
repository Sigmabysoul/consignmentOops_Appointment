export interface PlannerTolerances {
  /** Percent added to every load's CBM to allow for packing gaps. */
  loadBufferPct: number;
  /** Percent a truck may be overfilled beyond its nominal capacity. */
  overloadPct: number;
}

export const DEFAULT_TOLERANCES: PlannerTolerances = { loadBufferPct: 15, overloadPct: 2 };

export interface TruckOption {
  truckId: string;
  name: string;
  capacityCbm: number;
  ratePerTrip: number;
}

export interface PlannerOrderInput {
  orderId: string;
  roPoNumber: string;
  cbm: number;
  boxes: Array<{ cbmPerBox: number; count: number }>;
}

/** `boxes` is null when the load is a whole order. */
export interface Load {
  loadId: string;
  orderId: string;
  cbm: number;
  boxes: number | null;
}

export interface FitResult {
  fits: boolean;
  tight: boolean;
  /** Sum of raw CBM with the buffer applied, full precision. */
  loadedCbm: number;
  /** loadedCbm / truck CBM, percent, 1 dp. */
  utilisationPct: number;
}
