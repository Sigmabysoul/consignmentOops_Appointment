"use client";

/**
 * Left sidebar (reference: an operations panel with a dark navigation rail).
 * - Expanded (228px) or collapsed to an icon rail (64px); collapsed + hover = temporary peek.
 * - A section with pages opens in place (one section open at a time); the active page is
 *   highlighted, sub-pages show a dot.
 * - Hovering a section opens it; moving the pointer off it closes it again, back to the section
 *   that holds the current page (or the one last clicked open).
 * - Counts come from the stats API; red pills mean work is waiting.
 */
import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Calculator,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Home,
  Package,
  Route,
  ScanLine,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";
import { LogoMark } from "./LogoMark";
import { findParent, targetHref, type NavItem, type NavTarget, type ShellCounts } from "./nav-config";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  home: Home,
  package: Package,
  calendar: CalendarCheck2,
  route: Route,
  shield: ShieldCheck,
  folder: FolderOpen,
  calculator: Calculator,
  external: ExternalLink,
  truck: Truck,
  scan: ScanLine,
};

export const SIDEBAR_EXPANDED = 228;
export const SIDEBAR_COLLAPSED = 64;

interface SidebarProps {
  items: NavItem[];
  activeKey: string | null;
  counts: ShellCounts;
  pinned: boolean;
  onTogglePinned: () => void;
  /** Mobile drawer state (below lg). */
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** In-page navigation (the "/" page switches desks without a reload). Return true when handled. */
  onNavigate?: (target: NavTarget) => boolean;
}

function CountPill({ value, alert }: { value: number | null | undefined; alert?: boolean }) {
  if (typeof value !== "number") return null;
  if (value === 0 && alert) return null;
  return (
    <span
      className={`ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums ${
        alert && value > 0 ? "bg-brand-500 text-white" : "bg-white/10 text-white/80"
      }`}
    >
      {value > 999 ? "999+" : value}
    </span>
  );
}

