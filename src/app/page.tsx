"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { parseUrlViewState, buildUrlViewSearch, isNavigationChange, type UrlViewState } from "@/lib/url-view-state";
import { useRouter } from "next/navigation";
import { AppHeader } from "@/components/layout/AppHeader";
import { BookingView } from "@/components/booking/BookingView";
import { AppointmentView } from "@/components/appointment/AppointmentView";
import { UpcomingView } from "@/components/upcoming/UpcomingView";
import { getDeskDateConfig } from "@/components/toolbar/FilterToolbar";
import { KanbanView } from "@/components/views/KanbanView";
import { TimelineView } from "@/components/views/TimelineView";
import { DocsVaultView } from "@/components/vault/DocsVaultView";
import { OrderDetailsDrawer, type DrawerFocus } from "@/components/drawer/OrderDetailsDrawer";
import { FilterToolbar } from "@/components/toolbar/FilterToolbar";
import { ShippingPresetsModal } from "@/components/presets/ShippingPresetsModal";
import { useToast } from "@/components/ui/Toast";
import { Lock, X } from "lucide-react";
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

  // View Mode: 1. Booking, 2. Appointment, 3. Kanban
  const [activeView, setActiveView] = useState<ActiveView>("booking");
  // Appointment desk list: picked up with no appointment slip (default) / slip on file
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
  }, []);

  // Shipping Rate Presets Modal State
  const [isPresetsModalOpen, setIsPresetsModalOpen] = useState(false);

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

  // Global Keyboard Shortcuts (Alt+1 to Alt+3 for view switching)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const order: ActiveView[] = ["upcoming", "booking", "appointment", "kanban", "timeline", "vault"];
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
      setActiveView(s.view ?? "booking");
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
  // Speed: one stats request at a time; a newer call is skipped while one is still running
  const statsInFlight = useRef(false);
  const statsQueued = useRef(false);
  const statsViewRef = useRef(activeView);
  statsViewRef.current = activeView;
  const fetchStats = useCallback(function run() {
    if (statsInFlight.current) {
      statsQueued.current = true; // run once more when the current one finishes
      return;
    }
    statsInFlight.current = true;
    fetch(`/api/dashboard/stats?tab=${statsViewRef.current}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.stats) {
          setStats(data.stats);
        }
      })
      .catch(() => {})
      .finally(() => {
        statsInFlight.current = false;
        if (statsQueued.current) {
          statsQueued.current = false;
          run();
        }
      });
  }, [activeView]);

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
    // The Docs Vault loads its own list
    if (activeView === "vault") {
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

  // The header's Refresh button also reloads the Docs Vault (keeping its filters)
  const [vaultNonce, setVaultNonce] = useState(0);
  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    setVaultNonce((n) => n + 1);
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
  // Each desk filters on its own date (plan v3): Upcoming → created date, Ready to Pickup → planned
  // pickup date, Appointment → actual pickup date (no-slip list) / appointment date (booked list).
  useEffect(() => {
    const cfg = getDeskDateConfig(activeView, apptView);
    setDateType(cfg.dateTypes[0].value);
    // A quick date this desk does not offer (e.g. "Not booked yet" off Ready to Pickup) resets to All dates
    setQuickDate((q) => (cfg.pills.some((p) => p.id === q) ? q : "all"));
  }, [activeView, apptView]);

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
    setSortBy("createdAt");
    setSortDir("desc");
    setPage(1);
  };

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-[#f6f7f9] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <span className="w-6 h-6 border-2 border-violet-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-medium text-slate-500">
            Loading Logistics WorkHub…
          </span>
        </div>
      </div>
    );
  }

  if (!currentUser) return null;

  return (
    <div className="min-h-screen flex flex-col bg-[#f6f7f9]">
      {/* ── Header: desks + channel filter ── */}
      <AppHeader
        user={currentUser}
        activeView={activeView}
        onSelectView={selectView}
        selectedPlatform={selectedChannel}
        onSelectPlatform={(platform) => {
          setSelectedChannel(platform);
          setPage(1);
        }}
        channelCounts={effectiveChannelCounts}
        totalOrdersCount={effectiveTotalOrdersCount}
        upcomingCount={stats?.upcomingCount}
        bookingCount={stats?.bookingCount}
        appointmentCount={stats?.appointmentCount}
        onRefresh={handleRefresh}
        isRefreshing={isRefreshing}
        onOpenPresets={() => setIsPresetsModalOpen(true)}
      />

      {/* ── Main Workspace ── */}
      <main className="ui-page flex-1 py-4 sm:py-5 flex flex-col gap-4">
        {/* ── Universal Filter & Sorting Toolbar ── */}
        {activeView !== "vault" && (
        <FilterToolbar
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
        )}

        {/* Docs Vault: limited, read-only access to logistics documents (open / download, LR number) */}
        {activeView === "vault" && (
          <div className="flex-1">
            <DocsVaultView channel={selectedChannel} refreshKey={vaultNonce} />
          </div>
        )}

        {/* Upcoming: New / In Processing orders not fully packed yet (read-only forecast) */}
        {activeView === "upcoming" && (
          <div className="flex-1">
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
          </div>
        )}

        {/* Ready to Pickup ("booking"): fully packed orders, book the truck + planned pickup date */}
        {activeView === "booking" && (
          <div className="flex-1">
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
              onQuickNoteClick={(order) =>
                setActiveNoteModal({
                  order,
                  noteText: order.personalNote || "",
                })
              }
              onSwitchToAppointment={(order) => {
                selectView("appointment");
                if (order) setSelectedDrawerOrder(order);
              }}
            />
          </div>
        )}

        {/* Part 2: Appointment & CN Desk (Priority: CN & Appointment Date, Manual Status) */}
        {activeView === "appointment" && (
          <div className="flex-1">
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
              onQuickNoteClick={(order) =>
                setActiveNoteModal({
                  order,
                  noteText: order.personalNote || "",
                })
              }
              subview={apptView}
              onSubviewChange={(v) => {
                setApptView(v);
                setPage(1);
              }}
              noSlipCount={stats?.appointmentNoSlipCount}
              bookedCount={stats?.appointmentBookedCount}
              podPendingCount={stats?.appointmentPodPendingCount}
            />
          </div>
        )}

        {/* Part 3: Normal Kanban View (Gone vs Remaining) */}
        {activeView === "kanban" && (
          <div className="flex-1">
            <KanbanView
              orders={orders}
              stageCounts={kanbanMeta?.counts}
              columnLimit={kanbanMeta?.columnLimit}
              isLoading={isLoadingOrders}
              onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
              onQuickNoteClick={(order) =>
                setActiveNoteModal({
                  order,
                  noteText: order.personalNote || "",
                })
              }
              onOrderUpdated={handleRefresh}
            />
          </div>
        )}

        {/* View 3: Schedule Timeline View */}
        {activeView === "timeline" && (
          <div className="flex-1">
            <TimelineView
              orders={orders}
              isLoading={isLoadingOrders}
              onOpenOrderDrawer={(order) => setSelectedDrawerOrder(order)}
              onQuickNoteClick={(order) =>
                setActiveNoteModal({
                  order,
                  noteText: order.personalNote || "",
                })
              }
            />
          </div>
        )}
      </main>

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
    </div>
  );
}
