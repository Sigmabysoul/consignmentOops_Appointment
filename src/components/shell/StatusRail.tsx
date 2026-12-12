"use client";

import React, { useState } from "react";
import { GripVertical } from "lucide-react";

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
  /** Can be dragged to a new place among the other movable entries (the team's own statuses). */
  movable?: boolean;
}

/**
 * The movable keys after dropping `dragged` on `target`: it takes the target's place (dragging
 * down lands after it, dragging up before it). Null when nothing changes.
 */
export function reorderMovableKeys(items: RailItem[], dragged: string, target: string): string[] | null {
  const keys = items.filter((i) => i.movable).map((i) => i.key);
  const from = keys.indexOf(dragged);
  const to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  const next = keys.filter((k) => k !== dragged);
  next.splice(to, 0, dragged);
  return next;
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
  onReorder,
}: {
  title?: string;
  items: RailItem[];
  active: string;
  onSelect: (key: string) => void;
  footer?: React.ReactNode;
  /** Movable entries dropped in a new order: their keys, first to last. */
  onReorder?: (keys: string[]) => void;
}) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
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
            const canDrag = Boolean(onReorder && i.movable);
            const dropHere = canDrag && dragKey !== null && overKey === i.key && dragKey !== i.key;
            return (
              <button
                key={i.key}
                draggable={canDrag}
                onDragStart={
                  canDrag
                    ? (e) => {
                        setDragKey(i.key);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", i.key);
                      }
                    : undefined
                }
                onDragOver={
                  canDrag && dragKey
                    ? (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (overKey !== i.key) setOverKey(i.key);
                      }
                    : undefined
                }
                onDrop={
                  canDrag && dragKey
                    ? (e) => {
                        e.preventDefault();
                        const next = reorderMovableKeys(items, dragKey, i.key);
                        setDragKey(null);
                        setOverKey(null);
                        if (next) onReorder!(next);
                      }
                    : undefined
                }
                onDragEnd={() => {
                  setDragKey(null);
                  setOverKey(null);
                }}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={i.label}
                title={open ? i.hint : `${i.label}${hasCount ? ` (${i.count})` : ""}${i.hint ? ` · ${i.hint}` : ""}`}
                onClick={() => onSelect(i.key)}
                className={`group flex h-9 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-3 text-left text-[13.5px] transition-colors md:w-full md:px-1.5 ${
                  on ? "bg-brand-100 font-medium text-[#121212]" : "text-[#2b2b2b] hover:bg-[#f5f5f7]"
                } ${dragKey === i.key ? "opacity-40" : ""} ${dropHere ? "ring-2 ring-brand-400" : ""}`}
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
                {canDrag && (
                  <GripVertical
                    aria-hidden
                    className="ml-auto hidden h-3.5 w-3.5 shrink-0 cursor-grab text-[#a3a3a3] opacity-0 transition-opacity group-hover:opacity-100 md:block"
                  />
                )}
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
