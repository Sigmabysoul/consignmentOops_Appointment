"use client";

/**
 * Local planner: Ready-to-pickup orders at the warehouses marked local, grouped into stops by
 * address. Pick a stop, tick orders, adjust the cheapest truck plan if needed and book the trip.
 * Settings (trucks, local warehouses, rates, tolerances) open from the top right.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Settings2, Truck } from "lucide-react";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { useShellData } from "@/components/shell/use-shell-data";
import { StopList } from "@/components/local-planner/StopList";
import { StopPlanPanel } from "@/components/local-planner/StopPlanPanel";
import { TripsList } from "@/components/local-planner/TripsList";
import { PlannerSettingsDialog } from "@/components/local-planner/PlannerSettingsDialog";
import { apiError, type OverviewResponse } from "@/components/local-planner/planner-ui";

export default function LocalPlannerPage() {
  const router = useRouter();
  const { user: shellUser, counts: shellCounts, refreshCounts } = useShellData();
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stopKey, setStopKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Bumped after a booking, cancel or settings change: re-plans the stop and reloads the trips. */
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/local-planner/overview");
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) throw new Error(await apiError(res, "Could not load the local planner"));
      const data: OverviewResponse = await res.json();
      setOverview(data);
      setStopKey((cur) => (cur && data.stops.some((s) => s.stopKey === cur) ? cur : data.stops[0]?.stopKey ?? null));
    } catch (err: any) {
      setError(err.message || "Could not load the local planner");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (shellUser) load();
  }, [shellUser, load]);

  const changed = () => {
    setVersion((v) => v + 1);
    load();
    refreshCounts();
  };

  if (!shellUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-page">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
      </div>
    );
  }

  const stops = overview?.stops ?? [];

  return (
    <AppShell user={shellUser} counts={shellCounts} crumbs={["Local planner"]}>
      <div className="ui-card overflow-hidden">
        <PageHeader
          icon={Truck}
          title="Local planner"
          description="Plan the cheapest local trucks for orders at mainly-local warehouses, then book the trip."
          actions={
            <>
              <button type="button" onClick={changed} className="ui-btn-secondary h-9 px-3 text-[13px]" title="Refresh">
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
              <button type="button" onClick={() => setSettingsOpen(true)} className="ui-btn-primary h-9 px-3 text-[13px]">
                <Settings2 className="h-4 w-4" /> Settings
              </button>
            </>
          }
        />

        {error && <div className="m-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

        {!overview ? (
          !error && (
            <div className="ui-empty">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )
        ) : stops.length === 0 ? (
          <>
            <div className="ui-empty">
              <Truck className="h-8 w-8 text-[#a3a3a3]" />
              <div className="text-[15px] font-semibold text-[#2b2b2b]">No local warehouses chosen yet</div>
              <p className="max-w-md">
                Open Settings, mark the warehouse presets you pick up from locally, then add your trucks and their rates.
              </p>
              <button type="button" onClick={() => setSettingsOpen(true)} className="ui-btn-primary mt-2 px-4 py-2">
                <Settings2 className="h-4 w-4" /> Open Settings
              </button>
            </div>
            {/* Trips booked before the warehouses were unmarked stay reachable. */}
            <div className="bg-[#fbfbfc] p-3">
              <TripsList refreshKey={version} onChanged={changed} />
            </div>
          </>
        ) : (
          <div className="flex flex-col md:flex-row">
            <StopList stops={stops} selected={stopKey} onSelect={setStopKey} />
            <main className="min-w-0 flex-1 space-y-3 bg-[#fbfbfc] p-3">
              {stopKey && (
                <StopPlanPanel
                  key={`${stopKey}:${version}`}
                  stopKey={stopKey}
                  tolerances={overview.tolerances}
                  onBooked={changed}
                />
              )}
              <TripsList refreshKey={version} onChanged={changed} />
            </main>
          </div>
        )}
      </div>

      {settingsOpen && <PlannerSettingsDialog onClose={() => setSettingsOpen(false)} onSaved={changed} />}
    </AppShell>
  );
}
