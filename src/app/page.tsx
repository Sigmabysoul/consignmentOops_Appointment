"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { parseUrlViewState, buildUrlViewSearch, isNavigationChange, DEFAULT_VIEW, type UrlViewState } from "@/lib/url-view-state";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { StatusRail, type RailItem } from "@/components/shell/StatusRail";
import type { NavTarget } from "@/components/shell/nav-config";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { BookingView } from "@/components/booking/BookingView";
import { AppointmentView } from "@/components/appointment/AppointmentView";
import { UpcomingView } from "@/components/upcoming/UpcomingView";
import { DeliveredView } from "@/components/appointment/DeliveredView";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { colorClasses, isRecordSubview } from "@/lib/appointment-status";
import { isSameTab, type OrderLocation } from "@/lib/order-location";
import { getDeskDateConfig } from "@/components/toolbar/FilterToolbar";
import { KanbanView } from "@/components/views/KanbanView";
import { TimelineView } from "@/components/views/TimelineView";
import { OrderDetailsDrawer, type DrawerFocus } from "@/components/drawer/OrderDetailsDrawer";
import { FilterToolbar } from "@/components/toolbar/FilterToolbar";
import { ShippingPresetsModal } from "@/components/presets/ShippingPresetsModal";
import { useToast } from "@/components/ui/Toast";
import { ArrowRight, CalendarCheck2, GanttChartSquare, Hourglass, Kanban, Lock, RefreshCw, Search, Sliders, Truck, X } from "lucide-react";
import {
  SessionUser,
  AppointmentOrder,
  CourierPresetItem,
  DashboardStats,
  ActiveView,
  AppointmentSubview,
} from "@/lib/types";

