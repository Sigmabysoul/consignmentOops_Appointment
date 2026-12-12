"use client";

/**
 * Delivered: the team's record of every order they got delivered. Each order is shown as a won
 * delivery: its road (picked up → appointment → delivered), how hard it was (appointment moves,
 * failed attempts), who worked on it, and the full history of every change.
 */
import React, { useMemo, useState } from "react";
import {
  Award,
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  Flame,
  History,
  PackageCheck,
  Sparkles,
  Trophy,
  Truck,
  Users,
  Zap,
} from "lucide-react";
import type { AppointmentOrder } from "@/lib/types";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { formatDateDisplay } from "@/lib/date-utils";
import { daysBetween } from "@/lib/appointment-status";
import { getPodRecord, podFileUrl } from "@/lib/pod";
import { consignmentOrderUrl } from "@/components/shell/nav-config";
import { JourneyDialog, initialsOf } from "@/components/appointment/OrderJourney";

interface Props {
  orders: AppointmentOrder[];
  isLoading: boolean;
  page: number;
  totalOrders: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  onOpenOrderDrawer: (order: AppointmentOrder) => void;
  /** Which record list: Delivered (default), GRN (GRN flagged an issue) or Archived (after the GRN). */
  variant?: "delivered" | "grn" | "archived";
}

const VARIANT_COPY = {
  delivered: {
    banner: "from-emerald-600 via-emerald-500 to-teal-500 border-emerald-200",
    eyebrow: "Delivered · well done team",
    noun: "delivered",
    sub: "Every one of them picked up, booked, chased and delivered with its POD.",
    empty: "No deliveries match",
    emptyHint: "Orders land here once they are marked delivered with the POD.",
    loading: "Loading deliveries…",
  },
  grn: {
    banner: "from-rose-600 via-rose-500 to-orange-500 border-rose-200",
    eyebrow: "GRN · issues flagged",
    noun: "with a GRN issue",
    sub: "Delivered, but the client's GRN flagged a shortage or damage. The main app's GRN desk resolves them.",
    empty: "No GRN issues",
    emptyHint: "Delivered orders whose GRN flags a shortage or damage land here.",
    loading: "Loading GRN orders…",
  },
  archived: {
    banner: "from-slate-700 via-slate-600 to-slate-500 border-slate-300",
    eyebrow: "Archived · closed after the GRN",
    noun: "archived",
    sub: "Delivered and closed: the GRN came back clear or its issue was resolved. Read-only.",
    empty: "No archived orders match",
    emptyHint: "Orders land here once the main app archives them after the GRN.",
    loading: "Loading archived orders…",
  },
} as const;

function failedAttempts(o: AppointmentOrder): number {
  return (o.journey?.events || []).filter((e) => e.field === "courierStatus" && /undelivered/i.test(e.to || "")).length;
}

function badgesOf(o: AppointmentOrder) {
  const out: Array<{ icon: React.ComponentType<{ className?: string }>; label: string; cls: string; hint: string }> = [];
  const moves = o.journey?.appointmentReschedules || 0;
  const failed = failedAttempts(o);
  const days = daysBetween(o.actualPickupDate, o.deliveryDate);
  if (moves >= 2) out.push({ icon: Flame, label: `Hard-won · appointment moved ${moves}×`, cls: "border-orange-200 bg-orange-50 text-orange-800", hint: "Delivered after the appointment was moved again and again" });
  else if (moves === 1) out.push({ icon: Award, label: "Rebooked once and delivered", cls: "border-amber-200 bg-amber-50 text-amber-800", hint: "The appointment moved once" });
  if (failed > 0) out.push({ icon: Award, label: `Delivered after ${failed} failed attempt${failed === 1 ? "" : "s"}`, cls: "border-rose-200 bg-rose-50 text-rose-800", hint: "It was Undelivered before" });
  if (days !== null && days <= 3) out.push({ icon: Zap, label: `Delivered in ${days === 0 ? "under a day" : `${days} day${days === 1 ? "" : "s"}`}`, cls: "border-sky-200 bg-sky-50 text-sky-800", hint: "Picked up to delivered" });
  if (moves === 0 && failed === 0) out.push({ icon: Sparkles, label: "First-time delivery", cls: "border-emerald-200 bg-emerald-50 text-emerald-800", hint: "No reschedule, no failed attempt" });
  return out;
}

