"use client";

/**
 * Dashboard (home page): the whole logistics pipeline on one screen.
 *   Order pipeline: Before pickup → Pickup planning → Appointment & delivery; every figure opens
 *   the page that lists those orders.
 *   Right column: approvals (junior / senior) and today's work.
 *   Below: per-platform breakdown and shortcuts.
 */
import React from "react";
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileWarning,
  FolderOpen,
  Hourglass,
  Kanban,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Truck,
} from "lucide-react";
import type { DashboardStats, SessionUser } from "@/lib/types";
import { PLATFORMS } from "@/components/shell/platforms";
import { CONSIGNMENT_APP_URL, targetHref, type NavTarget } from "@/components/shell/nav-config";

interface DashboardViewProps {
  user: SessionUser;
  stats: DashboardStats | null;
  pendingApprovals: number | null;
  onNavigate: (target: NavTarget) => void;
  onSelectPlatform: (code: string) => void;
  onOpenPresets: () => void;
}

type Tone = "default" | "alert" | "warn" | "good";

function StatTile({
  label,
  value,
  target,
  onNavigate,
  tone = "default",
  hint,
}: {
  label: string;
  value: number | undefined;
  target: NavTarget;
  onNavigate: (t: NavTarget) => void;
  tone?: Tone;
  hint?: string;
}) {
  const hot = typeof value === "number" && value > 0;
  const valueClass =
    hot && tone === "alert" ? "text-brand-600" : hot && tone === "warn" ? "text-amber-600" : hot && tone === "good" ? "text-emerald-700" : "text-[#2b2b2b]";
  return (
    <a
      href={targetHref(target)}
      onClick={(e) => {
        e.preventDefault();
        onNavigate(target);
      }}
      title={hint}
      className="group block rounded-lg border border-transparent bg-white px-3.5 py-3 transition hover:border-surface-line hover:shadow-card"
    >
      <div className="flex items-center justify-between gap-2 text-[12px] text-[#454545]">
        <span className="flex items-center gap-1.5 truncate">
          {hot && tone === "alert" && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />}
          {label}
        </span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#a3a3a3] transition group-hover:translate-x-0.5 group-hover:text-[#2b2b2b]" />
      </div>
      <div className={`mt-1 text-[22px] font-semibold tabular-nums leading-7 ${valueClass}`}>
        {typeof value === "number" ? value.toLocaleString("en-IN") : <span className="inline-block h-6 w-10 animate-pulse rounded bg-[#efefef]" />}
      </div>
    </a>
  );
}

function Stage({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <div className="relative flex flex-col rounded-xl bg-[#f8f6f1] p-1.5">
      <div className="flex items-center gap-2 px-2 pb-2 pt-1.5 text-[14px] font-semibold text-[#2b2b2b]">
        <Icon className="h-4 w-4 text-[#454545]" />
        {title}
      </div>
      <div className="flex flex-1 flex-col gap-1.5">{children}</div>
    </div>
  );
}

