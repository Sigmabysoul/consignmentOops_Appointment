"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Boxes,
  Kanban,
  LogOut,
  ChevronDown,
  RefreshCw,
  Shield,
  Truck,
  ExternalLink,
  Calendar,
  Sliders,
  Hourglass,
  Check,
  FileText,
  ShieldCheck,
} from "lucide-react";
import { SessionUser, ActiveView } from "@/lib/types";
import { useRouter } from "next/navigation";
import Link from "next/link";

interface PlatformDef {
  code: string;
  name: string;
  /** Brand dot colour for the channel chip. */
  dot: string;
  /** Header gradient while this channel is selected (same as the Consignment app's navbar). */
  gradient: string;
}

const PLATFORMS: PlatformDef[] = [
  { code: "ALL", name: "All channels", dot: "bg-white", gradient: "from-violet-600 to-indigo-600" },
  { code: "SWIGGY", name: "Swiggy Instamart", dot: "bg-orange-300", gradient: "from-orange-500 to-rose-500" },
  { code: "BLINKIT_STO", name: "Blinkit", dot: "bg-yellow-300", gradient: "from-yellow-500 to-amber-600" },
  { code: "FLIPKART_MINUTES", name: "Flipkart Minutes", dot: "bg-blue-300", gradient: "from-blue-600 to-indigo-500" },
  { code: "FLIPKART_FBF", name: "Flipkart FBF", dot: "bg-sky-300", gradient: "from-sky-500 to-blue-600" },
  { code: "FKSB_FLIPKART", name: "FKSB Flipkart", dot: "bg-indigo-300", gradient: "from-indigo-600 to-purple-600" },
  { code: "AMAZON_VC", name: "Amazon VC", dot: "bg-amber-300", gradient: "from-amber-500 to-orange-600" },
  { code: "AMAZON_FBA", name: "Amazon FBA", dot: "bg-red-300", gradient: "from-orange-600 to-red-600" },
];

/** The desks, in workflow order (plan v3). "booking" is the Ready to Pickup desk. */
const VIEWS: Array<{ view: ActiveView; label: string; title: string; icon: React.ComponentType<{ className?: string }> }> = [
  { view: "upcoming", label: "Upcoming", title: "New and In Processing orders that are not fully packed yet: pickups to plan for", icon: Hourglass },
  { view: "booking", label: "Ready to Pickup", title: "Fully packed orders: book the truck and set the planned pickup date", icon: Truck },
  { view: "appointment", label: "Appointment", title: "Picked-up (in transit) orders: book the delivery appointment", icon: Calendar },
  { view: "kanban", label: "Kanban", title: "Remaining vs gone", icon: Kanban },
];

interface AppHeaderProps {
  user: SessionUser;
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  selectedPlatform: string;
  onSelectPlatform: (platform: string) => void;
  channelCounts?: Record<string, number>;
  totalOrdersCount?: number;
  upcomingCount?: number;
  bookingCount?: number;
  appointmentCount?: number;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenPresets?: () => void;
}

