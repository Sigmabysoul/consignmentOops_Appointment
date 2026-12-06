"use client";

/**
 * The panel frame every page sits in: dark sidebar on the left, white top bar, content on a
 * light page background. The sidebar's open/collapsed choice is remembered per browser.
 */
import React, { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { AppointmentOrder, SessionUser } from "@/lib/types";
import { Sidebar, SIDEBAR_COLLAPSED, SIDEBAR_EXPANDED } from "./Sidebar";
import { Topbar } from "./Topbar";
import {
  findActiveKey,
  findItem,
  findParent,
  visibleNav,
  type NavLocation,
  type NavTarget,
  type ShellCounts,
} from "./nav-config";

const PIN_KEY = "workhub.sidebar.pinned";

export interface AppShellProps {
  user: SessionUser;
  /** Where the user is; the path defaults to the current pathname. */
  location?: Partial<NavLocation>;
  counts?: ShellCounts;
  /** Override the breadcrumb (default: section › page from the sidebar). */
  crumbs?: string[];
  channel?: string;
  channelCounts?: Record<string, number>;
  totalCount?: number;
  onChannelChange?: (code: string) => void;
  onNavigate?: (target: NavTarget) => boolean;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenPresets?: () => void;
  onOpenOrder?: (order: AppointmentOrder) => void;
  children: React.ReactNode;
}

export function AppShell({
  user,
  location,
  counts = {},
  crumbs,
  channel,
  channelCounts,
  totalCount,
  onChannelChange,
  onNavigate,
  onRefresh,
  isRefreshing,
  onOpenPresets,
  onOpenOrder,
  children,
}: AppShellProps) {
  const pathname = usePathname() || "/";
  const [pinned, setPinned] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      const v = window.localStorage.getItem(PIN_KEY);
      if (v !== null) setPinned(v === "1");
    } catch {}
  }, []);
  const togglePinned = () => {
    setPinned((p) => {
      try {
        window.localStorage.setItem(PIN_KEY, p ? "0" : "1");
      } catch {}
      return !p;
    });
  };

  const isSenior = (user.globalPermissions || []).includes("logistics.senior");
  const items = useMemo(() => visibleNav(isSenior), [isSenior]);
  const loc: NavLocation = { path: pathname, ...location };
  const activeKey = findActiveKey(loc, items);
  const breadcrumb = crumbs || [findParent(activeKey, items)?.label, findItem(activeKey, items)?.label].filter((x): x is string => Boolean(x));

  return (
    <div className="min-h-screen bg-surface-page">
      <Sidebar
        items={items}
        activeKey={activeKey}
        counts={counts}
        pinned={pinned}
        onTogglePinned={togglePinned}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onNavigate={(t) => {
          if (t.action === "presets" && onOpenPresets) {
            onOpenPresets();
            return true;
          }
          return onNavigate ? onNavigate(t) : false;
        }}
      />
      <div
        className="flex min-h-screen flex-col transition-[padding] duration-200 ease-out lg:pl-[var(--sidebar-w)]"
        style={{ ["--sidebar-w" as any]: `${pinned ? SIDEBAR_EXPANDED : SIDEBAR_COLLAPSED}px` }}
      >
        <Topbar
          user={user}
          crumbs={breadcrumb.length ? breadcrumb : ["Logistics WorkHub"]}
          onOpenMobileNav={() => setMobileOpen(true)}
          channel={channel}
          channelCounts={channelCounts}
          totalCount={totalCount}
          onChannelChange={onChannelChange}
          onRefresh={onRefresh}
          isRefreshing={isRefreshing}
          onOpenPresets={onOpenPresets}
          onOpenOrder={onOpenOrder}
          pendingApprovals={counts.approvals}
        />
        <main className="flex-1 px-3 py-4 sm:px-4 lg:px-5">{children}</main>
      </div>
    </div>
  );
}