function Card({ title, subtitle, action, children, className = "" }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`ui-card p-4 ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#2b2b2b]">{title}</h2>
          {subtitle && <p className="text-[13px] text-[#737373]">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DashboardView({ user, stats, pendingApprovals, onNavigate, onSelectPlatform, onOpenPresets }: DashboardViewProps) {
  const s = stats || ({} as Partial<DashboardStats>);
  const globals = user.globalPermissions || [];
  const isSenior = globals.includes("logistics.senior");
  const isJunior = !isSenior && globals.includes("logistics.junior");
  const firstName = (user.name || user.username || "").split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const attention = (s.bookingMissedCount || 0) + (s.bookingUnplannedCount || 0) + (s.appointmentNoSlipCount || 0);

  const platformRows = PLATFORMS.filter((p) => p.code !== "ALL")
    .map((p) => ({
      ...p,
      upcoming: s.upcomingChannelCounts?.[p.code] || 0,
      ready: s.bookingChannelCounts?.[p.code] || 0,
      appointment: s.appointmentChannelCounts?.[p.code] || 0,
    }))
    .filter((p) => p.upcoming + p.ready + p.appointment > 0);
  const maxRow = Math.max(1, ...platformRows.map((p) => p.upcoming + p.ready + p.appointment));

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {/* Greeting */}
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div>
          <h1 className="text-[20px] font-semibold text-[#121212]">
            {greeting}{firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="text-[13px] text-[#737373]">
            {stats
              ? attention > 0
                ? `${attention} order${attention === 1 ? "" : "s"} need${attention === 1 ? "s" : ""} action today.`
                : "Nothing is waiting on you right now."
              : "Loading the live pipeline…"}
          </p>
        </div>
        <button type="button" onClick={() => onNavigate({ view: "booking", date: "unplanned" })} className="ui-btn-primary h-9 px-4 text-[13px]">
          <Truck className="h-4 w-4" /> Book pickups
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
        {/* Order pipeline */}
        <Card title="Order pipeline" subtitle="Live: every open order on your platforms">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Stage icon={ClipboardList} title="Before pickup">
              <StatTile label="Upcoming (not packed)" value={s.upcomingCount} target={{ view: "upcoming" }} onNavigate={onNavigate} hint="New and In Processing orders not fully packed yet" />
              <StatTile label="Ready to pickup" value={s.bookingCount} target={{ view: "booking" }} onNavigate={onNavigate} hint="Fully packed, not picked up yet" />
            </Stage>
            <Stage icon={Truck} title="Pickup planning">
              <StatTile label="Not booked yet" value={s.bookingUnplannedCount} target={{ view: "booking", date: "unplanned" }} onNavigate={onNavigate} tone="alert" hint="Packed but no planned pickup date" />
              <StatTile label="Missed pickup" value={s.bookingMissedCount} target={{ view: "booking", date: "overdue" }} onNavigate={onNavigate} tone="alert" hint="Planned day passed, the truck didn't come: reschedule" />
              <StatTile label="Pickup today" value={s.bookingTodayCount} target={{ view: "booking", date: "today" }} onNavigate={onNavigate} tone="good" />
            </Stage>
            <Stage icon={CalendarCheck2} title="Appointment & delivery">
              <StatTile label="Picked up, no slip" value={s.appointmentNoSlipCount} target={{ view: "appointment", appt: "no_slip" }} onNavigate={onNavigate} tone="alert" hint="In transit without an appointment slip: book the appointment" />
              <StatTile label="Appointment booked" value={s.appointmentBookedCount} target={{ view: "appointment", appt: "booked" }} onNavigate={onNavigate} />
              <StatTile label="POD pending" value={s.appointmentPodPendingCount} target={{ view: "appointment", appt: "pod_pending" }} onNavigate={onNavigate} tone="warn" hint="Delivered, proof of delivery still to upload" />
            </Stage>
          </div>
        </Card>

        {/* Right column */}
        <div className="flex flex-col gap-4">
          {(isSenior || isJunior) && (
            <Card title="Approvals" subtitle={isSenior ? "Junior logistics changes" : "Your changes"}>
              {isSenior ? (
                <a
                  href="/approvals"
                  className={`flex items-center justify-between rounded-lg border px-3.5 py-3 transition hover:shadow-card ${
                    pendingApprovals ? "border-amber-200 bg-amber-50" : "border-surface-line bg-white"
                  }`}
                >
                  <span>
                    <span className="block text-[12px] text-[#454545]">Needs your approval</span>
                    <span className={`block text-[22px] font-semibold tabular-nums ${pendingApprovals ? "text-amber-700" : "text-[#2b2b2b]"}`}>{pendingApprovals ?? "–"}</span>
                  </span>
                  <span className="flex items-center gap-1 text-[12px] font-semibold text-[#2b2b2b]">
                    {pendingApprovals ? <ShieldAlert className="h-4 w-4 text-amber-600" /> : <ShieldCheck className="h-4 w-4 text-emerald-600" />}
                    Review <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </a>
              ) : (
                <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-[12px] leading-snug text-amber-800">
                  You&apos;re a junior logistics manager: your changes are saved straight away and marked &ldquo;Needs approval&rdquo; until the senior approves them.
                </p>
              )}
            </Card>
          )}

          <Card title="Today" subtitle="Pickups and appointments to chase">
            <div className="divide-y divide-surface-line overflow-hidden rounded-lg border border-surface-line">
              {[
                { label: "Missed pickups to reschedule", value: s.bookingMissedCount, icon: AlertTriangle, tone: "text-brand-600", target: { view: "booking", date: "overdue" } as NavTarget },
                { label: "Trucks due today", value: s.bookingTodayCount, icon: Truck, tone: "text-ink-700", target: { view: "booking", date: "today" } as NavTarget },
                { label: "Trucks due tomorrow", value: s.bookingTomorrowCount, icon: CalendarClock, tone: "text-ink-700", target: { view: "booking", date: "tomorrow" } as NavTarget },
                { label: "Appointments to book", value: s.appointmentNoSlipCount, icon: FileWarning, tone: "text-brand-600", target: { view: "appointment", appt: "no_slip" } as NavTarget },
              ].map((r) => (
                <a
                  key={r.label}
                  href={targetHref(r.target)}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(r.target);
                  }}
                  className="flex items-center gap-2.5 bg-white px-3 py-2.5 text-[13px] text-[#2b2b2b] transition hover:bg-[#fafafa]"
                >
                  <r.icon className={`h-4 w-4 shrink-0 ${r.value ? r.tone : "text-[#c4c4c4]"}`} />
                  <span className="flex-1 truncate">{r.label}</span>
                  <span className={`text-[14px] font-semibold tabular-nums ${r.value ? "text-[#121212]" : "text-[#a3a3a3]"}`}>{r.value ?? "–"}</span>
                  <ChevronRight className="h-3.5 w-3.5 text-[#a3a3a3]" />
                </a>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)]">
        {/* Platforms */}
        <Card title="By platform" subtitle="Open orders per platform · click a platform to filter every page">
          {platformRows.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-[#737373]">{stats ? "No open orders." : "Loading…"}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-[#737373]">
                    <th className="pb-2 font-medium">Platform</th>
                    <th className="pb-2 text-right font-medium">Upcoming</th>
                    <th className="pb-2 text-right font-medium">Ready</th>
                    <th className="pb-2 text-right font-medium">Appointment</th>
                    <th className="hidden pb-2 pl-4 font-medium sm:table-cell">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-line">
                  {platformRows.map((p) => {
                    const total = p.upcoming + p.ready + p.appointment;
                    return (
                      <tr key={p.code} className="cursor-pointer transition hover:bg-[#fafafa]" onClick={() => onSelectPlatform(p.code)}>
                        <td className="py-2.5">
                          <span className="flex items-center gap-2 font-medium text-[#2b2b2b]">
                            <span className={`h-2 w-2 rounded-full ${p.dot}`} />
                            {p.name}
                          </span>
                        </td>
                        <td className="py-2.5 text-right tabular-nums">{p.upcoming}</td>
                        <td className="py-2.5 text-right tabular-nums">{p.ready}</td>
                        <td className="py-2.5 text-right tabular-nums">{p.appointment}</td>
                        <td className="hidden w-[30%] py-2.5 pl-4 sm:table-cell">
                          <div className="flex h-2 overflow-hidden rounded-full bg-[#f0f0f0]" title={`${total} open`}>
                            <span className="bg-ink-300" style={{ width: `${(p.upcoming / maxRow) * 100}%` }} />
                            <span className="bg-ink-600" style={{ width: `${(p.ready / maxRow) * 100}%` }} />
                            <span className="bg-brand-400" style={{ width: `${(p.appointment / maxRow) * 100}%` }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mt-2 hidden items-center gap-3 text-[11px] text-[#737373] sm:flex">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-ink-300" /> Upcoming</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-ink-600" /> Ready to pickup</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-400" /> Appointment</span>
              </div>
            </div>
          )}
        </Card>

        {/* Shortcuts */}
        <Card title="Shortcuts">
          <div className="divide-y divide-surface-line">
            {[
              { label: "Documents & RO vault", icon: FolderOpen, href: "/documents" },
              { label: "Kanban board", icon: Kanban, target: { view: "kanban" } as NavTarget },
              { label: "Upcoming orders", icon: Hourglass, target: { view: "upcoming" } as NavTarget },
              { label: "Rate presets", icon: Sliders, action: onOpenPresets },
              { label: "Open consignment app", icon: ExternalLink, href: CONSIGNMENT_APP_URL, external: true },
            ].map((r) => {
              const inner = (
                <>
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#f2f3f5] text-ink-700">
                    <r.icon className="h-4 w-4" />
                  </span>
                  <span className="flex-1 text-[14px] text-[#2b2b2b]">{r.label}</span>
                  <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
                </>
              );
              const cls = "flex w-full cursor-pointer items-center gap-3 py-2.5 text-left transition hover:opacity-80";
              if (r.action) return <button key={r.label} type="button" onClick={r.action} className={cls}>{inner}</button>;
              if (r.target)
                return (
                  <a key={r.label} href={targetHref(r.target)} onClick={(e) => { e.preventDefault(); onNavigate(r.target!); }} className={cls}>
                    {inner}
                  </a>
                );
              return (
                <a key={r.label} href={r.href} {...(r.external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={cls}>
                  {inner}
                </a>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
}
