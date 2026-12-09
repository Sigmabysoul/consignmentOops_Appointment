"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarPlus, Loader2, Plus, RotateCcw } from "lucide-react";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { formatCbm } from "@/lib/dimension-helper";
import { formatDateDisplay } from "@/lib/date-utils";
import {
  toBookingLoads,
  usableCapacity,
  validateAssignment,
  type Load,
  type PlannerTolerances,
  type StopPlan,
} from "@/modules/local-planner";
import { BookTripDialog, type BookTripRequest, type VehicleDetails } from "./BookTripDialog";
import { VehicleCard } from "./VehicleCard";
import { apiError, formatRupees, type StopPlanResponse } from "./planner-ui";

/** A vehicle of the plan being edited: which truck, which loads. */
interface DraftVehicle {
  truckId: string;
  loads: Load[];
}

const draftFrom = (plan: StopPlan | null): DraftVehicle[] =>
  plan ? plan.vehicles.map((v) => ({ truckId: v.truckId, loads: [...v.loads] })) : [];

const mixLabel = (plan: StopPlan) => plan.vehicles.map((v) => v.truckName).join(" + ");

/**
 * The selected stop: orders with tick boxes (each change re-plans on the server), the recommended
 * truck plan as editable vehicle cards (re-checked live with validateAssignment), alternatives, the
 * "Needs box sizes" list and the Book trip button.
 */
