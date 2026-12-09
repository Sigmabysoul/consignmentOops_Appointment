"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Search, Settings2, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import type { PlannerConfig } from "@/lib/local-planner-storage";
import { buildStops, type WarehousePresetLite } from "@/modules/local-planner";
import { apiError } from "./planner-ui";

type Tab = "trucks" | "warehouses" | "rates" | "tolerances";
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "trucks", label: "Trucks" },
  { key: "warehouses", label: "Local warehouses" },
  { key: "rates", label: "Rates" },
  { key: "tolerances", label: "Tolerances" },
];

interface TruckDraft {
  /** Missing until saved. */
  id?: string;
  /** Client key for new rows. */
  key: string;
  name: string;
  capacityCbm: string;
  isActive: boolean;
  /** Registration number: pre-fills the trip's vehicle no. and builds the local Master AWB. */
  truckNumber: string;
  /** Driver's contact number from the contract. */
  driverContact: string;
}

const rateKey = (stopKey: string, truckId: string) => `${stopKey}\u0000${truckId}`;
let newRow = 0;

/**
 * Planner settings: trucks, which warehouse presets are local (grouped into stops by address),
 * the ₹ rate per stop × truck, and the two tolerances. Read-only without the Rate presets permission.
 */
export function PlannerSettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>("trucks");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [presets, setPresets] = useState<WarehousePresetLite[]>([]);
  const [trucks, setTrucks] = useState<TruckDraft[]>([]);
  const [localIds, setLocalIds] = useState<Set<string>>(new Set());
  const [rates, setRates] = useState<Map<string, string>>(new Map());
  const [buffer, setBuffer] = useState("");
  const [overload, setOverload] = useState("");
  const [search, setSearch] = useState("");

  const applyConfig = (config: PlannerConfig) => {
    setTrucks(config.trucks.map((t) => ({ id: t.id, key: t.id, name: t.name, capacityCbm: String(t.capacityCbm), isActive: t.isActive, truckNumber: t.truckNumber ?? "", driverContact: t.driverContact ?? "" })));
    setLocalIds(new Set(config.settings.localPresetIds));
    setRates(new Map(config.rates.map((r) => [rateKey(r.stopKey, r.truckId), String(r.ratePerTrip)])));
    setBuffer(String(config.settings.loadBufferPct));
    setOverload(String(config.settings.overloadPct));
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [sRes, pRes] = await Promise.all([fetch("/api/local-planner/settings"), fetch("/api/local-planner/presets")]);
        if (!sRes.ok) throw new Error(await apiError(sRes, "Could not load planner settings"));
        if (!pRes.ok) throw new Error(await apiError(pRes, "Could not load warehouse presets"));
        const s = await sRes.json();
        const p = await pRes.json();
        if (!alive) return;
        applyConfig(s.config);
        setCanEdit(!!s.canEdit);
        setPresets(Array.isArray(p.presets) ? p.presets : []);
      } catch (err: any) {
        if (alive) setLoadError(err.message || "Could not load planner settings");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const stops = useMemo(() => buildStops(presets, Array.from(localIds)), [presets, localIds]);
  const ratedTrucks = trucks.filter((t) => t.id && t.isActive);
  const visiblePresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter((p) => [p.name, p.code, p.channel, p.city ?? ""].some((x) => x.toLowerCase().includes(q)));
  }, [presets, search]);

  const ro = !canEdit;
  const setTruck = (key: string, patch: Partial<TruckDraft>) => setTrucks((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  const togglePreset = (id: string) =>
    setLocalIds((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setRate = (key: string, value: string) =>
    setRates((m) => {
      const next = new Map(m);
      if (value.trim() === "") next.delete(key);
      else next.set(key, value);
      return next;
    });

  const save = async () => {
    setError(null);
    if (buffer.trim() === "" || overload.trim() === "") {
      setError("Enter both tolerances (0 is allowed)");
      setTab("tolerances");
      return;
    }
    const rateList: Array<{ stopKey: string; truckId: string; ratePerTrip: number }> = [];
    for (const [key, value] of rates) {
      const [stopKey, truckId] = key.split("\u0000");
      const n = Number(value);
      if (!Number.isFinite(n)) {
        setError("Every rate must be a number in ₹ (leave it blank for no rate)");
        setTab("rates");
        return;
      }
      rateList.push({ stopKey, truckId, ratePerTrip: n });
    }
    const body = {
      settings: { localPresetIds: Array.from(localIds), loadBufferPct: Number(buffer), overloadPct: Number(overload) },
      trucks: trucks.map((t, i) => ({
        ...(t.id ? { id: t.id } : {}),
        name: t.name,
        capacityCbm: Number(t.capacityCbm),
        isActive: t.isActive,
        sortOrder: i,
        truckNumber: t.truckNumber.trim() || null,
        driverContact: t.driverContact.trim() || null,
      })),
      rates: rateList,
    };
    setSaving(true);
    try {
      const res = await fetch("/api/local-planner/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await apiError(res, "Could not save planner settings"));
      const data = await res.json();
      applyConfig(data.config);
      showToast("Planner settings saved", "success");
      onSaved();
    } catch (err: any) {
      setError(err.message || "Could not save planner settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-5">
      <div className="ui-overlay" onClick={saving ? undefined : onClose} />
      <div className="ui-dialog z-10 max-w-4xl" role="dialog" aria-modal="true" aria-label="Local planner settings">
        <div className="ui-dialog-header">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-500">
              <Settings2 className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-[#121212]">Local planner settings</h3>
              {ro && !loading && <p className="ui-muted">View only: editing needs the Rate presets permission (Courier settings &amp; rate cards).</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="ui-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-surface-line px-5 py-2">
          <div className="ui-segment">
            {TABS.map((t) => (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`ui-segment-item ${tab === t.key ? "ui-segment-item-active" : ""}`}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-[320px] overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="ui-empty">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : loadError ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{loadError}</div>
          ) : (
            <>
              {tab === "trucks" && (
                <div className="space-y-2">
                  <p className="ui-muted">Truck types you hire locally. Trucks are never deleted: untick Active to stop offering one.</p>
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th className="ui-th">Name</th>
                        <th className="ui-th w-40">Truck number</th>
                        <th className="ui-th w-44">Driver contract no.</th>
                        <th className="ui-th w-32">Capacity (CBM)</th>
                        <th className="ui-th w-20">Active</th>
                        <th className="ui-th w-10" />
                      </tr>
                    </thead>
                    <tbody>
                      {trucks.length === 0 && (
                        <tr className="ui-tr">
                          <td className="ui-td ui-muted" colSpan={6}>
                            No trucks yet.
                          </td>
                        </tr>
                      )}
                      {trucks.map((t) => (
                        <tr key={t.key} className="ui-tr">
                          <td className="ui-td">
                            <input value={t.name} disabled={ro} onChange={(e) => setTruck(t.key, { name: e.target.value })} placeholder="e.g. Tata Ace" className="ui-input" />
                          </td>
                          <td className="ui-td">
                            <input
                              value={t.truckNumber}
                              disabled={ro}
                              maxLength={20}
                              onChange={(e) => setTruck(t.key, { truckNumber: e.target.value.toUpperCase() })}
                              placeholder="KA01AB1234"
                              title="Registration number: fills the trip's vehicle no. and builds the Master AWB (date + truck number)"
                              className="ui-input ui-mono"
                            />
                          </td>
                          <td className="ui-td">
                            <input
                              type="tel"
                              inputMode="tel"
                              value={t.driverContact}
                              disabled={ro}
                              maxLength={40}
                              onChange={(e) => setTruck(t.key, { driverContact: e.target.value })}
                              placeholder="98765 43210"
                              title="The driver's contact number on the contract: fills the trip's driver phone"
                              className="ui-input ui-mono"
                            />
                          </td>
                          <td className="ui-td">
                            <input
                              type="number"
                              min={0}
                              step="0.1"
                              value={t.capacityCbm}
                              disabled={ro}
                              onChange={(e) => setTruck(t.key, { capacityCbm: e.target.value })}
                              className="ui-input ui-mono"
                            />
                          </td>
                          <td className="ui-td">
                            <input type="checkbox" checked={t.isActive} disabled={ro} onChange={(e) => setTruck(t.key, { isActive: e.target.checked })} aria-label="Active" />
                          </td>
                          <td className="ui-td">
                            {!t.id && !ro && (
                              <button type="button" onClick={() => setTrucks((ts) => ts.filter((x) => x.key !== t.key))} className="ui-icon-btn h-7 w-7" title="Remove this new truck">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!ro && (
                    <button
                      type="button"
                      onClick={() => setTrucks((ts) => [...ts, { key: `new-${++newRow}`, name: "", capacityCbm: "", isActive: true, truckNumber: "", driverContact: "" }])}
                      className="ui-btn-secondary"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add truck
                    </button>
                  )}
                </div>
              )}

              {tab === "warehouses" && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#a3a3a3]" />
                      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, channel or city" className="ui-input pl-8" />
                    </div>
                    <div className="ui-muted">
                      {localIds.size} of {presets.length} presets marked local
                    </div>
                    <ul className="max-h-[360px] space-y-0.5 overflow-y-auto rounded-md border border-surface-line p-1">
                      {visiblePresets.length === 0 && <li className="ui-muted px-2 py-3 text-center">No presets match.</li>}
                      {visiblePresets.map((p) => (
                        <li key={p.id}>
                          <label className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-[13px] ${ro ? "" : "cursor-pointer hover:bg-[#f5f5f7]"}`}>
                            <input type="checkbox" className="mt-0.5" checked={localIds.has(p.id)} disabled={ro} onChange={() => togglePreset(p.id)} />
                            <span className="min-w-0">
                              <span className="font-medium text-[#121212]">{p.name}</span>
                              <span className="ui-muted ml-2">
                                {p.channel}
                                {p.city ? ` · ${p.city}` : ""}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="ui-eyebrow mb-1">Resulting stops ({stops.length})</div>
                    <p className="ui-muted mb-2">Presets with the same address are one pickup stop.</p>
                    {stops.length === 0 ? (
                      <p className="ui-muted">No local warehouses chosen yet.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {stops.map((s) => (
                          <li key={s.stopKey} className="ui-subtle px-3 py-2 text-xs">
                            <div className="font-semibold text-[#2b2b2b]">{s.label}</div>
                            {s.address && <div className="ui-muted">{s.address}</div>}
                            <div className="mt-1 flex flex-wrap gap-1">
                              {s.presetNames.map((n) => (
                                <span key={n} className="ui-chip">
                                  {n}
                                </span>
                              ))}
                              {s.channels.map((c) => (
                                <span key={c} className="ui-chip">
                                  {c}
                                </span>
                              ))}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {tab === "rates" && (
                <div className="space-y-2">
                  <p className="ui-muted">₹ per trip for each stop and truck. Leave blank when that truck is not offered at the stop. New trucks appear here once saved.</p>
                  {stops.length === 0 || ratedTrucks.length === 0 ? (
                    <p className="text-sm text-[#545454]">
                      {stops.length === 0 ? "Choose local warehouses first." : "Add and save an active truck first."}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="ui-table">
                        <thead>
                          <tr>
                            <th className="ui-th">Stop</th>
                            {ratedTrucks.map((t) => (
                              <th key={t.key} className="ui-th w-36">
                                {t.name}
                                <span className="ui-muted ml-1 font-normal">{t.capacityCbm} CBM</span>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {stops.map((s) => (
                            <tr key={s.stopKey} className="ui-tr">
                              <td className="ui-td text-[13px] font-medium">{s.label}</td>
                              {ratedTrucks.map((t) => {
                                const key = rateKey(s.stopKey, t.id!);
                                return (
                                  <td key={t.key} className="ui-td">
                                    <div className="relative">
                                      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-[#737373]">₹</span>
                                      <input
                                        type="number"
                                        min={0}
                                        step="1"
                                        value={rates.get(key) ?? ""}
                                        disabled={ro}
                                        onChange={(e) => setRate(key, e.target.value)}
                                        placeholder="No rate"
                                        className="ui-input ui-mono pl-6"
                                        aria-label={`Rate for ${t.name} at ${s.label}`}
                                      />
                                    </div>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {tab === "tolerances" && (
                <div className="grid max-w-xl gap-4 sm:grid-cols-2">
                  <div>
                    <label className="ui-label" htmlFor="lp-buffer">
                      Load buffer (%)
                    </label>
                    <input id="lp-buffer" type="number" min={0} max={50} step="0.5" value={buffer} disabled={ro} onChange={(e) => setBuffer(e.target.value)} className="ui-input ui-mono" />
                    <p className="ui-muted mt-1">Added to every order&apos;s CBM for packing gaps (0 to 50).</p>
                  </div>
                  <div>
                    <label className="ui-label" htmlFor="lp-overload">
                      Overload allowance (%)
                    </label>
                    <input id="lp-overload" type="number" min={0} max={10} step="0.5" value={overload} disabled={ro} onChange={(e) => setOverload(e.target.value)} className="ui-input ui-mono" />
                    <p className="ui-muted mt-1">How far past its capacity a truck may be loaded (0 to 10). Loads above 100% are marked Tight.</p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="ui-dialog-footer">
          <div className="min-w-0 flex-1">{error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}</div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="ui-btn-secondary">
              Close
            </button>
            {canEdit && !loadError && (
              <button type="button" onClick={save} disabled={saving || loading} className="ui-btn-primary">
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
