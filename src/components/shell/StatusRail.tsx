"use client";

import React from "react";

export interface RailItem {
  key: string;
  label: string;
  count?: number | null;
  /** Red count when above zero (work waiting). */
  alert?: boolean;
  hint?: string;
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
  return (
    <aside className="w-full shrink-0 border-b border-surface-line bg-white p-2 md:w-[230px] md:border-b-0 md:border-r">
      {title && <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#a3a3a3]">{title}</div>}
      <div className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible" role="tablist" aria-orientation="vertical">
        {items.map((i) => {
          const on = i.key === active;
          return (
            <button
              key={i.key}
              type="button"
              role="tab"
              aria-selected={on}
              title={i.hint}
              onClick={() => onSelect(i.key)}
              className={`flex h-9 shrink-0 cursor-pointer items-center justify-between gap-3 whitespace-nowrap rounded-lg px-3 text-left text-[13.5px] transition md:w-full ${
                on ? "bg-brand-100 font-medium text-[#121212]" : "text-[#2b2b2b] hover:bg-[#f5f5f7]"
              }`}
            >
              <span className="truncate">{i.label}</span>
              {typeof i.count === "number" && (
                <span className={i.alert && i.count > 0 ? "ui-count-alert" : "ui-count"}>{i.count}</span>
              )}
            </button>
          );
        })}
      </div>
      {footer && <div className="mt-2 hidden border-t border-surface-line px-2 pt-2 text-[11px] leading-snug text-[#737373] md:block">{footer}</div>}
    </aside>
  );
}
