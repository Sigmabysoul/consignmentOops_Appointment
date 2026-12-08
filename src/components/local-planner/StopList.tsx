"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import { formatCbm } from "@/lib/dimension-helper";
import type { OverviewStop } from "./planner-ui";

/** Left rail: one entry per local stop with its order count, total CBM and a sizes warning. */
export function StopList({
  stops,
  selected,
  onSelect,
}: {
  stops: OverviewStop[];
  selected: string | null;
  onSelect: (stopKey: string) => void;
}) {
  return (
    <aside className="w-full shrink-0 border-b border-surface-line bg-white p-2 md:w-[260px] md:border-b-0 md:border-r">
      <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#a3a3a3]">Stops</div>
      <div className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible" role="tablist" aria-orientation="vertical">
        {stops.map((s) => {
          const on = s.stopKey === selected;
          return (
            <button
              key={s.stopKey}
              type="button"
              role="tab"
              aria-selected={on}
              title={s.address || s.presetNames.join(", ")}
              onClick={() => onSelect(s.stopKey)}
              className={`flex shrink-0 cursor-pointer flex-col gap-0.5 rounded-lg px-3 py-2 text-left transition md:w-full ${
                on ? "bg-brand-100 text-[#121212]" : "text-[#2b2b2b] hover:bg-[#f5f5f7]"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={`truncate text-[13.5px] ${on ? "font-medium" : ""}`}>{s.label}</span>
                <span className={s.unplannedCount > 0 ? "ui-count-alert" : "ui-count"} title="Orders not planned yet">
                  {s.unplannedCount}
                </span>
              </span>
              <span className="ui-muted flex flex-wrap items-center gap-x-2">
                <span>
                  {s.orderCount} order{s.orderCount === 1 ? "" : "s"}
                </span>
                <span className="ui-mono">{formatCbm(s.totalCbm)}</span>
              </span>
              {s.needsSizesCount > 0 && (
                <span className="flex items-center gap-1 text-[11px] font-medium text-amber-700">
                  <AlertTriangle className="h-3 w-3" />
                  {s.needsSizesCount} need{s.needsSizesCount === 1 ? "s" : ""} box sizes
                </span>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
