import type {
  FitResult,
  Load,
  PlannerOrderInput,
  PlannerTolerances,
  TruckOption,
} from "./types";

const EPS = 1e-9;

export function loadWithBuffer(cbm: number, tol: PlannerTolerances): number {
  return cbm * (1 + tol.loadBufferPct / 100);
}

export function usableCapacity(capacityCbm: number, tol: PlannerTolerances): number {
  return capacityCbm * (1 + tol.overloadPct / 100);
}

export function checkFit(
  rawCbms: number[],
  capacityCbm: number,
  tol: PlannerTolerances,
): FitResult {
  const loadedCbm = rawCbms.reduce((sum, cbm) => sum + loadWithBuffer(cbm, tol), 0);
  const fits = loadedCbm <= usableCapacity(capacityCbm, tol) + EPS;
  const utilisationPct =
    capacityCbm > 0 ? Math.round((loadedCbm / capacityCbm) * 1000) / 10 : 0;
  return { fits, tight: fits && loadedCbm > capacityCbm, loadedCbm, utilisationPct };
}

export function buildLoads(
  orders: PlannerOrderInput[],
  trucks: TruckOption[],
  tol: PlannerTolerances,
): { loads: Load[]; splitOrderIds: string[]; unplaceable: Array<{ orderId: string; reason: string }> } {
  const loads: Load[] = [];
  const splitOrderIds: string[] = [];
  const unplaceable: Array<{ orderId: string; reason: string }> = [];
  const maxUsable = trucks.length
    ? Math.max(...trucks.map((t) => usableCapacity(t.capacityCbm, tol)))
    : Infinity;
  const fitsAnyTruck = (cbm: number) => loadWithBuffer(cbm, tol) <= maxUsable + EPS;

  for (const o of orders) {
    if (fitsAnyTruck(o.cbm)) {
      loads.push({ loadId: o.orderId, orderId: o.orderId, cbm: o.cbm, boxes: null });
      continue;
    }
    const boxLoads: Load[] = [];
    let n = 0;
    let oversizeBox = false;
    for (const b of o.boxes) {
      if (!fitsAnyTruck(b.cbmPerBox)) oversizeBox = true;
      for (let i = 0; i < b.count; i++) {
        n += 1;
        boxLoads.push({ loadId: `${o.orderId}#${n}`, orderId: o.orderId, cbm: b.cbmPerBox, boxes: 1 });
      }
    }
    if (boxLoads.length === 0) {
      unplaceable.push({ orderId: o.orderId, reason: "Order exceeds every truck and has no box breakdown to split" });
    } else if (oversizeBox) {
      unplaceable.push({ orderId: o.orderId, reason: "A single box is larger than every truck" });
    } else {
      loads.push(...boxLoads);
      splitOrderIds.push(o.orderId);
    }
  }
  return { loads, splitOrderIds, unplaceable };
}