export default function AppointmentDashboard() {
  const router = useRouter();
  const { showToast } = useToast();

  // Authentication State
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Page shown on "/": the dashboard, or one of the desks (?view=…)
  const [activeView, setActiveView] = useState<ActiveView>(DEFAULT_VIEW);
  // Appointment desk list: not booked (default) / booked (date entered or slip) / POD pending
  const [apptView, setApptView] = useState<AppointmentSubview>("no_slip");

  // Data States
  const [orders, setOrders] = useState<AppointmentOrder[]>([]);
  const [courierPresets, setCourierPresets] = useState<CourierPresetItem[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Filter & Pagination States
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalOrders, setTotalOrders] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [searchTerm, setSearchTerm] = useState<string>("");
  // The list query follows the search box 300 ms after typing stops (not on every key press)
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), searchTerm ? 300 : 0);
    return () => clearTimeout(t);
  }, [searchTerm]);
  // Search finds an order in any tab: where each match is (shown when it is not in the open tab)
  const [locateMatches, setLocateMatches] = useState<Array<{ id: string; roPoNumber: string; channel: string; location: OrderLocation }>>([]);
  useEffect(() => {
    const q = debouncedSearch.trim();
    if (q.length < 3) {
      setLocateMatches([]);
      return;
    }
    const ctrl = new AbortController();
    fetch(`/api/orders/locate?search=${encodeURIComponent(q)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { matches: [] }))
      .then((d) => setLocateMatches(Array.isArray(d.matches) ? d.matches : []))
      .catch(() => {});
    return () => ctrl.abort();
  }, [debouncedSearch]);
  const [selectedChannel, setSelectedChannel] = useState<string>("ALL");
  const [selectedCourier, setSelectedCourier] = useState<string>("ALL");
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>("ALL");
  const [selectedStatus, setSelectedStatus] = useState<string>("ALL");
  const [selectedDeliveryStatus, setSelectedDeliveryStatus] = useState<string>("ALL");
  const [quickDate, setQuickDate] = useState<string>("all");
  const [dateType, setDateType] = useState<string>("plannedPickupDate");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  // Kanban column totals from the server (the board loads each column separately)
  const [kanbanMeta, setKanbanMeta] = useState<{ counts: Record<string, number>; columnLimit: number } | null>(null);

  // Switching views always starts at page 1
  const selectView = useCallback((view: ActiveView) => {
    setActiveView(view);
    setPage(1);
  }, []);

  // Selected Order for Drawer
  const [selectedDrawerOrder, setSelectedDrawerOrder] = useState<AppointmentOrder | null>(null);
  // What the drawer opens on: the Master AWB field (ready to type) or the Documents tab
  const [drawerFocus, setDrawerFocus] = useState<{ target?: DrawerFocus; nonce: number }>({ nonce: 0 });
  const openDrawer = useCallback((order: AppointmentOrder, target?: DrawerFocus) => {
    setDrawerFocus((f) => ({ target, nonce: f.nonce + 1 }));
    setSelectedDrawerOrder(order);
  }, []);

  // Shipping Rate Presets Modal State
  const [isPresetsModalOpen, setIsPresetsModalOpen] = useState(false);

  // ── Shareable URL state (?view=&channel=&date=&order=) ──
  // Read once on mount so a reload keeps the desk, platform, date filter and open drawer, and
  // a link sent to a colleague opens the same screen.
  const pendingUrlOrderRef = useRef<string | null>(null);
  const [urlReady, setUrlReady] = useState(false);
  const lastUrlStateRef = useRef<UrlViewState | null>(null);
  const applyingPopStateRef = useRef(false);

  useEffect(() => {
    const s = parseUrlViewState(window.location.search);
    if (s.view) setActiveView(s.view);
    if (s.channel) setSelectedChannel(s.channel);
    if (s.date) setQuickDate(s.date);
    if (s.appt) setApptView(s.appt);
    pendingUrlOrderRef.current = s.order ?? null;
    // "/?presets=1" (sidebar / Quick actions on other pages) opens the rate presets window
    const params = new URLSearchParams(window.location.search);
    if (params.get("presets") === "1") {
      setIsPresetsModalOpen(true);
      params.delete("presets");
      const qs = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
    }
  }, []);


  // Private Personal Note Quick Editor Modal State
  const [activeNoteModal, setActiveNoteModal] = useState<{
    order: AppointmentOrder;
    noteText: string;
  } | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Save isolated personal note from hoisted modal
  const handleSavePersonalNote = async () => {
    if (!activeNoteModal) return;

    setIsSavingNote(true);
    try {
      const res = await fetch(`/api/orders/${activeNoteModal.order.id}/note`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: activeNoteModal.noteText }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to save private note");
      }

      showToast("Private note saved (isolated to Appointment desk)", "success");
      setActiveNoteModal(null);
      handleRefresh();
    } catch (err: any) {
      showToast(err.message || "Failed to save note", "error");
    } finally {
      setIsSavingNote(false);
    }
  };

  // Global Keyboard Shortcuts (Alt+1 … Alt+6: Dashboard, Upcoming, Ready to pickup, Appointments, Kanban, Timeline)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const order: ActiveView[] = ["dashboard", "upcoming", "booking", "appointment", "kanban", "timeline"];
      const idx = e.altKey ? Number(e.key) - 1 : -1;
      if (idx >= 0 && idx < order.length) {
        e.preventDefault();
        selectView(order[idx]);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectView]);

  // 1. Check Authentication on Mount
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) => {
        if (!res.ok) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        if (data.user) {
          setCurrentUser(data.user);
        } else {
          router.push("/login");
        }
      })
      .catch(() => router.push("/login"))
      .finally(() => setIsAuthLoading(false));
  }, [router]);

  // Open the linked order's drawer once signed in (hidden / unknown orders just stay closed)
  useEffect(() => {
    if (!currentUser || urlReady) return;
    const orderId = pendingUrlOrderRef.current;
    pendingUrlOrderRef.current = null;
    if (!orderId) {
      setUrlReady(true);
      return;
    }
    fetch(`/api/orders/${encodeURIComponent(orderId)}`)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.order) setSelectedDrawerOrder(data.order);
      })
      .catch(() => {})
      .finally(() => setUrlReady(true));
  }, [currentUser, urlReady]);

  // Mirror the screen into the address bar: desk / platform changes add a history entry,
  // date filter and drawer changes only replace the current one.
  const drawerOrderId = selectedDrawerOrder?.id;
  useEffect(() => {
    if (!urlReady) return;
    const next: UrlViewState = { view: activeView, channel: selectedChannel, date: quickDate as any, appt: apptView, order: drawerOrderId };
    const search = buildUrlViewSearch(next, window.location.search);
    const prev = lastUrlStateRef.current;
    const fromPopState = applyingPopStateRef.current;
    applyingPopStateRef.current = false;
    lastUrlStateRef.current = next;
    if (search === window.location.search) return;
    const url = `${window.location.pathname}${search}${window.location.hash}`;
    if (prev && !fromPopState && isNavigationChange(prev, next)) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }, [urlReady, activeView, selectedChannel, quickDate, apptView, drawerOrderId]);

  // Browser Back / Forward restores the desk, platform and date filter (and closes a stale drawer)
  useEffect(() => {
    const onPopState = () => {
      const s = parseUrlViewState(window.location.search);
      applyingPopStateRef.current = true;
      setActiveView(s.view ?? DEFAULT_VIEW);
      setPage(1);
      setSelectedChannel(s.channel ?? "ALL");
      setQuickDate(s.date ?? "all");
      setApptView(s.appt ?? "no_slip");
      setSelectedDrawerOrder((cur) => (cur && cur.id === s.order ? cur : null));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // 2. Fetch Courier Presets
  useEffect(() => {
    if (!currentUser) return;
    fetch("/api/couriers")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setCourierPresets(data);
        }
      })
      .catch(() => {});
  }, [currentUser]);

  // 3. Fetch Dashboard Stats (Includes channel counts & warehouses)
  // Senior logistics manager: pending junior changes (sidebar, bell, dashboard), refreshed with the stats
  const [pendingApprovals, setPendingApprovals] = useState<number | null>(null);
  const isSeniorRef = useRef(false);
  isSeniorRef.current = Boolean(currentUser?.globalPermissions?.includes("logistics.senior"));

  // Speed: one stats request at a time; a newer call is skipped while one is still running
  const statsInFlight = useRef(false);
  const statsQueued = useRef(false);
  const statsViewRef = useRef(activeView);
  statsViewRef.current = activeView;
  // Desk counters follow the platform picked in the top bar (the platform menu keeps every platform's count)
  const statsChannelRef = useRef(selectedChannel);
  statsChannelRef.current = selectedChannel;
  const fetchStats = useCallback(function run() {
    if (statsInFlight.current) {
      statsQueued.current = true; // run once more when the current one finishes
      return;
    }
    statsInFlight.current = true;
    const statsParams = new URLSearchParams({ tab: statsViewRef.current });
    if (statsChannelRef.current && statsChannelRef.current !== "ALL") statsParams.set("channel", statsChannelRef.current);
    fetch(`/api/dashboard/stats?${statsParams}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.stats) {
          setStats(data.stats);
        }
      })
      .then(() => (isSeniorRef.current ? fetch("/api/approvals/summary").then((r) => (r.ok ? r.json() : null)) : null))
      .then((data) => {
        if (data && typeof data.pending === "number") setPendingApprovals(data.pending);
      })
      .catch(() => {})
      .finally(() => {
        statsInFlight.current = false;
        if (statsQueued.current) {
          statsQueued.current = false;
          run();
        }
      });
  }, [activeView, selectedChannel]);

  // Derive channel counts and total count matching current active tab
  const effectiveChannelCounts = useMemo(() => {
    if (!stats) return {};
    if (activeView === "upcoming") {
      return stats.upcomingChannelCounts || {};
    }
    if (activeView === "booking") {
      return stats.bookingChannelCounts || {};
    }
    if (activeView === "appointment") {
      return stats.appointmentChannelCounts || {};
    }
    return stats.channelCounts || {};
  }, [stats, activeView]);

  const effectiveTotalOrdersCount = useMemo(() => {
    if (!stats) return totalOrders;
    if (activeView === "upcoming") {
      return stats.upcomingCount ?? totalOrders;
    }
    if (activeView === "booking") {
      return stats.bookingCount ?? totalOrders;
    }
    if (activeView === "appointment") {
      return stats.appointmentCount ?? totalOrders;
    }
    return stats.totalOrders ?? totalOrders;
  }, [stats, activeView, totalOrders]);

  // 4. Fetch Paginated Orders
  // Speed: a new filter/page request cancels the previous one (no stale results, no pile-up);
  // a background refresh is skipped while any request is still running.
  const ordersAbort = useRef<AbortController | null>(null);
  const fetchOrders = useCallback((isBackground = false) => {
    if (!currentUser) return;
    // The dashboard only needs the counts (stats), never an order list
    if (activeView === "dashboard") {
      ordersAbort.current?.abort();
      ordersAbort.current = null;
      setIsLoadingOrders(false);
      setIsRefreshing(false);
      return;
    }
    if (isBackground && ordersAbort.current) return;
    ordersAbort.current?.abort();
    const controller = new AbortController();
    ordersAbort.current = controller;
    if (!isBackground) {
      setIsLoadingOrders(true);
    }

    // Kanban is loaded per column by the server (exact counts, no page cap); the timeline shows up to 100
    const effectivePageSize = activeView === "timeline" ? 100 : pageSize;

    const params = new URLSearchParams({
      page: String(activeView === "kanban" ? 1 : page),
      pageSize: String(effectivePageSize),
      search: debouncedSearch,
      tab: activeView,
      appt: apptView,
      channel: selectedChannel,
      courier: selectedCourier,
      warehouse: selectedWarehouse,
      courierStatus: selectedStatus,
      deliveryStatus: selectedDeliveryStatus,
      quickDate,
      dateType,
      startDate,
      endDate,
      sortBy,
      sortDir,
    });

    fetch(`/api/orders?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load orders");
        return res.json();
      })
      .then((data) => {
        if (data.orders) {
          setOrders(data.orders);
          setTotalOrders(data.pagination.total);
          setTotalPages(data.pagination.totalPages);
          setKanbanMeta(data.kanban || null);
        }
      })
      .catch((err) => {
        if (err?.name === "AbortError") return; // replaced by a newer request
        console.error("Order fetch error:", err);
        if (!isBackground) {
          showToast(err.message || "Failed to load orders", "error");
        }
      })
      .finally(() => {
        if (ordersAbort.current !== controller) return; // a newer request owns the loading state
        ordersAbort.current = null;
        setIsLoadingOrders(false);
        setIsRefreshing(false);
      });
  }, [
    currentUser,
    activeView,
    apptView,
    page,
    pageSize,
    debouncedSearch,
    selectedChannel,
    selectedCourier,
    selectedWarehouse,
    selectedStatus,
    selectedDeliveryStatus,
    quickDate,
    dateType,
    startDate,
    endDate,
    sortBy,
    sortDir,
  ]);

  // Refetch when filters or pagination change
  useEffect(() => {
    if (currentUser) {
      fetchOrders();
      fetchStats();
    }
  }, [currentUser, fetchOrders, fetchStats]);

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    fetchOrders();
    fetchStats();
  }, [fetchOrders, fetchStats]);

  // Live cross-tab & cross-app real-time synchronization
  useEffect(() => {
    if (!currentUser) return;

    // 1. Window focus / visibility listener
    const onWindowFocus = () => {
      fetchOrders(true);
      fetchStats();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        fetchOrders(true);
        fetchStats();
      }
    };
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // 2. BroadcastChannel cross-window sync
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        bc = new BroadcastChannel("consignment_orders_sync");
        bc.onmessage = (event) => {
          if (event.data?.type === "order_created" || event.data?.type === "order_updated") {
            fetchOrders(true);
            fetchStats();
          }
        };
      }
    } catch {}

    // 3. Storage event fallback
    const onStorage = (e: StorageEvent) => {
      if (e.key === "consignment_orders_sync_trigger") {
        fetchOrders(true);
        fetchStats();
      }
    };
    window.addEventListener("storage", onStorage);

    // 4. Background sync while the tab is visible: orders every 10s, counts every 30s. (Every 4s
    // with ~20 count queries each time kept the database busy and slowed every list load.)
    let tick = 0;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        tick += 1;
        fetchOrders(true);
        if (tick % 3 === 0) fetchStats();
      }
    }, 10000);

    return () => {
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("storage", onStorage);
      clearInterval(interval);
      if (bc) bc.close();
    };
  }, [currentUser, fetchOrders, fetchStats]);

  const handleSortChange = (field: string) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortDir("desc");
    }
  };

  const handleSortDirToggle = () => {
    setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
  };

  // Synchronize default date filtering field with active view
  // (In booking section all filters based on pickup date; in appointment section on appointment date)
  // Each desk filters on its own date (plan v3): Upcoming → main app pickup date, Ready to Pickup → planned
  // pickup date, Appointment → actual pickup date (no-slip list) / appointment date (booked list).
  useEffect(() => {
    const cfg = getDeskDateConfig(activeView, apptView);
    setDateType(cfg.dateTypes[0].value);
    // Upcoming lists the soonest pickup first; Delivered the latest delivery; the other desks newest-created first
    setSortBy(defaultSortFor(activeView, apptView));
    setSortDir(activeView === "upcoming" ? "asc" : "desc");
    // A quick date this desk does not offer (e.g. "Not booked yet" off Ready to Pickup) resets to All dates
    setQuickDate((q) => (cfg.pills.some((p) => p.id === q) ? q : "all"));
  }, [activeView, apptView]);

  // Sidebar / dashboard navigation to a desk (and its list / quick date) without a reload
  const navigateTo = useCallback((t: NavTarget) => {
    if (!t.view) return;
    setActiveView(t.view);
    if (t.appt) setApptView(t.appt);
    else if (t.view === "appointment") setApptView("no_slip");
    setQuickDate(t.date || "all");
    setPage(1);
    window.scrollTo({ top: 0 });
  }, []);

  const handleResetFilters = () => {
    setSearchTerm("");
    setSelectedChannel("ALL");
    setSelectedCourier("ALL");
    setSelectedWarehouse("ALL");
    setSelectedStatus("ALL");
    setSelectedDeliveryStatus("ALL");
    setQuickDate("all");
    setStartDate("");
    setEndDate("");
    setDateType(getDeskDateConfig(activeView, apptView).dateTypes[0].value);
    setSortBy(defaultSortFor(activeView, apptView));
    setSortDir(activeView === "upcoming" ? "asc" : "desc");
    setPage(1);
  };

  // Jump to the tab a searched order is in (search text kept; other filters cleared so it shows)
  const goToLocation = (loc: OrderLocation, channel: string) => {
    if (!loc.view) return;
    setSelectedCourier("ALL");
    setSelectedWarehouse("ALL");
    setSelectedStatus("ALL");
    setSelectedDeliveryStatus("ALL");
    setStartDate("");
    setEndDate("");
    if (selectedChannel !== "ALL" && selectedChannel !== channel) setSelectedChannel("ALL");
    navigateTo({ view: loc.view, appt: loc.appt });
  };

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-surface-page flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <span className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-medium text-slate-500">
            Loading Logistics WorkHub…
          </span>
        </div>
      </div>
    );
  }

  if (!currentUser) return null;

  const DESK_META: Record<Exclude<ActiveView, "dashboard">, { icon: React.ComponentType<{ className?: string }>; title: string; description: string }> = {
    upcoming: { icon: Hourglass, title: "Upcoming orders", description: "New and In Processing orders not fully packed yet: the pickups to plan for" },
    booking: { icon: Truck, title: "Ready to pickup", description: "Fully packed orders: book the truck and set the planned pickup date" },
    appointment: { icon: CalendarCheck2, title: "In-Transit", description: "Picked-up orders: book the delivery appointment, then mark delivered with the POD" },
    kanban: { icon: Kanban, title: "Kanban board", description: "Every open order by stage: what is remaining and what has gone" },
    timeline: { icon: GanttChartSquare, title: "Timeline", description: "Open orders on a schedule (up to 100)" },
  };

  // The status list on the left of a desk (reference panel: "Pending AWB · Ready to ship · …")
  // The team's own status tabs dragged into a new order: shown at once, saved for everyone
  const reorderCustomStatuses = async (keys: string[]) => {
    const ids = keys.map((k) => k.replace(/^custom:/, ""));
    const before = stats?.appointmentCustomStatuses || [];
    const byId = new Map(before.map((st) => [st.id, st]));
    const next = ids.map((id) => byId.get(id)).filter(Boolean).map((st, position) => ({ ...st!, position }));
    setStats((s) => (s ? { ...s, appointmentCustomStatuses: next } : s));
    try {
      const res = await fetch("/api/appointment-statuses", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: ids }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || "Could not save the new order");
    } catch (err: any) {
      setStats((s) => (s ? { ...s, appointmentCustomStatuses: before } : s));
      showToast(err?.message || "Could not save the new order", "error");
    }
  };

  const rail: { title: string; items: RailItem[]; active: string; onSelect: (key: string) => void; footer?: string; onReorder?: (keys: string[]) => void } | null =
    activeView === "booking"
      ? {
          title: "Pickup status",
          active: quickDate,
          onSelect: (k) => {
            setQuickDate(k);
            setPage(1);
          },
          items: [
            { key: "unplanned", label: "Not booked yet", count: stats?.bookingUnplannedCount, alert: true, hint: "No planned pickup date yet" },
            { key: "overdue", label: "Missed pickup", count: stats?.bookingMissedCount, alert: true, hint: "Planned day passed: reschedule" },
            { key: "today", label: "Pickup today", count: stats?.bookingTodayCount },
            { key: "tomorrow", label: "Pickup tomorrow", count: stats?.bookingTomorrowCount },
            { key: "all", label: "All packed", count: stats?.bookingCount, keep: true },
          ],
          footer: "By planned pickup date (set in this app only).",
        }
      : activeView === "appointment"
      ? {
          title: "Appointment status",
          active: apptView,
          onReorder: reorderCustomStatuses,
          onSelect: (k) => {
            setApptView(k as AppointmentSubview);
            setPage(1);
          },
          items: [
            { key: "all", label: "All data", count: stats?.appointmentCount, keep: true, hint: "Every in-transit order, whatever its status (delivered left out)" },
            { key: "no_slip", label: "Not booked", count: stats?.appointmentNoSlipCount, alert: true, hint: "Picked up, no appointment date and no slip yet" },
            { key: "booked", label: "Appointment booked", count: stats?.appointmentBookedCount },
            { key: "pod_pending", label: "POD pending", count: stats?.appointmentPodPendingCount, alert: true, hint: "Delivered, POD still to upload" },
            { key: "undelivered", label: "Undelivered", count: stats?.appointmentUndeliveredCount, alert: true, hint: "Delivery failed: mark delivered or send RTO" },
            { key: "rto", label: "RTO", count: stats?.appointmentRtoCount, hint: "Returned to origin" },
            // The team's own statuses: one tab each, while it holds orders
            ...(stats?.appointmentCustomStatuses || []).map((st) => ({
              key: `custom:${st.id}`,
              label: st.label,
              count: st.count,
              dotClass: colorClasses(st.color).dot,
              movable: true,
              hint: "Your own status: set it from an order's status dropdown. Drag to reorder.",
            })),
            { key: "delivered", label: "Delivered", count: stats?.appointmentDeliveredCount, hint: "Every order delivered with its POD, and its full story" },
            { key: "grn", label: "GRN", count: stats?.appointmentGrnCount, alert: true, hint: "Delivered, the GRN flagged an issue (shortage / damage)" },
            { key: "archived", label: "Archived", count: stats?.appointmentArchivedCount, keep: true, hint: "Archived after the GRN (clear or resolved)" },
          ],
          footer: "Pick a status in an order's status dropdown to move it to that tab; \"Create new status\" there adds a tab. Drag your own tabs to reorder them. Tabs with no orders are hidden.",
        }
      : activeView === "upcoming"
      ? {
          title: "By pickup date",
          active: quickDate,
          onSelect: (k) => {
            setQuickDate(k);
            setPage(1);
          },
          items: [
            { key: "overdue", label: "Missed pickup", count: stats?.upcomingMissedCount, alert: true, hint: "Pickup date passed, still not fully packed" },
            { key: "yesterday", label: "Yesterday", count: stats?.upcomingYesterdayCount },
            { key: "today", label: "Today", count: stats?.upcomingTodayCount },
            { key: "tomorrow", label: "Tomorrow", count: stats?.upcomingTomorrowCount },
            { key: "unplanned", label: "No pickup date", count: stats?.upcomingNoPickupDateCount, hint: "Pickup date not set in the main app" },
            { key: "ro_expired", label: "RO expired", count: stats?.upcomingRoExpiredCount, alert: true },
            { key: "all", label: "All dates", count: stats?.upcomingCount, keep: true },
          ],
          footer: "By the pickup date set in the main app.",
        }
      : null;

  const toolbar = (
    <FilterToolbar
      embedded
      hideQuickDates={activeView === "booking" || activeView === "upcoming"}
      searchTerm={searchTerm}
      onSearchChange={(val) => {
        setSearchTerm(val);
        setPage(1);
      }}
      selectedCourier={selectedCourier}
      onCourierChange={(cr) => {
        setSelectedCourier(cr);
        setPage(1);
      }}
      courierPresets={courierPresets}
      selectedWarehouse={selectedWarehouse}
      onWarehouseChange={(wh) => {
        setSelectedWarehouse(wh);
        setPage(1);
      }}
      warehouses={stats?.warehouses || []}
      selectedStatus={selectedStatus}
      onStatusChange={(st) => {
        setSelectedStatus(st);
        setPage(1);
      }}
      selectedDeliveryStatus={selectedDeliveryStatus}
      onDeliveryStatusChange={(ds) => {
        setSelectedDeliveryStatus(ds);
        setPage(1);
      }}
      quickDate={quickDate}
      onQuickDateChange={(qd) => {
        setQuickDate(qd);
        setPage(1);
      }}
      dateType={dateType}
      onDateTypeChange={(dt) => {
        setDateType(dt);
        setPage(1);
      }}
      startDate={startDate}
      onStartDateChange={(sd) => {
        setStartDate(sd);
        setPage(1);
      }}
      endDate={endDate}
      onEndDateChange={(ed) => {
        setEndDate(ed);
        setPage(1);
      }}
      sortBy={sortBy}
      sortDir={sortDir}
      onSortChange={handleSortChange}
      onSortDirToggle={handleSortDirToggle}
      onResetFilters={handleResetFilters}
      activeView={activeView}
      appointmentSubview={apptView}
    />
  );

  const meta = activeView === "dashboard" ? null : DESK_META[activeView];

  return (
    <AppShell
      user={currentUser}
      location={{ path: "/", view: activeView, appt: apptView, date: quickDate }}
      counts={{ ...(stats || {}), approvals: pendingApprovals }}
      channel={selectedChannel}
      channelCounts={effectiveChannelCounts}
      totalCount={
        // Desk totals now follow the picked platform; the menu's "All channels" still means every platform
        selectedChannel === "ALL"
          ? effectiveTotalOrdersCount
          : Object.values(effectiveChannelCounts).reduce((n: number, v) => n + (Number(v) || 0), 0)
      }
      onChannelChange={(platform) => {
        setSelectedChannel(platform);
        setPage(1);
      }}
      onNavigate={(t) => {
        if (!t.view) return false;
        navigateTo(t);
        return true;
      }}
      onRefresh={handleRefresh}
      isRefreshing={isRefreshing}
      onOpenPresets={() => setIsPresetsModalOpen(true)}
      onOpenOrder={(order) => openDrawer(order)}
    >
      {activeView === "dashboard" ? (
        <DashboardView
          user={currentUser}
          stats={stats}
          pendingApprovals={pendingApprovals}
          onNavigate={navigateTo}
          onSelectPlatform={(code) => {
            setSelectedChannel(code);
            navigateTo({ view: "booking" });
          }}
          onOpenPresets={() => setIsPresetsModalOpen(true)}
        />
      ) : (
        <div className="ui-card overflow-clip">
          {meta && (
            <PageHeader
              icon={meta.icon}
              title={meta.title}
              description={meta.description}
              actions={
                <>
                  <span className="hidden text-[12px] text-[#737373] sm:inline">
                    {isLoadingOrders ? "Loading…" : `${totalOrders.toLocaleString("en-IN")} order${totalOrders === 1 ? "" : "s"}`}
                  </span>
                  {(activeView === "booking" || activeView === "appointment") && (
                    <button type="button" onClick={() => setIsPresetsModalOpen(true)} className="ui-btn-secondary h-9 px-3 text-[13px]">
                      <Sliders className="h-4 w-4" /> Rate presets
                    </button>
                  )}
                  <button type="button" onClick={handleRefresh} disabled={isRefreshing} className="ui-btn-primary h-9 px-3 text-[13px]">
                    <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} /> Refresh
                  </button>
                </>
              }
            />
          )}
          <div className="flex flex-col md:flex-row">
            {rail && <StatusRail title={rail.title} items={rail.items} active={rail.active} onSelect={rail.onSelect} footer={rail.footer} onReorder={rail.onReorder} />}
            <div className="flex min-w-0 flex-1 flex-col gap-3 bg-[#fbfbfc] p-3">
              {toolbar}

              {/* Upcoming: New / In Processing orders not fully packed yet (read-only forecast) */}
              {activeView === "upcoming" && (
                <UpcomingView
                  orders={orders}
                  isLoading={isLoadingOrders}
                  page={page}
                  totalOrders={totalOrders}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
                  onQuickNoteClick={(order) => setActiveNoteModal({ order, noteText: order.personalNote || "" })}
                />
              )}

              {/* Ready to Pickup ("booking"): fully packed orders, book the truck + planned pickup date */}
              {activeView === "booking" && (
                <BookingView
                  orders={orders}
                  isLoading={isLoadingOrders}
                  courierPresets={courierPresets}
                  warehouses={stats?.warehouses || []}
                  page={page}
                  pageSize={pageSize}
                  totalOrders={totalOrders}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onOpenOrderDrawer={(order, focus) => openDrawer(order, focus)}
                  onOrderUpdated={handleRefresh}
                  onOpenPresets={() => setIsPresetsModalOpen(true)}
                  onQuickNoteClick={(order) => setActiveNoteModal({ order, noteText: order.personalNote || "" })}
                  onSwitchToAppointment={(order) => {
                    navigateTo({ view: "appointment" });
                    if (order) setSelectedDrawerOrder(order);
                  }}
                />
              )}

              {/* Search: matches that sit in another tab, with a jump there */}
              {searchTerm.trim().length >= 3 && (activeView === "upcoming" || activeView === "booking" || activeView === "appointment") && (
                <OtherTabMatches
                  matches={locateMatches.filter((m) => !isSameTab(m.location, activeView, apptView))}
                  onGo={(m) => goToLocation(m.location, m.channel)}
                />
              )}

              {/* Delivered: the team's record, every delivery with its story */}
              {activeView === "appointment" && isRecordSubview(apptView) && (
                <DeliveredView
                  variant={apptView as "delivered" | "grn" | "archived"}
                  orders={orders}
                  isLoading={isLoadingOrders}
                  page={page}
                  totalOrders={totalOrders}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
                />
              )}

              {/* Appointments: picked-up orders (not booked / booked / POD pending, chosen in the status list) */}
              {activeView === "appointment" && !isRecordSubview(apptView) && (
                <AppointmentView
                  orders={orders}
                  isLoading={isLoadingOrders}
                  courierPresets={courierPresets}
                  warehouses={stats?.warehouses || []}
                  page={page}
                  pageSize={pageSize}
                  totalOrders={totalOrders}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
                  onOrderUpdated={handleRefresh}
                  onOpenPresets={() => setIsPresetsModalOpen(true)}
                  onQuickNoteClick={(order) => setActiveNoteModal({ order, noteText: order.personalNote || "" })}
                  subview={apptView}
                  onSubviewChange={(v) => {
                    setApptView(v);
                    setPage(1);
                  }}
                  hideSubviewTabs
                  noSlipCount={stats?.appointmentNoSlipCount}
                  bookedCount={stats?.appointmentBookedCount}
                  podPendingCount={stats?.appointmentPodPendingCount}
                  undeliveredCount={stats?.appointmentUndeliveredCount}
                  rtoCount={stats?.appointmentRtoCount}
                  customStatuses={stats?.appointmentCustomStatuses || []}
                />
              )}

              {/* Kanban: remaining vs gone */}
              {activeView === "kanban" && (
                <KanbanView
                  orders={orders}
                  stageCounts={kanbanMeta?.counts}
                  columnLimit={kanbanMeta?.columnLimit}
                  isLoading={isLoadingOrders}
                  onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
                  onQuickNoteClick={(order) => setActiveNoteModal({ order, noteText: order.personalNote || "" })}
                  onOrderUpdated={handleRefresh}
                  onBookOrder={(order) => {
                    // Booking is done on the Ready to pickup desk, not from the board
                    navigateTo({ view: "booking" });
                    setSearchTerm(order.roPoNumber);
                  }}
                />
              )}

              {/* Timeline */}
              {activeView === "timeline" && (
                <TimelineView
                  orders={orders}
                  isLoading={isLoadingOrders}
                  onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
                  onQuickNoteClick={(order) => setActiveNoteModal({ order, noteText: order.personalNote || "" })}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Order Details Slide-Out Drawer ── */}
      {selectedDrawerOrder && (
        <OrderDetailsDrawer
          key={`${selectedDrawerOrder.id}:${drawerFocus.nonce}`}
          initialFocus={drawerFocus.target}
          order={selectedDrawerOrder}
          onClose={() => setSelectedDrawerOrder(null)}
          courierPresets={courierPresets}
          onOrderUpdated={handleRefresh}
        />
      )}

      {/* ── Personal Private Note Quick Editor Modal (Hoisted & Universal) ── */}
      {activeNoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="ui-overlay"
            onClick={() => setActiveNoteModal(null)}
          />

          <div className="ui-dialog max-w-md z-10 animate-slide-up p-5 space-y-4">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-100 flex items-center justify-center">
                  <Lock className="w-4 h-4 text-amber-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-sm text-slate-900">
                    Private Note: {activeNoteModal.order.roPoNumber}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Only visible on the Appointment desk. Never sent to the Consignment app.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveNoteModal(null)}
                className="ui-icon-btn"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Note Textarea */}
            <div>
              <label className="ui-label">
                Internal note
              </label>
              <textarea
                rows={4}
                value={activeNoteModal.noteText}
                onChange={(e) =>
                  setActiveNoteModal({
                    ...activeNoteModal,
                    noteText: e.target.value,
                  })
                }
                placeholder="Write personal notes about this order so you remember it (e.g. called driver Ramesh, gate pass number, dock 4 reserved, special handling required)..."
                className="ui-input resize-none"
                autoFocus
              />
              <p className="ui-muted mt-1">
                This note is stored in dedicated isolated storage. Other applications and consignment portals cannot see it.
              </p>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              {activeNoteModal.noteText && (
                <button
                  type="button"
                  onClick={() =>
                    setActiveNoteModal({
                      ...activeNoteModal,
                      noteText: "",
                    })
                  }
                  className="ui-btn-ghost text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                >
                  Clear note
                </button>
              )}
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setActiveNoteModal(null)}
                  className="ui-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingNote}
                  onClick={handleSavePersonalNote}
                  className="ui-btn-primary"
                >
                  {isSavingNote ? (
                    <span>Saving...</span>
                  ) : (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Save note</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ── Shipping Rate Presets Modal ── */}
      <ShippingPresetsModal
        isOpen={isPresetsModalOpen}
        onClose={() => setIsPresetsModalOpen(false)}
        onPresetsUpdated={handleRefresh}
      />
    </AppShell>
  );
}

function defaultSortFor(view: ActiveView, appt: AppointmentSubview): string {
  if (view === "upcoming") return "pickupDate";
  if (view === "appointment" && (appt === "delivered" || appt === "grn" || appt === "archived")) return "deliveryDate";
  return "createdAt";
}

/** Orders matching the search that are in another tab: where they are, and a jump there. */
function OtherTabMatches({
  matches,
  onGo,
}: {
  matches: Array<{ id: string; roPoNumber: string; channel: string; location: OrderLocation }>;
  onGo: (m: { id: string; roPoNumber: string; channel: string; location: OrderLocation }) => void;
}) {
  if (!matches.length) return null;
  return (
    <div className="ui-card border-sky-200 bg-sky-50/60 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-sky-900">
        <Search className="h-3.5 w-3.5" /> Also found in other tabs
      </div>
      <ul className="space-y-1.5">
        {matches.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[12.5px] shadow-xs">
            <span className="ui-mono font-semibold text-slate-900">{m.roPoNumber}</span>
            <ChannelBadge channel={m.channel} size="sm" />
            <span className={m.location.view ? "text-slate-700" : "text-slate-500 italic"}>{m.location.label}</span>
            {m.location.view && (
              <button type="button" onClick={() => onGo(m)} className="ui-btn-primary ui-btn-sm ml-auto">
                Go there <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
