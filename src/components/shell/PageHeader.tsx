"use client";

import React from "react";

/** Page title bar: icon tile, 20px title, one-line description, actions on the right. */
export function PageHeader({
  icon: Icon,
  title,
  description,
  actions,
  children,
  className = "",
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Extra content under the title row (e.g. tabs). */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`border-b border-surface-line bg-white px-4 py-3 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-500">
              <Icon className="h-[18px] w-[18px]" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-[20px] font-semibold leading-[26px] text-[#121212]">{title}</h1>
            {description && <p className="truncate text-[12px] text-[#737373]">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
