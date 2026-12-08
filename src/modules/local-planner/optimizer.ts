import { buildLoads, checkFit, loadWithBuffer, usableCapacity } from "./fit";
import type { Load, PlannerOrderInput, PlannerTolerances, TruckOption } from "./types";

export interface PlannedVehicle {
  truckId: string;
  truckName: string;
  capacityCbm: number;
  ratePerTrip: number;
  loads: Load[];
  loadedCbm: number;
  utilisationPct: number;
  tight: boolean;
}

export interface StopPlan {
  vehicles: PlannedVehicle[];
  totalCost: number;
  method: "exact" | "greedy";
}

export interface PlanResult {
  best: StopPlan | null;
  alternatives: StopPlan[];
  splitOrderIds: string[];
  unplaceable: Array<{ orderId: string; reason: string }>;
  reason: string | null;
}

export interface PlanStopOptions {
  /** Above this many loads the exact search is skipped for the greedy plan. Default 20. */
  exactLoadLimit?: number;
  /** How many next-cheapest distinct truck mixes to return. Default 2. */
  alternatives?: number;
}

const EPS = 1e-9;
/** Multisets of truck types examined before giving up on the exact search. */
const MAX_MULTISETS = 50_000;
/**
 * Backtracking placements across one exact search before giving up on it (about 0.3 s).
 * Only near-perfect fits (capacity within ~0.1% of the load) get close; past it the greedy plan is used.
 */
const MAX_PACK_STEPS = 400_000;

/** Thrown by `pack` when the step budget runs out; the only error the exact search swallows. */
const BUDGET_EXHAUSTED: unique symbol = Symbol("pack step budget exhausted");

interface Item {
  load: Load;
  w: number;
}

interface Bin {
  truck: TruckOption;
  typeIdx: number;
  usable: number;
  used: number;
  items: Item[];
}

const loadIdCompare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function toVehicle(truck: TruckOption, loads: Load[], tol: PlannerTolerances): PlannedVehicle {
  const fit = checkFit(loads.map((l) => l.cbm), truck.capacityCbm, tol);
  return {
    truckId: truck.truckId,
    truckName: truck.name,
    capacityCbm: truck.capacityCbm,
    ratePerTrip: truck.ratePerTrip,
    loads,
    loadedCbm: fit.loadedCbm,
    utilisationPct: fit.utilisationPct,
    tight: fit.tight,
  };
}

function toPlan(bins: Bin[], method: StopPlan["method"], tol: PlannerTolerances): StopPlan {
  const vehicles = bins
    .map((b) =>
      toVehicle(
        b.truck,
        b.items
          .map((i) => i.load)
          .sort((x, y) => y.cbm - x.cbm || loadIdCompare(x.loadId, y.loadId)),
        tol,
      ),
    )
    .sort(
      (a, b) =>
        b.capacityCbm - a.capacityCbm ||
        a.truckName.localeCompare(b.truckName) ||
        b.loadedCbm - a.loadedCbm,
    );
  return { vehicles, totalCost: vehicles.reduce((s, v) => s + v.ratePerTrip, 0), method };
}

const peakUtil = (p: StopPlan) => Math.max(0, ...p.vehicles.map((v) => v.utilisationPct));

/** Cost, then fewer vehicles, then lower peak utilisation. */
function comparePlans(a: StopPlan, b: StopPlan): number {
  return a.totalCost - b.totalCost || a.vehicles.length - b.vehicles.length || peakUtil(a) - peakUtil(b);
}

/**
 * Exact feasibility of packing `items` (sorted largest first) into one bin per entry of
 * `typeSeq`, every bin non-empty. Returns the bins or null; throws BUDGET_EXHAUSTED past the step cap.
 *
 * Pruning keeps it exact: identical bins (same truck type, same fill) are tried once; a run of
 * equal-size items fills bins in non-decreasing order; failed states are remembered; and space
 * too small for the smallest remaining item does not count as free.
 */