export function AppHeader({
  user,
  activeView,
  onSelectView,
  selectedPlatform,
  onSelectPlatform,
  channelCounts = {},
  totalOrdersCount = 0,
  upcomingCount,
  bookingCount,
  appointmentCount,
  onRefresh,
  isRefreshing,
  onOpenPresets,
}: AppHeaderProps) {
  const router = useRouter();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [platformMenuOpen, setPlatformMenuOpen] = useState(false);
  const platformRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (platformRef.current && !platformRef.current.contains(e.target as Node)) {
        setPlatformMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } catch {
      router.push("/login");
    }
  };

  // Logistics team level (consignment app → Admin → Users → Logistics role)
  const globals = user.globalPermissions || [];
  const isSenior = globals.includes("logistics.senior");
  const isJunior = !isSenior && globals.includes("logistics.junior");
  const [pendingApprovals, setPendingApprovals] = useState<number | null>(null);
  useEffect(() => {
    if (!isSenior || isRefreshing) return;
    let cancelled = false;
    fetch("/api/approvals/summary")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.pending === "number") setPendingApprovals(data.pending);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isSenior, isRefreshing]);

  const deskCount = (user.permissions || []).filter((p) => p.actions.includes("logistics.desk")).length;
  const levelDisplay = isSenior ? "Senior logistics" : isJunior ? "Junior logistics" : null;
  const roleDisplay = [levelDisplay ?? user.department, deskCount === 1 ? "1 platform" : `${deskCount} platforms`]
    .filter(Boolean)
    .join(" · ");

  const userInitials = (user.name || user.username || "U")
    .substring(0, 2)
    .toUpperCase();

  const viewCount = (view: ActiveView): number | undefined =>
    view === "upcoming" ? upcomingCount : view === "booking" ? bookingCount : view === "appointment" ? appointmentCount : undefined;
  const platformCount = (code: string) => (code === "ALL" ? totalOrdersCount : channelCounts[code] || 0);

  const currentPlatform = PLATFORMS.find((p) => p.code === selectedPlatform) || PLATFORMS[0];

  return (
    <header
      className={`sticky top-0 z-30 select-none bg-gradient-to-r ${currentPlatform.gradient} transition-colors duration-300`}
      style={{ filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.15))" }}
    >
      {/* Row 1: brand · desks · refresh & user */}
      <div className="ui-page flex h-14 items-center justify-between gap-3">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/30 bg-white/20 text-white shadow-lg backdrop-blur-sm">
            <Boxes className="h-4 w-4" />
          </div>
          <div className="hidden leading-tight sm:block">
            <div className="text-sm font-black tracking-tight text-white">Logistics WorkHub</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-white/70">Appointment &amp; dispatch desk</div>
          </div>

          {/* Platform picker: one dropdown instead of a row of chips */}
          <div className="relative ml-1" ref={platformRef}>
            <button
              type="button"
              onClick={() => setPlatformMenuOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={platformMenuOpen}
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/25 bg-white/15 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-white/25"
              title="Platform"
            >
              <span className={`h-2 w-2 rounded-full border border-black/10 ${currentPlatform.dot}`} />
              <span className="max-w-[130px] truncate">{currentPlatform.name}</span>
              <span className="rounded-full bg-white/25 px-1.5 text-[10px] tabular-nums">{platformCount(currentPlatform.code)}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-white/80 transition-transform ${platformMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {platformMenuOpen && (
              <div
                role="listbox"
                className="animate-slide-up absolute left-0 z-50 mt-2 w-60 rounded-xl border border-slate-200 bg-white py-1.5 text-slate-800 shadow-xl"
              >
                {PLATFORMS.map((platform) => {
                  const active = selectedPlatform === platform.code;
                  const count = platformCount(platform.code);
                  return (
                    <button
                      key={platform.code}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onSelectPlatform(platform.code);
                        setPlatformMenuOpen(false);
                      }}
                      className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium transition hover:bg-slate-100 ${
                        active ? "bg-indigo-50 text-indigo-800" : "text-slate-700"
                      }`}
                    >
                      <span className={`h-2.5 w-2.5 rounded-full border border-black/10 ${platform.code === "ALL" ? "bg-indigo-500" : platform.dot}`} />
                      <span className="flex-1">{platform.name}</span>
                      <span className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${count > 0 ? "bg-slate-100 text-slate-700" : "text-slate-300"}`}>
                        {count}
                      </span>
                      {active ? <Check className="h-3.5 w-3.5 text-indigo-600" /> : <span className="w-3.5" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <nav
          className="inline-flex items-center gap-0.5 overflow-x-auto rounded-xl border border-white/15 bg-black/20 p-0.5 backdrop-blur-sm scrollbar-none"
          aria-label="Desks"
        >
          {VIEWS.map(({ view, label, title, icon: Icon }, i) => {
            const active = activeView === view;
            const count = viewCount(view);
            return (
              <button
                key={view}
                type="button"
                onClick={() => onSelectView(view)}
                title={title}
                aria-current={active ? "page" : undefined}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition-all duration-150 ${
                  active ? "bg-white text-gray-900 shadow-md" : "text-white/80 hover:bg-white/15 hover:text-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? "text-indigo-600" : "opacity-80"}`} />
                <span>{`${i + 1}. ${label}`}</span>
                {typeof count === "number" && (
                  <span
                    className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${
                      active ? "bg-indigo-600 text-white" : "bg-white/20 text-white"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5">
          {isSenior && (
            <Link
              href="/approvals"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition ${
                pendingApprovals
                  ? "border-amber-200 bg-amber-300 text-amber-950 hover:bg-amber-200"
                  : "border-white/25 bg-white/15 text-white hover:bg-white/25"
              }`}
              title="Junior logistics changes waiting for your approval"
            >
              <ShieldCheck className="h-4 w-4" />
              <span className="hidden md:inline">Approvals</span>
              {typeof pendingApprovals === "number" && pendingApprovals > 0 && (
                <span className="rounded-full bg-amber-950 px-1.5 text-[10px] tabular-nums text-amber-100">{pendingApprovals}</span>
              )}
            </Link>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/25 bg-white/15 text-white transition hover:bg-white/25 disabled:opacity-50"
              title="Refresh"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
            </button>
          )}

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setUserMenuOpen((prev) => !prev)}
              className="flex cursor-pointer items-center gap-2 rounded-lg py-1 pl-1 pr-2 transition hover:bg-white/15"
              title="Account & tools"
            >
              <div className="flex h-7 w-7 items-center justify-center rounded-full border border-white/40 bg-white/25 text-[11px] font-bold uppercase text-white">
                {userInitials}
              </div>
              <div className="hidden text-left sm:block">
                <div className="max-w-[140px] truncate text-xs font-bold leading-tight text-white">{user.name || user.username}</div>
                <div className="text-[10px] leading-none text-white/70">{roleDisplay}</div>
              </div>
              <ChevronDown className={`h-3.5 w-3.5 text-white/80 transition-transform ${userMenuOpen ? "rotate-180" : ""}`} />
            </button>

            {userMenuOpen && (
              <div className="animate-slide-up absolute right-0 z-50 mt-2 w-72 rounded-xl border border-slate-200 bg-white py-1.5 text-slate-800 shadow-xl">
                <div className="border-b border-slate-100 px-3.5 py-2.5">
                  <div className="text-xs font-semibold text-slate-900">{user.name || user.username}</div>
                  <div className="text-[11px] text-slate-500">@{user.username}</div>
                  <div className="ui-chip mt-1.5">
                    <Shield className="h-3 w-3 text-violet-600" />
                    <span>{roleDisplay}</span>
                  </div>
                  {isJunior && (
                    <div className="mt-1.5 text-[10.5px] leading-snug text-amber-700">
                      Your changes are saved and marked &ldquo;Needs approval&rdquo; until the senior logistics manager approves them.
                    </div>
                  )}
                </div>
                {/* Workspace Tools (same place as the main app's user menu) */}
                <div className="px-3.5 pt-2 pb-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Workspace Tools</span>
                </div>
                <div className="px-1.5 pb-1">
                  {isSenior && (
                    <Link
                      href="/approvals"
                      onClick={() => setUserMenuOpen(false)}
                      className="group flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-emerald-50/70 text-xs text-slate-700 transition"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 group-hover:text-emerald-700 block leading-tight">Change approvals</span>
                          {typeof pendingApprovals === "number" && pendingApprovals > 0 && (
                            <span className="text-[9px] px-1 rounded bg-amber-100 text-amber-800 font-bold">{pendingApprovals} PENDING</span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-500 line-clamp-1">Approve or roll back junior logistics changes</span>
                      </div>
                    </Link>
                  )}
                  <Link
                    href="/documents"
                    onClick={() => setUserMenuOpen(false)}
                    className="group flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-amber-50/70 text-xs text-slate-700 transition"
                  >
                    <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 group-hover:text-amber-600 block leading-tight">Documents &amp; RO Vault</span>
                        <span className="text-[9px] px-1 py-0.2 rounded bg-amber-100 text-amber-800 font-bold">VAULT</span>
                      </div>
                      <span className="text-[10px] text-slate-500 line-clamp-1">Logistics documents &amp; LR numbers</span>
                    </div>
                  </Link>
                </div>
                <div className="border-t border-slate-100 px-1.5 py-1">
                  {onOpenPresets && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onOpenPresets();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                      title="OM Logistics rate cards, fuel surcharge, ODA matrix and courier presets"
                    >
                      <Sliders className="h-3.5 w-3.5 text-slate-500" />
                      <span>Rate presets</span>
                    </button>
                  )}
                  <a
                    href="https://consignmentops.averretail.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                    <span>Open Consignment App</span>
                  </a>
                </div>
                <div className="border-t border-slate-100 px-1.5 pt-1">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

    </header>
  );
}
