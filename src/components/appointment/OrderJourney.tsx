"use client";

/**
 * An order's change history ("journey"): how often each thing changed and by whom, with the
 * appointment date's every move. Shown as a chip on each Appointment desk row (opens the full
 * story) and in full on the Delivered tab.
 */
import React, { useState } from "react";
import { CalendarClock, History, Users, X } from "lucide-react";
import type { OrderJourney, JourneyEvent } from "@/lib/appointment-status";
import { formatDateDisplay, formatDateTimeDisplay } from "@/lib/date-utils";

const isDateField = (f: string) => /date$/i.test(f);

function showValue(field: string, v: string | null): string {
  if (!v) return "—";
  if (isDateField(field)) {
    const d = new Date(v);
    if (!isNaN(d.getTime())) return formatDateDisplay(d);
  }
  return v.length > 60 ? `${v.slice(0, 57)}…` : v;
}

export function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

/** Compact row chip: "Appt moved 3× · 14 changes by 4". Opens the full history. */
export function JourneyChip({ journey, roPoNumber }: { journey?: OrderJourney | null; roPoNumber: string }) {
  const [open, setOpen] = useState(false);
  if (!journey || journey.totalChanges === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 hover:border-slate-300 hover:bg-slate-50"
        title="Every change on this order: what, when and by whom"
      >
        <History className="h-3 w-3" />
        {journey.appointmentReschedules > 0 && (
          <span className="font-semibold text-amber-700">Appt moved {journey.appointmentReschedules}× ·</span>
        )}
        <span>
          {journey.totalChanges} change{journey.totalChanges === 1 ? "" : "s"} by {journey.people.length}
        </span>
      </button>
      {open && <JourneyDialog journey={journey} roPoNumber={roPoNumber} onClose={() => setOpen(false)} />}
    </>
  );
}

export function JourneyDialog({ journey, roPoNumber, onClose }: { journey: OrderJourney; roPoNumber: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-label={`History of ${roPoNumber}`}>
      <div className="ui-overlay" onClick={onClose} />
      <div className="ui-dialog z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Full history · {roPoNumber}</h3>
            <p className="text-[11px] text-slate-500">Every change from both apps, oldest first</p>
          </div>
          <button type="button" onClick={onClose} className="ui-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">
          <JourneyPanel journey={journey} />
        </div>
      </div>
    </div>
  );
}

/** Summary tiles + appointment date moves + people + the full timeline. */
export function JourneyPanel({ journey, compact = false }: { journey: OrderJourney; compact?: boolean }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Changes on record" value={journey.totalChanges} />
        <Tile label="Appointment moved" value={journey.appointmentReschedules} tone={journey.appointmentReschedules > 0 ? "amber" : undefined} />
        <Tile label="People involved" value={journey.people.length} />
      </div>

      {journey.appointmentHistory.length > 0 && (
        <section>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <CalendarClock className="h-3.5 w-3.5" /> Appointment date, every move
          </h4>
          <ol className="space-y-1">
            {journey.appointmentHistory.map((e, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-2 text-[12px]">
                <span className="w-5 text-right font-semibold tabular-nums text-slate-400">{i + 1}.</span>
                {e.from ? (
                  <>
                    <span className="rounded bg-rose-50 px-1.5 text-rose-700 line-through decoration-rose-300">{showValue(e.field, e.from)}</span>
                    <span className="text-slate-400">→</span>
                  </>
                ) : (
                  <span className="text-slate-500">set to</span>
                )}
                <span className="rounded bg-emerald-50 px-1.5 font-semibold text-emerald-800">{showValue(e.field, e.to)}</span>
                <span className="text-[11px] text-slate-500">
                  by <b className="font-semibold text-slate-700">{e.by}</b> · {formatDateTimeDisplay(e.at)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <h4 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <Users className="h-3.5 w-3.5" /> Who changed it
        </h4>
        <div className="flex flex-wrap gap-1.5">
          {journey.people.map((p) => (
            <span key={p.name} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white py-0.5 pl-0.5 pr-2 text-[11.5px]">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[9px] font-bold text-white">{initialsOf(p.name)}</span>
              <span className="font-medium text-slate-800">{p.name}</span>
              <span className="tabular-nums text-slate-500">× {p.count}</span>
            </span>
          ))}
        </div>
        {!compact && journey.fields.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {journey.fields.map((f) => (
              <span key={f.label} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] text-slate-600">
                {f.label} <b className="tabular-nums">× {f.count}</b>
              </span>
            ))}
          </div>
        )}
      </section>

      {!compact && <Timeline events={journey.events} />}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: "amber" }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${tone === "amber" ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
      <div className={`text-lg font-bold tabular-nums ${tone === "amber" ? "text-amber-800" : "text-slate-900"}`}>{value}</div>
      <div className="text-[10.5px] text-slate-500">{label}</div>
    </div>
  );
}

function Timeline({ events }: { events: JourneyEvent[] }) {
  if (!events.length) return null;
  return (
    <section>
      <h4 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        <History className="h-3.5 w-3.5" /> Every change
      </h4>
      <ol className="relative space-y-2 border-l border-slate-200 pl-4">
        {events.map((e, i) => (
          <li key={i} className="relative text-[12px]">
            <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-slate-400" />
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="font-semibold text-slate-800">{e.label}</span>
              {e.from && <span className="text-slate-400 line-through">{showValue(e.field, e.from)}</span>}
              {(e.from || e.to) && <span className="text-slate-400">→</span>}
              <span className="text-slate-800">{showValue(e.field, e.to)}</span>
            </div>
            <div className="text-[10.5px] text-slate-500">
              {e.by} · {formatDateTimeDisplay(e.at)}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