function pack(
  items: Item[],
  typeSeq: number[],
  trucks: TruckOption[],
  tol: PlannerTolerances,
  budget: { steps: number },
): Bin[] | null {
  const bins: Bin[] = typeSeq
    .map((typeIdx) => ({
      truck: trucks[typeIdx],
      typeIdx,
      usable: usableCapacity(trucks[typeIdx].capacityCbm, tol),
      used: 0,
      items: [] as Item[],
    }))
    .sort((a, b) => b.usable - a.usable || a.typeIdx - b.typeIdx);
  const n = items.length;
  const m = bins.length;
  const suffix = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + items[i].w;
  const wMin = n ? items[n - 1].w : 0;
  const placedAt = new Array<number>(n).fill(0);
  const failed = new Set<string>();
  let empty = m;

  const place = (i: number): boolean => {
    if (i === n) return empty === 0;
    if (empty > n - i) return false;
    let free = 0;
    for (const b of bins) {
      const r = b.usable - b.used;
      if (r + EPS >= wMin) free += r;
    }
    if (suffix[i] > free + EPS) return false;
    const w = items[i].w;
    const start = i > 0 && items[i - 1].w === w ? placedAt[i - 1] : 0;
    let key = `${i}|${start}`;
    for (const b of bins) key += `|${Math.round(b.used * 1e7)}`;
    if (failed.has(key)) return false;
    if (++budget.steps > MAX_PACK_STEPS) throw BUDGET_EXHAUSTED;

    for (let j = start; j < m; j++) {
      const b = bins[j];
      if (b.used + w > b.usable + EPS) continue;
      let twin = false;
      for (let k = start; k < j && !twin; k++) {
        twin = bins[k].typeIdx === b.typeIdx && Math.abs(bins[k].used - b.used) < EPS;
      }
      if (twin) continue;
      b.used += w;
      b.items.push(items[i]);
      placedAt[i] = j;
      if (b.items.length === 1) empty -= 1;
      if (place(i + 1)) return true;
      if (b.items.length === 1) empty += 1;
      b.items.pop();
      b.used -= w;
    }
    if (failed.size < 500_000) failed.add(key);
    return false;
  };

  if (!place(0)) return null;
  rebalance(bins);
  return bins;
}

/**
 * Lower the fullest bin by moving single items out of it while that strictly lowers the
 * peak fill ratio. Keeps every bin non-empty and within its usable capacity.
 */
function rebalance(bins: Bin[]): void {
  const ratio = (b: Bin, extra = 0) => (b.used + extra) / b.usable;
  for (let iter = 0; iter < 200; iter++) {
    let peak = 0;
    for (let j = 1; j < bins.length; j++) if (ratio(bins[j]) > ratio(bins[peak])) peak = j;
    const src = bins[peak];
    if (src.items.length < 2) return;
    let moved = false;
    for (let x = 0; x < src.items.length && !moved; x++) {
      const it = src.items[x];
      for (const dst of bins) {
        if (dst === src || dst.used + it.w > dst.usable + EPS) continue;
        if (ratio(dst, it.w) + EPS >= ratio(src)) continue;
        src.items.splice(x, 1);
        src.used -= it.w;
        dst.items.push(it);
        dst.used += it.w;
        moved = true;
        break;
      }
    }
    if (!moved) return;
  }
}

interface HeapNode {
  seq: number[];
  cost: number;
  cap: number;
  tie: number;
}

class MinHeap {
  private a: HeapNode[] = [];
  get size() {
    return this.a.length;
  }
  private less(x: HeapNode, y: HeapNode) {
    return x.cost - y.cost || x.seq.length - y.seq.length || x.tie - y.tie;
  }
  push(n: HeapNode) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(a[i], a[p]) >= 0) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): HeapNode | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.less(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  peek(): HeapNode | undefined {
    return this.a[0];
  }
}

/**
 * Truck multisets in rising (cost, vehicle count), each tested for an exact packing.
 * Returns null when the search gave up before finding any feasible mix.
 */
function exactSearch(
  items: Item[],
  trucks: TruckOption[],
  tol: PlannerTolerances,
  want: number,
): StopPlan[] | null {
  const total = items.reduce((s, i) => s + i.w, 0);
  const caps = trucks.map((t) => usableCapacity(t.capacityCbm, tol));
  const maxCap = Math.max(...caps);
  const n = items.length;
  const heap = new MinHeap();
  let tie = 0;
  heap.push({ seq: [], cost: 0, cap: 0, tie: tie++ });
  const found: StopPlan[] = [];
  const budget = { steps: 0 };
  let examined = 0;

  while (heap.size > 0) {
    const node = heap.pop()!;
    if (found.length >= want) {
      // Keep going only through mixes that tie the last kept plan on cost and count.
      found.sort(comparePlans);
      const last = found[want - 1];
      if (node.cost > last.totalCost || (node.cost === last.totalCost && node.seq.length > last.vehicles.length)) break;
    }
    if (++examined > MAX_MULTISETS) break;

    if (node.seq.length > 0 && node.cap + EPS >= total) {
      let bins: Bin[] | null;
      try {
        bins = pack(items, node.seq, trucks, tol, budget);
      } catch (err) {
        if (err !== BUDGET_EXHAUSTED) throw err;
        break;
      }
      if (bins) found.push(toPlan(bins, "exact", tol));
    }

    if (node.seq.length < n) {
      const from = node.seq.length ? node.seq[node.seq.length - 1] : 0;
      const slotsAfter = n - node.seq.length - 1;
      for (let j = from; j < trucks.length; j++) {
        const cap = node.cap + caps[j];
        // Even filling every remaining slot with the largest truck cannot carry the total.
        if (cap + slotsAfter * maxCap + EPS < total) continue;
        heap.push({ seq: [...node.seq, j], cost: node.cost + trucks[j].ratePerTrip, cap, tie: tie++ });
      }
    }
  }

  if (found.length === 0) return null;
  return found.sort(comparePlans).slice(0, want);
}