export function StopPlanPanel({
  stopKey,
  tolerances,
  onBooked,
}: {
  stopKey: string;
  tolerances: PlannerTolerances;
  onBooked: (tripNumber: number) => void;
}) {
  const [data, setData] = useState<StopPlanResponse | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftVehicle[]>([]);
  const [booking, setBooking] = useState(false);
  /** The last re-plan failed: the plan shown is for the last good selection, and Book stays disabled. */
  const [planFailed, setPlanFailed] = useState(false);
  /** The order set the shown plan was made for (rolled back to when a re-plan fails). */
  const planned = useRef<Set<string> | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (ids: Set<string> | null) => {
      const mine = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ stop: stopKey });
        if (ids) qs.set("orders", Array.from(ids).join(","));
        const res = await fetch(`/api/local-planner/plan?${qs.toString()}`);
        if (!res.ok) throw new Error(await apiError(res, "Could not plan this stop"));
        const next: StopPlanResponse = await res.json();
        if (mine !== seq.current) return;
        const sel = ids ?? new Set(next.orders.filter((o) => o.defaultSelected).map((o) => o.id));
        planned.current = sel;
        setData(next);
        setDraft(draftFrom(next.plan.best));
        setSelected(sel);
        setPlanFailed(false);
      } catch (err: any) {
        if (mine !== seq.current) return;
        // Never leave the old plan bookable under a new selection: put the ticks back and block Book.
        setSelected(planned.current);
        setPlanFailed(true);
        setError(`${err.message || "Could not plan this stop"}. The ticks are back to the last plan; try again.`);
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [stopKey]
  );

  useEffect(() => {
    setData(null);
    setSelected(null);
    setDraft([]);
    setPlanFailed(false);
    planned.current = null;
    load(null);
  }, [load]);

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected ?? []);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
    load(next);
  };

  const trucksById = useMemo(() => new Map((data?.trucks ?? []).map((t) => [t.truckId, t])), [data]);
  const roOf = useMemo(() => {
    const m = new Map((data?.orders ?? []).map((o) => [o.id, o.roPoNumber]));
    return (id: string) => m.get(id) ?? id;
  }, [data]);

  const check = useMemo(
    () =>
      validateAssignment(
        draft.map((v) => ({
          // An unknown truck (cannot normally happen) counts as zero capacity, so it is flagged.
          truck: trucksById.get(v.truckId) ?? { truckId: v.truckId, name: "Unknown truck", capacityCbm: 0, ratePerTrip: 0 },
          loads: v.loads,
        })),
        tolerances
      ),
    [draft, trucksById, tolerances]
  );
  const overVehicles = useMemo(() => {
    const out = new Set<number>();
    check.vehicles.forEach((v, i) => {
      if (v.loadedCbm > usableCapacity(v.capacityCbm, tolerances) + 1e-9) out.add(i);
    });
    return out;
  }, [check, tolerances]);

  const used = draft.filter((v) => v.loads.length > 0);
  const totalCost = check.vehicles.reduce((s, v) => s + (v.loads.length ? v.ratePerTrip : 0), 0);
  const best = data?.plan.best ?? null;
  const edited = JSON.stringify(draft) !== JSON.stringify(draftFrom(best));
  const canBook = check.ok && used.length > 0 && !loading && !planFailed;

  const setTruck = (i: number, truckId: string) => setDraft((d) => d.map((v, j) => (j === i ? { ...v, truckId } : v)));
  const moveOrder = (from: number, orderId: string, to: number) =>
    setDraft((d) => {
      if (from === to) return d;
      const moving = d[from].loads.filter((l) => l.orderId === orderId);
      return d.map((v, j) =>
        j === from ? { ...v, loads: v.loads.filter((l) => l.orderId !== orderId) } : j === to ? { ...v, loads: [...v.loads, ...moving] } : v
      );
    });
  const addVehicle = () => data?.trucks[0] && setDraft((d) => [...d, { truckId: data.trucks[0].truckId, loads: [] }]);
  const removeVehicle = (i: number) => setDraft((d) => d.filter((_, j) => j !== i));

  const buildRequest = (pickupDate: string, details: VehicleDetails[]): BookTripRequest => ({
    stopKey,
    pickupDate,
    vehicles: used.map((v, i) => ({
      truckId: v.truckId,
      ...(details[i]?.vehicleNo.trim() ? { vehicleNo: details[i].vehicleNo.trim() } : {}),
      ...(details[i]?.driverPhone.trim() ? { driverPhone: details[i].driverPhone.trim() } : {}),
      loads: toBookingLoads(v.loads),
    })),
  });

  if (!data) {
    return (
      <div className="ui-empty">
        {error ? <span className="text-red-600">{error}</span> : <Loader2 className="h-5 w-5 animate-spin" />}
      </div>
    );
  }

  const { orders, needsSizes, plan } = data;
  // Orders the user may not book (no permission, or booked with another carrier) stay unticked and disabled.
  const bookable = orders.filter((o) => o.canBook);
  const allOn = bookable.length > 0 && bookable.every((o) => selected?.has(o.id));
  const labels = draft.map((v, i) => `vehicle ${i + 1} (${trucksById.get(v.truckId)?.name ?? "?"})`);

  return (
    <div className="space-y-3">
      {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

      <section className="ui-card overflow-hidden">
        <div className="ui-card-header">
          <div className="ui-card-title">
            {data.stop.label}
            {data.stop.channels.map((c) => (
              <ChannelBadge key={c} channel={c} size="sm" />
            ))}
          </div>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-[#737373]" />}
        </div>
        {data.stop.address && <p className="ui-muted px-4 pt-2">{data.stop.address}</p>}
        {edited && (
          <p className="px-4 pt-2 text-xs font-medium text-amber-700">Changing the ticked orders replaces your manual changes with a fresh plan.</p>
        )}
        <div className="overflow-x-auto">
          <table className="ui-table">
            <thead>
              <tr>
                <th className="ui-th w-8">
                  <input type="checkbox" checked={allOn} disabled={bookable.length === 0} onChange={(e) => toggle(bookable.map((o) => o.id), e.target.checked)} aria-label="Tick every order" />
                </th>
                <th className="ui-th">RO/PO</th>
                <th className="ui-th">Platform</th>
                <th className="ui-th text-right">Boxes</th>
                <th className="ui-th text-right">CBM</th>
                <th className="ui-th text-right">CBM + buffer</th>
                <th className="ui-th">Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 && (
                <tr className="ui-tr">
                  <td className="ui-td ui-muted" colSpan={7}>
                    No orders with box sizes waiting at this stop.
                  </td>
                </tr>
              )}
              {orders.map((o) => (
                <tr key={o.id} className="ui-tr">
                  <td className="ui-td">
                    <input
                      type="checkbox"
                      checked={o.canBook && !!selected?.has(o.id)}
                      disabled={!o.canBook}
                      title={o.blockedReason ?? undefined}
                      onChange={(e) => toggle([o.id], e.target.checked)}
                      aria-label={`Plan ${o.roPoNumber}`}
                    />
                  </td>
                  <td className="ui-td ui-mono font-semibold">{o.roPoNumber}</td>
                  <td className="ui-td">
                    <ChannelBadge channel={o.channel} size="sm" />
                  </td>
                  <td className="ui-td ui-mono text-right">{o.boxCount}</td>
                  <td className="ui-td ui-mono text-right">{formatCbm(o.cbm)}</td>
                  <td className="ui-td ui-mono text-right">{formatCbm(o.cbmWithBuffer)}</td>
                  <td className="ui-td ui-muted">
                    {o.blockedReason && <span className="mr-1 font-medium text-amber-700">{o.blockedReason} ·</span>}
                    {o.plannedPickupDate
                      ? `Planned ${formatDateDisplay(o.plannedPickupDate)}${o.courierPartner ? ` · ${o.courierPartner}` : ""}`
                      : "Not booked yet"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ui-card">
        <div className="ui-card-header">
          <div className="ui-card-title">Truck plan</div>
          <div className="flex items-center gap-2">
            {edited && (
              <button type="button" onClick={() => setDraft(draftFrom(best))} className="ui-btn-ghost">
                <RotateCcw className="h-3.5 w-3.5" /> Back to recommended
              </button>
            )}
            {draft.length > 0 && (
              <button type="button" onClick={addVehicle} className="ui-btn-secondary">
                <Plus className="h-3.5 w-3.5" /> Add vehicle
              </button>
            )}
          </div>
        </div>
        <div className="ui-card-body space-y-3">
          {!best && draft.length === 0 ? (
            <p className="text-sm text-[#545454]">{plan.reason || "Nothing to plan."}</p>
          ) : (
            <>
              {best?.method === "greedy" && !edited && (
                <p className="ui-muted">Many orders: this is a quick plan and may not be the cheapest mix.</p>
              )}
              <div className="grid gap-3 lg:grid-cols-2">
                {draft.map((v, i) => (
                  <VehicleCard
                    key={i}
                    index={i}
                    vehicle={check.vehicles[i]}
                    truckId={v.truckId}
                    trucks={data.trucks}
                    vehicleLabels={labels}
                    orderLabel={roOf}
                    over={overVehicles.has(i)}
                    onTruckChange={(t) => setTruck(i, t)}
                    onMoveOrder={(orderId, to) => moveOrder(i, orderId, to)}
                    onRemove={() => removeVehicle(i)}
                  />
                ))}
              </div>
              {!check.ok && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <div className="font-semibold">This plan can&apos;t be booked:</div>
                  <ul className="mt-1 list-disc pl-4">
                    {check.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-line pt-3">
                <div className="text-sm">
                  Total <span className="ui-mono text-base font-semibold text-[#121212]">{formatRupees(totalCost)}</span>
                  <span className="ui-muted ml-2">
                    {used.length} vehicle{used.length === 1 ? "" : "s"}
                    {best && edited && totalCost !== best.totalCost && ` · ${totalCost > best.totalCost ? "+" : "−"}${formatRupees(Math.abs(totalCost - best.totalCost))} vs recommended`}
                  </span>
                </div>
                <button type="button" disabled={!canBook} onClick={() => setBooking(true)} className="ui-btn-primary px-4 py-2">
                  <CalendarPlus className="h-4 w-4" /> Book trip
                </button>
              </div>
            </>
          )}

          {plan.unplaceable.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <div className="font-semibold">Left out of the plan</div>
              <ul className="mt-1 list-disc pl-4">
                {plan.unplaceable.map((u) => (
                  <li key={u.orderId}>
                    <span className="ui-mono">{roOf(u.orderId)}</span>: {u.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {plan.alternatives.length > 0 && best && (
            <div>
              <div className="ui-eyebrow mb-1">Alternatives</div>
              <ul className="space-y-1">
                {plan.alternatives.map((alt, i) => (
                  <li key={i} className="ui-subtle flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
                    <span>
                      {mixLabel(alt)} · <span className="ui-mono font-semibold">{formatRupees(alt.totalCost)}</span>
                      <span className="ml-2 font-medium text-amber-700">+{formatRupees(alt.totalCost - best.totalCost)} vs best</span>
                    </span>
                    <button type="button" onClick={() => setDraft(draftFrom(alt))} className="ui-btn-ghost ui-btn-sm">
                      Use this
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {needsSizes.length > 0 && (
        <section className="ui-card">
          <div className="ui-card-header">
            <div className="ui-card-title">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Needs box sizes
            </div>
            <span className="ui-count">{needsSizes.length}</span>
          </div>
          <div className="ui-card-body">
            <p className="ui-muted mb-2">These orders can&apos;t be planned until every carton has a length, width and height in the consignment app.</p>
            <ul className="flex flex-wrap gap-1.5">
              {needsSizes.map((o) => (
                <li key={o.id} className="ui-chip">
                  <span className="ui-mono">{o.roPoNumber}</span> · {o.channel}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {booking && (
        <BookTripDialog
          stopLabel={data.stop.label}
          vehicles={used.map((v) => ({
            truckName: trucksById.get(v.truckId)?.name ?? "Truck",
            truckNumber: trucksById.get(v.truckId)?.truckNumber ?? "",
            driverContact: trucksById.get(v.truckId)?.driverContact ?? "",
            orders: Array.from(new Set(v.loads.map((l) => roOf(l.orderId)))),
          }))}
          totalCost={totalCost}
          buildRequest={buildRequest}
          onClose={() => setBooking(false)}
          onBooked={(n) => {
            setBooking(false);
            onBooked(n);
          }}
        />
      )}
    </div>
  );
}