export function DeliveredView({ orders, isLoading, page, totalOrders, totalPages, onPageChange, onOpenOrderDrawer, variant = "delivered" }: Props) {
  const copy = VARIANT_COPY[variant];
  const [story, setStory] = useState<AppointmentOrder | null>(null);

  const pageStats = useMemo(() => {
    const days = orders.map((o) => daysBetween(o.actualPickupDate, o.deliveryDate)).filter((d): d is number => d !== null);
    const moves = orders.reduce((n, o) => n + (o.journey?.appointmentReschedules || 0), 0);
    const hardWon = orders.filter((o) => (o.journey?.appointmentReschedules || 0) >= 2 || failedAttempts(o) > 0).length;
    const people = new Map<string, number>();
    for (const o of orders) for (const p of o.journey?.people || []) if (p.name !== "System") people.set(p.name, (people.get(p.name) || 0) + p.count);
    return {
      avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
      moves,
      hardWon,
      heroes: [...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    };
  }, [orders]);

  return (
    <div className="space-y-3">
      {/* Trophy banner */}
      <div className={`relative overflow-hidden rounded-xl border bg-gradient-to-br p-5 text-white shadow-sm ${copy.banner}`}>
        <Trophy className="pointer-events-none absolute -right-6 -top-6 h-40 w-40 rotate-12 text-white/10" />
        <div className="relative flex flex-wrap items-center gap-5">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30">
            <Trophy className="h-8 w-8 text-amber-200" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-100">{copy.eyebrow}</div>
            <div className="text-3xl font-black tabular-nums tracking-tight">
              {totalOrders.toLocaleString("en-IN")} <span className="text-lg font-bold text-emerald-50">order{totalOrders === 1 ? "" : "s"} {copy.noun}</span>
            </div>
            <div className="text-[12px] text-emerald-50/90">{copy.sub}</div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <BannerStat value={pageStats.avgDays ?? "—"} label="avg days in transit" />
            <BannerStat value={pageStats.moves} label="appointment moves beaten" />
            <BannerStat value={pageStats.hardWon} label="hard-won deliveries" />
          </div>
        </div>
        {pageStats.heroes.length > 0 && (
          <div className="relative mt-4 flex flex-wrap items-center gap-2 border-t border-white/20 pt-3 text-[12px]">
            <Users className="h-4 w-4 text-emerald-100" />
            <span className="text-emerald-50">Most work on these deliveries:</span>
            {pageStats.heroes.map(([name, n]) => (
              <span key={name} className="inline-flex items-center gap-1.5 rounded-full bg-white/15 py-0.5 pl-0.5 pr-2 ring-1 ring-white/25">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[9px] font-bold text-emerald-700">{initialsOf(name)}</span>
                <span className="font-semibold">{name}</span>
                <span className="text-emerald-100">{n} changes</span>
              </span>
            ))}
          </div>
        )}
        <div className="relative mt-2 text-[10.5px] text-emerald-100/80">Stats on the right are for the orders on this page.</div>
      </div>

      {isLoading ? (
        <div className="ui-card flex items-center justify-center py-20 text-sm text-slate-500">
          <span className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-600" /> {copy.loading}
        </div>
      ) : orders.length === 0 ? (
        <div className="ui-card ui-empty">
          <Trophy className="h-8 w-8 text-slate-300" />
          <p className="font-medium text-slate-700">{copy.empty}</p>
          <p className="ui-muted">{copy.emptyHint}</p>
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {orders.map((o) => (
            <DeliveredCard key={o.id} order={o} onStory={() => setStory(o)} onDetails={() => onOpenOrderDrawer(o)} />
          ))}
        </div>
      )}

      {totalOrders > 0 && (
        <div className="ui-card flex items-center justify-between gap-3 px-4 py-2.5 text-xs text-slate-600">
          <div className="tabular-nums">
            Page <b className="text-slate-900">{page}</b> of <b className="text-slate-900">{totalPages}</b> · {totalOrders} {copy.noun}
          </div>
          <div className="flex gap-1.5">
            <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="ui-btn-secondary ui-btn-sm">
              Previous
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className="ui-btn-secondary ui-btn-sm">
              Next
            </button>
          </div>
        </div>
      )}

      {story?.journey && <JourneyDialog journey={story.journey} roPoNumber={story.roPoNumber} onClose={() => setStory(null)} />}
    </div>
  );
}

function BannerStat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="min-w-[88px] rounded-lg bg-white/15 px-3 py-2 ring-1 ring-white/25">
      <div className="text-xl font-black tabular-nums">{value}</div>
      <div className="text-[10px] leading-tight text-emerald-50">{label}</div>
    </div>
  );
}

