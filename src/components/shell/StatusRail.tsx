"use client";

import React, { useState } from "react";

export interface RailItem {
  key: string;
  label: string;
  count?: number | null;
  /** Red count when above zero (work waiting). */
  alert?: boolean;
  hint?: string;
  /** Always shown, even with 0 orders (the "All …" entry). */
  keep?: boolean;
  /** A small coloured dot before the label (the team's own statuses). */
  dotClass?: string;
}

/**
 * Dynamic tabs: an entry with 0 orders is hidden, unless it is the one open now or marked `keep`.
 * An entry whose count is not loaded yet stays (no flicker while counts load).
 */
export function visibleRailItems(items: RailItem[], active: string): RailItem[] {
  return items.filter((i) => i.keep || i.key === active || i.count !== 0);
}

/**
 * The status list on the left of a list page (reference: "Pending AWB · Ready to ship · …").
 * The active entry is tinted, counts sit on the right.
 */
export function StatusRail({
  title,
  items,
  active,
  onSelect,
  footer,
}: {
  title?: string;
  items: RailItem[];
  active: string;
  onSelect: (key: string) => void;
  footer?: React.ReactNode;
}) {
  // Desktop: collapsed to a narrow strip that opens over the page on hover, like the main sidebar.
  // Phones: the horizontal tab strip as before.
  const [hovered, setHovered] = useState(false);
  const open = hovered;
  return (
    <div className="relative w-full shrink-0 md:w-[60px]">
      {/* Stays in view while the list scrolls (below the 60px top bar) */}
      <div className="md:sticky md:top-[60px] md:z-30 md:h-[calc(100vh-60px)]">
      <aside
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(false);
        }}
        className={`w-full border-b border-surface-line bg-white p-2 md:absolute md:inset-y-0 md:left-0 md:z-30 md:overflow-x-hidden md:overflow-y-auto md:border-b-0 md:border-r md:transition-[width] md:duration-200 md:ease-out ${
          open ? "md:w-[230px] md:shadow-xl" : "md:w-[60px]"
        }`}
      >
        {/* One layout open or closed (badge left, label right): opening only reveals the labels the
            narrow strip clips, so nothing jumps while the width animates. */}
        {title && (
          <div
            className={`whitespace-nowrap px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#a3a3a3] md:transition-opacity md:duration-150 ${
              open ? "md:opacity-100" : "md:opacity-0"
            }`}
          >
            {title}
          </div>
        )}
        <div className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible" role="tablist" aria-orientation="vertical">
          {visibleRailItems(items, active).map((i) => {
            const on = i.key === active;
            const hasCount = typeof i.count === "number";
            const countClass = i.alert && (i.count ?? 0) > 0 ? "ui-count-alert" : "ui-count";
            return (
              <button
                key={i.key}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={i.label}
                title={open ? i.hint : `${i.label}${hasCount ? ` (${i.count})` : ""}${i.hint ? ` · ${i.hint}` : ""}`}
                onClick={() => onSelect(i.key)}
                className={`flex h-9 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-3 text-left text-[13.5px] transition-colors md:w-full md:px-1.5 ${
                  on ? "bg-brand-100 font-medium text-[#121212]" : "text-[#2b2b2b] hover:bg-[#f5f5f7]"
                }`}
              >
                {/* Fixed badge slot: the count (or the label's initials) is what the narrow strip shows */}
                <span className="hidden w-8 shrink-0 justify-center md:flex">
                  {hasCount ? (
                    <span className={countClass}>{i.count}</span>
                  ) : (
                    <span className="text-[11px] font-semibold text-[#737373]">{initialsOf(i.label)}</span>
                  )}
                </span>
                {i.dotClass && <span className={`h-2 w-2 shrink-0 rounded-full ${i.dotClass}`} />}
                <span className="truncate">{i.label}</span>
                {/* Phones: count after the label */}
                {hasCount && <span className={`${countClass} md:hidden`}>{i.count}</span>}
              </button>
            );
          })}
        </div>
        {footer && (
          <div
            className={`mt-2 hidden w-[214px] border-t border-surface-line px-2 pt-2 text-[11px] leading-snug text-[#737373] md:block md:transition-opacity md:duration-150 ${
              open ? "md:opacity-100" : "md:pointer-events-none md:opacity-0"
            }`}
          >
            {footer}
          </div>
        )}
      </aside>
      </div>
    </div>
  );
}

/** "Missed pickup" → "MP". */
function initialsOf(label: string): string {
  return label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