export function Sidebar({ items, activeKey, counts, pinned, onTogglePinned, mobileOpen, onCloseMobile, onNavigate }: SidebarProps) {
  const [hovered, setHovered] = useState(false);
  const parentOfActive = findParent(activeKey, items)?.key ?? null;
  const [openSection, setOpenSection] = useState<string | null>(parentOfActive);
  /**
   * Section under the pointer: opened IN ADDITION to openSection, never instead of it. Closing the
   * section above the pointer would slide the hovered one away from it, which closed it again and
   * re-opened the other one in a loop (the Tracking flicker).
   */
  const [hoverSection, setHoverSection] = useState<string | null>(null);
  useEffect(() => {
    if (parentOfActive) setOpenSection(parentOfActive);
  }, [parentOfActive]);

  const expanded = pinned || hovered || mobileOpen;
  const countOf = (item: NavItem) => (item.count ? (counts as any)[item.count] : undefined);
  // A collapsed section still shows if work is waiting inside it
  const sectionAlert = (item: NavItem) =>
    (item.children || []).reduce((n, c) => n + (c.alert && typeof countOf(c) === "number" ? countOf(c) : 0), 0);

  const go = (e: React.MouseEvent, target: NavTarget | undefined) => {
    if (!target || target.external) return;
    if (onNavigate && onNavigate(target)) {
      e.preventDefault();
    }
    onCloseMobile();
  };

  const linkProps = (target: NavTarget | undefined) =>
    target?.external ? { href: target.href!, target: "_blank", rel: "noopener noreferrer" } : { href: targetHref(target) };

  const renderLeaf = (item: NavItem, depth: number) => {
    const Icon = item.icon ? ICONS[item.icon] : null;
    const active = item.key === activeKey;
    const value = countOf(item);
    const Comp: any = item.target?.external ? "a" : Link;
    return (
      <Comp
        key={item.key}
        {...linkProps(item.target)}
        onClick={(e: React.MouseEvent) => go(e, item.target)}
        title={expanded ? item.hint : `${item.label}${item.hint ? ` · ${item.hint}` : ""}`}
        aria-current={active ? "page" : undefined}
        className={`group relative flex h-9 items-center rounded-md text-[12.5px] font-medium transition-colors ${
          active ? "bg-[#374151] text-white" : "text-[#e5e7eb] hover:bg-white/[0.07] hover:text-white"
        } ${depth > 0 ? "pl-9 pr-2" : "px-2.5"}`}
      >
        {depth > 0 ? (
          <span className={`absolute left-[22px] h-1.5 w-1.5 rounded-full ${active ? "bg-brand-500" : "bg-white/25 group-hover:bg-white/50"}`} />
        ) : Icon ? (
          <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? "text-white" : "text-[#cbd0dc]"}`} />
        ) : null}
        <span className={`truncate ${depth === 0 ? "ml-3" : ""} ${expanded ? "opacity-100" : "pointer-events-none w-0 opacity-0"}`}>{item.label}</span>
        {expanded ? (
          <CountPill value={value} alert={item.alert} />
        ) : (
          item.alert && typeof value === "number" && value > 0 && (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-500 ring-2 ring-[#1f222e]" />
          )
        )}
        {item.target?.external && expanded && <ExternalLink className="ml-auto h-3.5 w-3.5 text-white/40" />}
      </Comp>
    );
  };

  const renderSection = (item: NavItem) => {
    const Icon = item.icon ? ICONS[item.icon] : Package;
    const open = expanded && (openSection === item.key || hoverSection === item.key);
    const holdsActive = parentOfActive === item.key;
    const waiting = sectionAlert(item);
    return (
      <div
        key={item.key}
        className="space-y-0.5"
        onMouseEnter={() => setHoverSection(item.key)}
        onMouseLeave={() => setHoverSection((k) => (k === item.key ? null : k))}
      >
        <button
          type="button"
          onClick={() => {
            // Clicking keeps the choice once the pointer leaves (hover alone does not)
            setHoverSection(null);
            setOpenSection(openSection === item.key ? null : item.key);
          }}
          aria-expanded={open}
          title={expanded ? undefined : item.label}
          className={`relative flex h-9 w-full cursor-pointer items-center rounded-md px-2.5 text-left text-[12.5px] font-medium transition-colors ${
            holdsActive && !open ? "bg-[#374151] text-white" : "text-[#e5e7eb] hover:bg-white/[0.07] hover:text-white"
          }`}
        >
          <Icon className={`h-[18px] w-[18px] shrink-0 ${holdsActive ? "text-white" : "text-[#cbd0dc]"}`} />
          <span className={`ml-3 truncate ${expanded ? "opacity-100" : "w-0 opacity-0"}`}>{item.label}</span>
          {expanded ? (
            <span className="ml-auto flex items-center gap-1.5">
              {!open && waiting > 0 && <span className="h-2 w-2 rounded-full bg-brand-500" title={`${waiting} waiting`} />}
              <ChevronRight className={`h-3.5 w-3.5 text-white/70 transition-transform ${open ? "rotate-90" : ""}`} />
            </span>
          ) : (
            waiting > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-500 ring-2 ring-[#1f222e]" />
          )}
        </button>
        {open && (
          <div className="space-y-0.5 pb-1">
            {/* Dynamic tabs: a page with 0 orders is hidden (unless it is the one open now) */}
            {item.children!.filter((c) => c.key === activeKey || countOf(c) !== 0).map((c) => renderLeaf(c, 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && <div className="fixed inset-0 z-40 bg-[#1f222e]/50 lg:hidden" onClick={onCloseMobile} />}

      <aside
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false);
          setHoverSection(null);
        }}
        style={{ width: expanded ? SIDEBAR_EXPANDED : SIDEBAR_COLLAPSED }}
        className={`fixed inset-y-0 left-0 z-50 flex flex-col overflow-hidden border-r-2 border-brand-500 bg-[#1f222e] text-white transition-[width,transform] duration-200 ease-out ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        } ${expanded && !pinned ? "shadow-2xl" : ""}`}
        aria-label="Main navigation"
      >
        {/* Brand */}
        <div className="flex h-[60px] shrink-0 items-center gap-2.5 px-3">
          <Link href="/" className="flex min-w-0 items-center gap-2.5" onClick={(e) => go(e, { view: "dashboard" })}>
            <LogoMark className="h-9 w-9 shrink-0" />
            <span className={`min-w-0 leading-tight transition-opacity ${expanded ? "opacity-100" : "w-0 opacity-0"}`}>
              <span className="block truncate text-[15px] font-black tracking-tight">Logistics WorkHub</span>
              <span className="block truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-white/50">Dispatch desk</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={onTogglePinned}
            className={`ml-auto hidden h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-black/40 text-white/90 hover:bg-black/60 lg:flex ${expanded ? "" : "lg:hidden"}`}
            title={pinned ? "Collapse sidebar" : "Keep sidebar open"}
            aria-label={pinned ? "Collapse sidebar" : "Keep sidebar open"}
          >
            {pinned ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          <button type="button" onClick={onCloseMobile} className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-white/80 hover:bg-white/10 lg:hidden" aria-label="Close menu">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="mt-3 flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-2 pb-4 scrollbar-none">
          {items.map((item) => (item.children ? renderSection(item) : renderLeaf(item, 0)))}
        </nav>

        {/* Footer */}
        <div className={`shrink-0 border-t border-white/10 px-3 py-3 text-[10px] text-white/40 transition-opacity ${expanded ? "opacity-100" : "opacity-0"}`}>
          Alt+1…6 switches pages · Ctrl+K searches
        </div>
      </aside>
    </>
  );
}