/** Largest load first; first open vehicle that fits, else open the cheapest ₹/usable-CBM truck that fits. */
function greedy(items: Item[], trucks: TruckOption[], tol: PlannerTolerances): StopPlan | null {
  const ranked = trucks
    .map((t, typeIdx) => ({ t, typeIdx, usable: usableCapacity(t.capacityCbm, tol) }))
    .filter((x) => x.usable > 0)
    .sort((a, b) => a.t.ratePerTrip / a.usable - b.t.ratePerTrip / b.usable || a.t.ratePerTrip - b.t.ratePerTrip);
  const bins: Bin[] = [];
  for (const item of items) {
    let bin = bins.find((b) => b.used + item.w <= b.usable + EPS);
    if (!bin) {
      const pick = ranked.find((x) => item.w <= x.usable + EPS);
      if (!pick) return null;
      bin = { truck: pick.t, typeIdx: pick.typeIdx, usable: pick.usable, used: 0, items: [] };
      bins.push(bin);
    }
    bin.used += item.w;
    bin.items.push(item);
  }
  return toPlan(bins, "greedy", tol);
}

export function planStop(
  orders: PlannerOrderInput[],
  trucks: TruckOption[],
  tol: PlannerTolerances,
  opts: PlanStopOptions = {},
): PlanResult {
  const exactLoadLimit = opts.exactLoadLimit ?? 20;
  const alternatives = Math.max(0, opts.alternatives ?? 2);
  const { loads, splitOrderIds, unplaceable } = buildLoads(orders, trucks, tol);
  const base = { splitOrderIds, unplaceable };

  if (trucks.length === 0) {
    return { ...base, best: null, alternatives: [], reason: "No truck has a rate for this stop" };
  }
  if (loads.length === 0) {
    const reason = unplaceable.length ? "No order at this stop fits any available truck" : "No orders to plan";
    return { ...base, best: null, alternatives: [], reason };
  }

  const items: Item[] = loads
    .map((load) => ({ load, w: loadWithBuffer(load.cbm, tol) }))
    .sort((a, b) => b.w - a.w || loadIdCompare(a.load.loadId, b.load.loadId));

  if (items.length <= exactLoadLimit) {
    const plans = exactSearch(items, trucks, tol, 1 + alternatives);
    if (plans) return { ...base, best: plans[0], alternatives: plans.slice(1), reason: null };
  }

  const best = greedy(items, trucks, tol);
  if (!best) {
    return { ...base, best: null, alternatives: [], reason: "No truck mix can carry these orders" };
  }
  return { ...base, best, alternatives: [], reason: null };
}

export function validateAssignment(
  vehicles: Array<{ truck: TruckOption; loads: Load[] }>,
  tol: PlannerTolerances,
): { ok: boolean; problems: string[]; vehicles: PlannedVehicle[] } {
  const problems: string[] = [];
  const planned = vehicles.map(({ truck, loads }) => {
    const v = toVehicle(truck, loads, tol);
    const usable = usableCapacity(truck.capacityCbm, tol);
    if (v.loadedCbm > usable + EPS) {
      problems.push(`${truck.name} is over capacity: ${v.loadedCbm.toFixed(2)} of ${usable.toFixed(2)} CBM`);
    }
    return v;
  });

  const seen = new Map<string, number>();
  for (const { loads } of vehicles) {
    for (const id of new Set(loads.map((l) => l.loadId))) seen.set(id, (seen.get(id) ?? 0) + 1);
  }
  for (const [id, count] of seen) {
    if (count > 1) problems.push(`Load ${id} is assigned to more than one vehicle`);
  }

  return { ok: problems.length === 0, problems, vehicles: planned };
}