function DeliveredCard({ order: o, onStory, onDetails }: { order: AppointmentOrder; onStory: () => void; onDetails: () => void }) {
  const j = o.journey;
  const pod = getPodRecord(o.customData);
  const transitDays = daysBetween(o.actualPickupDate, o.deliveryDate);
  const grnIssue = /issue/i.test(o.grnStatus || "") || /issue/i.test(o.status || "");
  const badges = badgesOf(o);
  const steps = [
    { icon: PackageCheck, label: "Picked up", date: o.actualPickupDate },
    { icon: CalendarCheck2, label: j?.appointmentReschedules ? `Appointment (moved ${j.appointmentReschedules}×)` : "Appointment", date: o.appointmentDate },
    { icon: CheckCircle2, label: "Delivered", date: o.deliveryDate },
  ];
  return (
    <article className="ui-card relative overflow-hidden border-emerald-100">
      <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-emerald-400 to-teal-500" />
      <div className="space-y-3 p-4 pl-5">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="ui-mono text-[15px] font-bold text-slate-900">{o.roPoNumber}</span>
              <ChannelBadge channel={o.channel} size="sm" />
            </div>
            <div className="mt-0.5 truncate text-[12px] text-slate-600">{o.warehouseName || "—"}</div>
          </div>
          <div className="text-right">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
              <CheckCircle2 className="h-3.5 w-3.5" /> Delivered {formatDateDisplay(o.deliveryDate)}
            </span>
            {transitDays !== null && <div className="mt-1 text-[11px] text-slate-500">{transitDays === 0 ? "same day" : `${transitDays} day${transitDays === 1 ? "" : "s"}`} on the road</div>}
          </div>
        </header>

        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {badges.map((b) => (
              <span key={b.label} title={b.hint} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${b.cls}`}>
                <b.icon className="h-3 w-3" /> {b.label}
              </span>
            ))}
          </div>
        )}

        {/* The road */}
        <ol className="grid grid-cols-3 gap-1">
          {steps.map((s, i) => (
            <li key={s.label} className="relative">
              {i > 0 && <span className="absolute -left-1 top-3 h-px w-2 bg-emerald-300" />}
              <div className="flex items-center gap-1.5 rounded-lg bg-emerald-50/70 px-2 py-1.5">
                <s.icon className="h-4 w-4 shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <div className="truncate text-[10.5px] text-slate-500">{s.label}</div>
                  <div className="text-[12px] font-semibold tabular-nums text-slate-800">{s.date ? formatDateDisplay(s.date) : "—"}</div>
                </div>
              </div>
            </li>
          ))}
        </ol>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
          <dt className="flex items-center gap-1 text-slate-500">
            <Truck className="h-3.5 w-3.5" /> Courier · AWB
          </dt>
          <dd className="truncate text-right font-medium text-slate-800">
            {o.courierPartner || "—"} {o.trackingId ? <span className="ui-mono text-slate-600">· {o.trackingId}</span> : null}
          </dd>
          {o.appointmentId && (
            <>
              <dt className="text-slate-500">Appointment ID</dt>
              <dd className="ui-mono truncate text-right text-slate-800">{o.appointmentId}</dd>
            </>
          )}
          {grnIssue && (
            <>
              <dt className="text-slate-500">GRN</dt>
              <dd className="truncate text-right font-semibold text-rose-700">{o.grnStatus || "GRN issue"}</dd>
            </>
          )}
        </dl>

        {j && j.totalChanges > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-[11.5px]">
            <History className="h-3.5 w-3.5 text-slate-500" />
            <span className="text-slate-700">
              <b>{j.totalChanges}</b> change{j.totalChanges === 1 ? "" : "s"} by
            </span>
            <div className="flex -space-x-1.5">
              {j.people.slice(0, 5).map((p) => (
                <span
                  key={p.name}
                  title={`${p.name}: ${p.count} change${p.count === 1 ? "" : "s"}`}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-[9px] font-bold text-white ring-2 ring-white"
                >
                  {initialsOf(p.name)}
                </span>
              ))}
            </div>
            {j.people.length > 5 && <span className="text-slate-500">+{j.people.length - 5}</span>}
            <button type="button" onClick={onStory} className="ml-auto font-semibold text-emerald-700 hover:underline">
              Full story →
            </button>
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-end gap-1">
          {pod && (
            <a href={podFileUrl(o.id)} target="_blank" rel="noopener noreferrer" className="ui-btn-ghost ui-btn-sm text-emerald-700">
              <ExternalLink className="h-3 w-3" /> View POD
            </a>
          )}
          <button type="button" onClick={onDetails} className="ui-btn-ghost ui-btn-sm">
            Details
          </button>
          <a href={consignmentOrderUrl(o.roPoNumber)} target="_blank" rel="noopener noreferrer" className="ui-btn-ghost ui-btn-sm">
            Consignment <ExternalLink className="h-3 w-3" />
          </a>
        </footer>
      </div>
    </article>
  );
}
