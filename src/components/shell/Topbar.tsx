"use client";

/**
 * Top bar (white, 60px): breadcrumb · order search with live results · Quick actions ·
 * platform switcher · approvals (senior) · user menu.
 */
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Check,
  ExternalLink,
  FolderOpen,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  ScanLine,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Store,
  X,
  Zap,
} from "lucide-react";
import type { AppointmentOrder, SessionUser } from "@/lib/types";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { NeedsApprovalBadge } from "@/components/ui/NeedsApprovalBadge";
import { platformName, platformsForUser } from "./platforms";
import { CONSIGNMENT_APP_URL } from "./nav-config";

interface TopbarProps {
  user: SessionUser;
  crumbs: string[];
  onOpenMobileNav: () => void;
  /** Platform switcher (only on pages that filter by platform). */
  channel?: string;
  channelCounts?: Record<string, number>;
  totalCount?: number;
  onChannelChange?: (code: string) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenPresets?: () => void;
  /** Open an order found by the search (else the page navigates to "/?order=<id>"). */
  onOpenOrder?: (order: AppointmentOrder) => void;
  pendingApprovals?: number | null;
}

function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [ref, onOutside]);
}

function OrderSearch({ onOpenOrder }: { onOpenOrder?: (order: AppointmentOrder) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<AppointmentOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useClickOutside(box, () => setOpen(false));

  // Ctrl+K / Cmd+K focuses the search from anywhere
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setTotal(0);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      fetch(`/api/orders?tab=all&pageSize=10&search=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) return;
          setResults((data.orders || []).slice(0, 8));
          setTotal(data.pagination?.total ?? (data.orders || []).length);
          setCursor(0);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const pick = (order: AppointmentOrder) => {
    setOpen(false);
    setQ("");
    if (onOpenOrder) onOpenOrder(order);
    else router.push(`/?order=${encodeURIComponent(order.id)}`);
  };

  return (
    <div ref={box} className="relative w-full max-w-[420px]">
      <div className="flex h-9 items-center rounded-md border border-surface-line bg-white transition focus-within:border-ink-500 focus-within:ring-2 focus-within:ring-ink-100">
        <span className="flex h-full items-center gap-1 border-r border-surface-line px-2.5 text-xs font-medium text-ink-700">RO / AWB</span>
        <Search className="ml-2.5 h-4 w-4 shrink-0 text-[#a3a3a3]" />
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, Math.max(results.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            } else if (e.key === "Enter" && results[cursor]) {
              pick(results[cursor]);
            } else if (e.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            }
          }}
          placeholder="Search RO/PO, Master AWB, invoice…"
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm text-[#121212] placeholder:text-[#a3a3a3] focus:outline-none"
          aria-label="Search orders"
        />
        {loading ? (
          <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-ink-400" />
        ) : q ? (
          <button type="button" onClick={() => setQ("")} className="mr-1.5 rounded p-1 text-[#a3a3a3] hover:text-ink-800" aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="mr-2 hidden rounded border border-surface-line px-1.5 text-[10px] font-medium text-[#a3a3a3] xl:inline">Ctrl K</kbd>
        )}
      </div>

      {open && q.trim().length >= 2 && (
        <div className="animate-slide-up absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-lg border border-surface-line bg-white shadow-pop">
          {results.length === 0 && !loading ? (
            <div className="px-4 py-6 text-center text-sm text-[#737373]">No open order matches &ldquo;{q.trim()}&rdquo;</div>
          ) : (
            <ul className="max-h-[360px] overflow-y-auto py-1">
              {results.map((o, i) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => pick(o)}
                    className={`flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left ${i === cursor ? "bg-ink-50" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="ui-mono truncate text-[13px] font-semibold text-[#121212]">{o.roPoNumber}</span>
                        <NeedsApprovalBadge summary={o.pendingApproval} />
                      </div>
                      <div className="truncate text-[11px] text-[#737373]">
                        {[o.warehouseName, o.trackingId ? `AWB ${o.trackingId}` : null, o.invoiceNo ? `Inv ${o.invoiceNo}` : null].filter(Boolean).join(" · ") || "No destination yet"}
                      </div>
                    </div>
                    <ChannelBadge channel={o.channel} size="sm" />
                    <span className="hidden shrink-0 rounded-full bg-[#eff1f5] px-2 py-0.5 text-[10px] font-medium text-ink-800 sm:inline">
                      {(o as any).kanbanStage ? String((o as any).kanbanStage).replace(/_/g, " ") : o.status || "Open"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {total > results.length && (
            <div className="border-t border-surface-line bg-[#fafafa] px-3 py-1.5 text-[11px] text-[#737373]">
              Showing {results.length} of {total}. Type more of the number to narrow it down.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Topbar({
  user,
  crumbs,
  onOpenMobileNav,
  channel,
  channelCounts = {},
  totalCount,
  onChannelChange,
  onRefresh,
  isRefreshing,
  onOpenPresets,
  onOpenOrder,
  pendingApprovals,
}: TopbarProps) {
  const router = useRouter();
  const [menu, setMenu] = useState<null | "quick" | "platform" | "user">(null);
  const quickRef = useRef<HTMLDivElement>(null);
  const platformRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
  useClickOutside(quickRef, () => setMenu((m) => (m === "quick" ? null : m)));
  useClickOutside(platformRef, () => setMenu((m) => (m === "platform" ? null : m)));
  useClickOutside(userRef, () => setMenu((m) => (m === "user" ? null : m)));

  const globals = user.globalPermissions || [];
  const isSenior = globals.includes("logistics.senior");
  const isJunior = !isSenior && globals.includes("logistics.junior");
  const deskCount = (user.permissions || []).filter((p) => p.actions.includes("logistics.desk")).length;
  const level = isSenior ? "Senior logistics" : isJunior ? "Junior logistics" : user.department || "Logistics";
  const initials = (user.name || user.username || "U").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  const logout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const countFor = (code: string) => (code === "ALL" ? totalCount : channelCounts[code]);
  // Only the user's own platforms; with a single one there is nothing to switch between
  const myPlatforms = platformsForUser(user);
  const singlePlatform = myPlatforms.length === 1 ? myPlatforms[0] : null;
  const current = channel || "ALL";
  const shown = singlePlatform && current === "ALL" ? singlePlatform.code : current;
  const shownCount = typeof countFor(current) === "number" ? countFor(current) : countFor(shown);

  return (
    <header className="sticky top-0 z-30 flex h-[60px] items-center gap-3 border-b border-[#e0e3eb] bg-white px-3 sm:px-4">
      <button type="button" onClick={onOpenMobileNav} className="ui-icon-btn lg:hidden" aria-label="Open menu">
        <Menu className="h-5 w-5" />
      </button>

      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-[13px] md:flex">
        {crumbs.map((c, i) => (
          <React.Fragment key={`${c}-${i}`}>
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#a3a3a3]" />}
            <span className={`truncate ${i === crumbs.length - 1 ? "font-semibold text-[#121212]" : "text-[#737373]"}`}>{c}</span>
          </React.Fragment>
        ))}
      </nav>

      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
        <div className="hidden min-w-0 flex-1 justify-end sm:flex">
          <OrderSearch onOpenOrder={onOpenOrder} />
        </div>

        {/* Quick actions */}
        <div className="relative" ref={quickRef}>
          <button
            type="button"
            onClick={() => setMenu(menu === "quick" ? null : "quick")}
            className="flex h-9 cursor-pointer items-center gap-2 rounded-full border border-surface-line bg-white pl-1 pr-3 text-[13px] font-medium text-[#2b2b2b] transition hover:bg-[#fafafa]"
            aria-expanded={menu === "quick"}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1f222e] text-white">
              <Zap className="h-3.5 w-3.5" />
            </span>
            <span className="hidden lg:inline">Quick actions</span>
          </button>
          {menu === "quick" && (
            <div className="animate-slide-up absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-lg border border-surface-line bg-white py-1 shadow-pop">
              {onRefresh && (
                <button type="button" onClick={() => { setMenu(null); onRefresh(); }} className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                  <RefreshCw className={`h-4 w-4 text-ink-500 ${isRefreshing ? "animate-spin" : ""}`} /> Refresh data
                </button>
              )}
              <Link href="/?view=booking&date=unplanned" onClick={() => setMenu(null)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                <Zap className="h-4 w-4 text-ink-500" /> Book pickups (not booked yet)
              </Link>
              {onOpenPresets ? (
                <button type="button" onClick={() => { setMenu(null); onOpenPresets(); }} className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                  <Sliders className="h-4 w-4 text-ink-500" /> OM Logistics rate presets
                </button>
              ) : (
                <Link href="/?presets=1" onClick={() => setMenu(null)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                  <Sliders className="h-4 w-4 text-ink-500" /> OM Logistics rate presets
                </Link>
              )}
              <Link href="/flipkart-pickup-sheet" onClick={() => setMenu(null)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                <ScanLine className="h-4 w-4 text-ink-500" /> Flipkart pickup sheet
              </Link>
              <Link href="/documents" onClick={() => setMenu(null)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                <FolderOpen className="h-4 w-4 text-ink-500" /> Documents &amp; RO vault
              </Link>
              <a href={CONSIGNMENT_APP_URL} target="_blank" rel="noopener noreferrer" onClick={() => setMenu(null)} className="flex items-center gap-2.5 border-t border-surface-line px-3 py-2 text-[13px] text-[#2b2b2b] hover:bg-ink-50">
                <ExternalLink className="h-4 w-4 text-ink-500" /> Open consignment app
              </a>
            </div>
          )}
        </div>

        {/* Approvals (senior) */}
        {isSenior && (
          <Link
            href="/approvals"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-700 transition hover:bg-ink-50"
            title={pendingApprovals ? `${pendingApprovals} junior change(s) need your approval` : "Approvals"}
          >
            <Bell className="h-[18px] w-[18px]" />
            {typeof pendingApprovals === "number" && pendingApprovals > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-500 px-1 text-[10px] font-semibold text-white ring-2 ring-white">
                {pendingApprovals > 99 ? "99+" : pendingApprovals}
              </span>
            )}
          </Link>
        )}

        {/* Platform switcher */}
        {onChannelChange && myPlatforms.length === 1 && singlePlatform && (
          <div
            className="hidden h-10 items-center gap-2 border-l border-surface-line px-2 pl-3 md:flex"
            title="The only platform you have access to"
          >
            <Store className="h-[18px] w-[18px] text-ink-600" />
            <span className="leading-tight">
              <span className="block max-w-[140px] truncate text-[13px] font-medium text-[#2b2b2b]">{singlePlatform.name}</span>
              <span className="block text-[11px] text-[#737373]">{typeof shownCount === "number" ? `${shownCount} orders` : "Platform"}</span>
            </span>
          </div>
        )}
        {onChannelChange && myPlatforms.length > 1 && (
          <div className="relative hidden border-l border-surface-line pl-2 md:block" ref={platformRef}>
            <button
              type="button"
              onClick={() => setMenu(menu === "platform" ? null : "platform")}
              className="flex h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-left transition hover:bg-ink-50"
              aria-expanded={menu === "platform"}
              title="Platform shown on every page"
            >
              <Store className="h-[18px] w-[18px] text-ink-600" />
              <span className="leading-tight">
                <span className="block max-w-[140px] truncate text-[13px] font-medium text-[#2b2b2b]">{platformName(current)}</span>
                <span className="block text-[11px] text-[#737373]">{typeof countFor(current) === "number" ? `${countFor(current)} orders` : "Platform"}</span>
              </span>
              <ChevronDown className="h-4 w-4 text-ink-500" />
            </button>
            {menu === "platform" && (
              <div className="animate-slide-up absolute right-0 top-12 z-50 w-64 overflow-hidden rounded-lg border border-surface-line bg-white py-1 shadow-pop">
                {myPlatforms.map((p) => {
                  const active = p.code === current;
                  const n = countFor(p.code);
                  return (
                    <button
                      key={p.code}
                      type="button"
                      onClick={() => {
                        setMenu(null);
                        onChannelChange(p.code);
                      }}
                      className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-[13px] hover:bg-ink-50 ${active ? "bg-brand-50 font-semibold text-[#121212]" : "text-[#2b2b2b]"}`}
                    >
                      <span className={`h-2 w-2 shrink-0 rounded-full ${p.dot}`} />
                      <span className="flex-1 truncate">{p.name}</span>
                      {typeof n === "number" && <span className="ui-count">{n}</span>}
                      {active && <Check className="h-3.5 w-3.5 text-brand-500" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* User */}
        <div className="relative" ref={userRef}>
          <button
            type="button"
            onClick={() => setMenu(menu === "user" ? null : "user")}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#4b5563] text-[12px] font-semibold text-white ring-offset-2 transition hover:ring-2 hover:ring-ink-300"
            title={`${user.name || user.username} · ${level}`}
            aria-expanded={menu === "user"}
          >
            {initials}
          </button>
          {menu === "user" && (
            <div className="animate-slide-up absolute right-0 top-11 z-50 w-72 overflow-hidden rounded-lg border border-surface-line bg-white shadow-pop">
              <div className="border-b border-surface-line px-4 py-3">
                <div className="text-sm font-semibold text-[#121212]">{user.name || user.username}</div>
                <div className="text-[12px] text-[#737373]">@{user.username}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="ui-chip">
                    {isSenior ? <ShieldCheck className="h-3 w-3 text-emerald-600" /> : <Shield className="h-3 w-3 text-ink-500" />}
                    {level}
                  </span>
                  <span className="ui-chip">{deskCount === 1 ? "1 platform" : `${deskCount} platforms`}</span>
                </div>
                {isJunior && (
                  <p className="mt-2 text-[11px] leading-snug text-amber-700">
                    Your changes are saved and marked &ldquo;Needs approval&rdquo; until the senior logistics manager approves them.
                  </p>
                )}
              </div>
              <button type="button" onClick={logout} className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-[13px] font-medium text-brand-600 hover:bg-brand-50">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
