"use client";

/**
 * Documents & RO Vault: the logistics team's copy of the main app's vault page (same layout:
 * Platform > Year > Month > RO folder, Google Drive / Grid views, global search, in-app preview).
 * The same vault as the main app (every document kind, shared database), on the user's platforms.
 * View and download only; every RO folder / document shows the order's LR number. See lib/docs-vault.ts.
 */
import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Search,
  FileText,
  FileSpreadsheet,
  Download,
  Calendar,
  RefreshCw,
  Loader2,
  AlertCircle,
  Eye,
  Folder,
  FolderOpen,
  FileArchive,
  ChevronRight,
  HardDrive,
  Minimize2,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  LayoutGrid,
  List,
  Truck,
  Copy,
  Check,
} from "lucide-react";
import { formatDateDisplay } from "@/lib/date-utils";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { useToast } from "@/components/ui/Toast";
import { AppShell } from "@/components/shell/AppShell";
import { useShellData } from "@/components/shell/use-shell-data";
import type {
  VaultDocumentRecord,
  VaultFileItem,
  VaultMonthFolder,
  VaultPlatformFolder,
  VaultResponse,
  VaultRoFolder,
  VaultTree,
  VaultYearFolder,
} from "@/lib/docs-vault";

type CurrentVaultView =
  | { type: "root"; platforms: VaultPlatformFolder[] }
  | { type: "platform"; platform: VaultPlatformFolder; years: VaultYearFolder[] }
  | { type: "year"; platform: VaultPlatformFolder; year: VaultYearFolder; months: VaultMonthFolder[] }
  | { type: "month"; platform: VaultPlatformFolder; year: VaultYearFolder; month: VaultMonthFolder; roFolders: VaultRoFolder[] }
  | { type: "ro"; platform: VaultPlatformFolder; year: VaultYearFolder; month: VaultMonthFolder; roFolder: VaultRoFolder; files: VaultFileItem[] }
  | null;

const isImageName = (n: string) => /\.(png|jpe?g|webp|svg|gif)(\.gz)?$/i.test(n);
const isPdfName = (n: string) => /\.pdf(\.gz)?$/i.test(n);
const isSheetName = (n: string) => /\.(xlsx?|csv)(\.gz)?$/i.test(n);

export default function DocumentsVaultPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { user: shellUser, counts: shellCounts } = useShellData();
  const [accessDenied, setAccessDenied] = useState(false);
  const [vault, setVault] = useState<VaultResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // View mode: "folders" (Google Drive folder explorer, the default) vs "list" (flat grid of records)
  const [viewMode, setViewMode] = useState<"folders" | "list">("folders");
  // File display style in folders: "grid" (Google Drive preview cards) vs "list" (compact table)
  const [fileDisplayMode, setFileDisplayMode] = useState<"grid" | "list">("grid");

  // In-App Document Preview Modal state
  const [previewFile, setPreviewFile] = useState<{ name: string; fileUrl: string; downloadUrl: string } | null>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Breadcrumbs: [platform, year, month, orderId]
  const [navPath, setNavPath] = useState<string[]>([]);

  // Search & filter
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<string>("ALL");
  const [copied, setCopied] = useState<string | null>(null);

  const vaultTree: VaultTree | null = vault?.tree || null;
  const documents: VaultDocumentRecord[] = vault?.documents || [];

  // Keyboard shortcut: Escape closes in-app document preview
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && previewFile) {
        setPreviewFile(null);
        setZoom(100);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewFile]);

  const loadVault = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/vault");
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (res.status === 403) {
        setAccessDenied(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to load the vault");
      setVault(data as VaultResponse);
    } catch (err: any) {
      setErrorMessage(err.message || "Error loading the vault");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadVault();
  }, [loadVault]);

  const availablePlatformFilters = useMemo(
    () => [{ id: "ALL", label: "All Channels" }, ...(vaultTree?.platforms || []).map((p) => ({ id: p.platform, label: p.displayName }))],
    [vaultTree]
  );

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      showToast(`${label} copied to clipboard`, "success");
      setTimeout(() => setCopied(null), 1800);
    } catch {
      showToast("Could not copy", "error");
    }
  };

  // RO folders whose RO number (or LR number) matches the search: shown whole, every document in the folder
  const matchingRoFolders = useMemo(() => {
    if (!search.trim() || !vaultTree?.platforms) return null;
    const q = search.trim().toLowerCase();
    const results: Array<{ platformId: string; platform: string; year: string; month: string; ro: VaultRoFolder }> = [];
    for (const plat of vaultTree.platforms) {
      if (channelFilter !== "ALL" && plat.platform !== channelFilter) continue;
      for (const yr of plat.years) {
        for (const mo of yr.months) {
          for (const ro of mo.roFolders) {
            if (ro.roNumber.toLowerCase().includes(q) || (ro.lrNumber || "").toLowerCase().includes(q)) {
              results.push({ platformId: plat.platform, platform: plat.displayName || plat.platform, year: yr.year, month: mo.month, ro });
            }
          }
        }
      }
    }
    return results;
  }, [search, vaultTree, channelFilter]);

  // Global Live Search across the vault tree (file name, document kind, RO, LR number, platform, year, month)
  const matchingVaultFiles = useMemo(() => {
    if (!search.trim() || !vaultTree?.platforms) return null;
    const q = search.trim().toLowerCase();
    const results: Array<{ platform: string; year: string; month: string; ro: VaultRoFolder; file: VaultFileItem }> = [];
    for (const plat of vaultTree.platforms) {
      if (channelFilter !== "ALL" && plat.platform !== channelFilter) continue;
      for (const yr of plat.years) {
        for (const mo of yr.months) {
          for (const ro of mo.roFolders) {
            for (const f of ro.files) {
              // Files of a matching RO folder are listed under that folder instead
              if (ro.roNumber.toLowerCase().includes(q) || (ro.lrNumber || "").toLowerCase().includes(q)) continue;
              if (
                f.name.toLowerCase().includes(q) ||
                f.slotLabel.toLowerCase().includes(q) ||
                (ro.warehouseName || "").toLowerCase().includes(q) ||
                plat.platform.toLowerCase().includes(q) ||
                plat.displayName.toLowerCase().includes(q) ||
                mo.month.toLowerCase().includes(q) ||
                yr.year.includes(q)
              ) {
                results.push({ platform: plat.displayName || plat.platform, year: yr.year, month: mo.month, ro, file: f });
              }
            }
          }
        }
      }
    }
    return results;
  }, [search, vaultTree, channelFilter]);

  // Flat records (Grid View), filtered by channel and search
  const filteredDocuments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (channelFilter !== "ALL" && d.channel.toUpperCase() !== channelFilter) return false;
      if (!q) return true;
      return (
        d.fileName.toLowerCase().includes(q) ||
        d.roPoNumber.toLowerCase().includes(q) ||
        (d.lrNumber || "").toLowerCase().includes(q) ||
        d.slotLabel.toLowerCase().includes(q) ||
        (d.uploadedByName || "").toLowerCase().includes(q)
      );
    });
  }, [documents, channelFilter, search]);

  const formatBytes = (bytes?: number | null) => {
    if (!bytes) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  // Resolve current active folder in the hierarchy based on navPath
  const currentView: CurrentVaultView = useMemo(() => {
    if (!vaultTree) return null;
    const [pName, yName, mName, roId] = navPath;
    if (!pName) return { type: "root", platforms: vaultTree.platforms };
    const platform = vaultTree.platforms.find((p) => p.platform.toUpperCase() === pName.toUpperCase());
    if (!platform) return null;
    if (!yName) return { type: "platform", platform, years: platform.years };
    const year = platform.years.find((y) => y.year === yName);
    if (!year) return null;
    if (!mName) return { type: "year", platform, year, months: year.months };
    const month = year.months.find((m) => m.month === mName);
    if (!month) return null;
    if (!roId) return { type: "month", platform, year, month, roFolders: month.roFolders };
    const roFolder = month.roFolders.find((r) => r.orderId === roId);
    if (!roFolder) return null;
    return { type: "ro", platform, year, month, roFolder, files: roFolder.files };
  }, [vaultTree, navPath]);

  const openPreview = (name: string, fileUrl: string, downloadUrl: string) => setPreviewFile({ name, fileUrl, downloadUrl });

  /** LR number chip with copy (or a muted "LR pending"). */
  const LrChip = ({ lr, size = "sm" }: { lr: string | null; size?: "sm" | "md" }) =>
    lr ? (
      <span
        className={`inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 font-mono font-bold text-violet-800 ${
          size === "md" ? "px-2 py-0.5 text-xs" : "px-1.5 py-0.5 text-[10px]"
        }`}
        title="LR / Master AWB Number"
      >
        <Truck className={size === "md" ? "w-3.5 h-3.5" : "w-3 h-3"} />
        <span>LR {lr}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleCopy(lr, "LR Number");
          }}
          className="ml-0.5 text-violet-500 hover:text-violet-900 cursor-pointer"
          title="Copy LR Number"
        >
          {copied === lr ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
        </button>
      </span>
    ) : (
      <span className={`inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 text-slate-400 ${size === "md" ? "px-2 py-0.5 text-xs" : "px-1.5 py-0.5 text-[10px]"}`}>
        <Truck className="w-3 h-3" />
        <span>LR pending</span>
      </span>
    );

  if (!shellUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-page">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <AppShell user={shellUser} counts={shellCounts} crumbs={["Documents & RO vault"]}>
      {/* ─── Top Executive Header ─── */}
      <header className="ui-card mb-4">
        <div className="px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-lg bg-brand-50 flex items-center justify-center text-brand-500">
                    <Folder className="w-4 h-4" />
                  </div>
                  <h1 className="text-[20px] font-semibold leading-[26px] text-[#121212]">Documents &amp; RO Vault</h1>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 uppercase tracking-wider">
                    Logistics · Read only
                  </span>
                </div>
                <p className="text-xs text-slate-500 hidden sm:block">
                  Platform &gt; Year &gt; Month &gt; RO Order &gt; Invoice, label, appointment slip, e-way bill, docket &amp; POD.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* View Switcher: Google Drive View (Default) vs Grid View */}
              <div className="flex items-center bg-slate-100 p-1 rounded-lg text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewMode("folders")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                    viewMode === "folders" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="Google Drive View (Default)"
                >
                  <Folder className="w-3.5 h-3.5" />
                  <span>Google Drive View</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                    viewMode === "list" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="Grid View"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grid View</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="space-y-5 pb-10">
        {accessDenied ? (
          <div className="max-w-md mx-auto my-12 p-8 bg-white border border-slate-200 rounded-2xl shadow-lg text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 mx-auto flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Vault Access Restricted</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              The vault needs the &quot;Logistics app desks&quot; permission on at least one platform.
            </p>
            <Link
              href="/"
              className="inline-block px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
            >
              Return to Logistics WorkHub
            </Link>
          </div>
        ) : (
          <>
            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between text-xs text-rose-800 font-semibold shadow-xs">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
                <button onClick={() => setErrorMessage(null)} className="text-rose-700 hover:text-rose-900 text-xs font-bold">
                  Dismiss
                </button>
              </div>
            )}

            {/* ─── Storage Metrics Bar ─── */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-indigo-50 text-indigo-700 rounded-xl">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">Documents:</span>
                    <span className="font-mono text-sm font-black text-indigo-600">{formatBytes(vaultTree?.totalSize)}</span>
                    <span className="text-xs text-slate-400">({vaultTree?.totalFiles || 0} files total)</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every document from both apps (RO / PO, invoices, labels, slips, GRN, POD…) on your platforms. View and download here; upload in the order.
                    {vault?.truncated ? " Showing the most recent documents." : ""}
                  </p>
                </div>
              </div>
            </div>

            {/* ─── GLOBAL LIVE VAULT SEARCH BAR ─── */}
            <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Vault Global Live Search: search across filenames, RO numbers, LR numbers, platforms, years, months..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-10 pr-16 py-2 text-xs rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600 font-bold px-1.5 py-0.5 rounded"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value)}
                  className="text-xs font-semibold px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 focus:outline-hidden"
                >
                  {availablePlatformFilters.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>

                <button
                  onClick={loadVault}
                  className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition shrink-0"
                  title="Refresh Vault Documents"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? "animate-spin" : ""}`} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            </div>

            {/* RO folders matching the search: the whole folder with every document in it */}
            {matchingRoFolders !== null && matchingRoFolders.length > 0 && viewMode === "folders" && (
              <div className="space-y-3">
                {matchingRoFolders.map((res) => (
                  <div key={res.ro.orderId} className="bg-white rounded-2xl border border-indigo-200 shadow-xs overflow-hidden">
                    <div className="p-3.5 sm:p-4 bg-indigo-50/60 border-b border-indigo-100 flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                          <FolderOpen className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-black text-slate-900 truncate">RO #{res.ro.roNumber}</span>
                            <LrChip lr={res.ro.lrNumber} />
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            📁 {res.platform} / {res.year} / {res.month}
                            {res.ro.warehouseName ? ` · ${res.ro.warehouseName}` : ""} · {res.ro.files.length} file{res.ro.files.length === 1 ? "" : "s"}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setNavPath([res.platformId, res.year, res.month, res.ro.orderId]);
                          setSearch("");
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>Open folder</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {res.ro.files.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400 italic">This folder has no documents yet.</div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {res.ro.files.map((f) => (
                          <div key={f.docId} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/80">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span className="text-xs font-bold text-slate-800 truncate" title={f.name}>{f.name}</span>
                              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 shrink-0 hidden sm:inline">{f.slotLabel}</span>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <button
                                type="button"
                                onClick={() => openPreview(f.name, f.fileUrl, f.downloadUrl)}
                                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                                title="Instant In-App Document Preview"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Preview</span>
                              </button>
                              <a href={f.downloadUrl} download={f.name} className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1">
                                <Download className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Download</span>
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Global Live Search Results Panel (hidden when only whole RO folders matched) */}
            {matchingVaultFiles !== null && viewMode === "folders" && !(matchingVaultFiles.length === 0 && (matchingRoFolders?.length || 0) > 0) && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Search className="w-4 h-4 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Global Live Search Results ({matchingVaultFiles.length} file{matchingVaultFiles.length === 1 ? "" : "s"} found)
                    </h3>
                  </div>
                  <span className="text-xs text-slate-400 font-mono">Query: &quot;{search}&quot;</span>
                </div>

                {matchingVaultFiles.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400 italic">
                    No vault files found matching &quot;{search}&quot; across any platform, year, month, or RO folder.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {matchingVaultFiles.map((res) => (
                      <div
                        key={res.file.docId}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 transition space-y-2 group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span className="text-xs font-bold text-slate-800 truncate" title={res.file.name}>
                              {res.file.name}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono shrink-0">{(res.file.sizeBytes / 1024).toFixed(1)} KB</span>
                        </div>

                        <div className="text-[11px] text-slate-500 font-mono truncate flex items-center gap-1">
                          <span>📁 {res.platform}</span>
                          <span>/</span>
                          <span>{res.year}</span>
                          <span>/</span>
                          <span>{res.month}</span>
                          <span>/</span>
                          <span className="font-bold text-slate-800">RO #{res.ro.roNumber}</span>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{res.file.slotLabel}</span>
                          <LrChip lr={res.ro.lrNumber} />
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                          <span className="text-[10px] text-slate-400">{formatDateDisplay(res.file.mtime)}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openPreview(res.file.name, res.file.fileUrl, res.file.downloadUrl)}
                              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                              title="Instant In-App Document Preview"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Preview</span>
                            </button>
                            <a
                              href={res.file.downloadUrl}
                              download={res.file.name}
                              className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download</span>
                            </a>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ─── FOLDER EXPLORER VIEW ─── */}
            {viewMode === "folders" && matchingVaultFiles === null && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                {/* Breadcrumb Navigation Bar */}
                <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setNavPath([])}
                      className={`hover:text-indigo-600 flex items-center gap-1 px-2 py-1 rounded transition ${
                        navPath.length === 0 ? "bg-white shadow-2xs text-indigo-700 font-black" : ""
                      }`}
                    >
                      <Folder className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Vault Root</span>
                    </button>

                    {navPath.map((seg, idx) => {
                      const isLast = idx === navPath.length - 1;
                      const label =
                        idx === 0
                          ? currentView && currentView.type !== "root"
                            ? currentView.platform.displayName
                            : seg.replace(/_/g, " ")
                          : idx === 3
                          ? `RO #${currentView?.type === "ro" ? currentView.roFolder.roNumber : seg}`
                          : seg;
                      return (
                        <React.Fragment key={idx}>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <button
                            type="button"
                            onClick={() => setNavPath(navPath.slice(0, idx + 1))}
                            className={`hover:text-indigo-600 flex items-center gap-1 px-2 py-1 rounded transition ${
                              isLast ? "bg-white shadow-2xs text-indigo-700 font-black" : ""
                            }`}
                          >
                            <span className={idx === 3 ? "font-mono" : ""}>{label}</span>
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {navPath.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setNavPath((prev) => prev.slice(0, -1))}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg bg-white shadow-2xs flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      <span>Up Level</span>
                    </button>
                  )}
                </div>

                {loading && !vaultTree ? (
                  <div className="p-12 text-center text-slate-400 flex flex-col items-center">
                    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mb-3" />
                    <span className="text-sm font-semibold">Loading the vault folders...</span>
                  </div>
                ) : !currentView ? (
                  <div className="p-12 text-center text-slate-400">
                    <FolderOpen className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                    <p className="text-sm font-semibold">Folder not found or has been removed.</p>
                    <button
                      type="button"
                      onClick={() => setNavPath([])}
                      className="mt-3 px-3 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-lg"
                    >
                      Return to Vault Root
                    </button>
                  </div>
                ) : currentView.type === "root" ? (
                  /* LEVEL 1: Marketplaces */
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Marketplaces ({currentView.platforms.length} Platforms)
                      </h3>
                      <span className="text-xs text-slate-400">Select platform to browse orders</span>
                    </div>

                    {currentView.platforms.length === 0 ? (
                      <div className="p-12 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        <FolderOpen className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                        <p className="text-sm font-semibold text-slate-700">No documents yet.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        {currentView.platforms
                          .filter((p) => channelFilter === "ALL" || p.platform === channelFilter)
                          .map((p) => (
                            <div
                              key={p.platform}
                              onClick={() => setNavPath([p.platform])}
                              className="p-4 rounded-xl border border-slate-200 hover:border-indigo-400 hover:shadow-md bg-white transition cursor-pointer flex flex-col justify-between group"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="w-10 h-10 rounded-xl bg-indigo-50 group-hover:bg-indigo-600 text-indigo-600 group-hover:text-white flex items-center justify-center transition shadow-2xs">
                                  <Folder className="w-5 h-5" />
                                </div>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-slate-50 text-slate-700 border-slate-200">
                                  {p.years.length} Year(s)
                                </span>
                              </div>

                              <div className="mt-3">
                                <h4 className="text-sm font-bold text-slate-900 group-hover:text-indigo-600 transition truncate">{p.displayName}</h4>
                                <div className="flex items-center justify-between text-xs text-slate-500 mt-1">
                                  <span>{p.totalFiles} File(s)</span>
                                  <span className="font-mono font-bold text-slate-700">{formatBytes(p.totalSize)}</span>
                                </div>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                ) : currentView.type === "platform" ? (
                  /* LEVEL 2: Years */
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Years in {currentView.platform.displayName}</h3>
                      <span className="text-xs text-slate-400">Select year</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                      {currentView.years.map((y) => (
                        <div
                          key={y.year}
                          onClick={() => setNavPath([...navPath, y.year])}
                          className="p-4 rounded-xl border border-slate-200 hover:border-indigo-400 hover:shadow-md bg-white transition cursor-pointer flex items-center gap-3.5 group"
                        >
                          <div className="w-10 h-10 rounded-xl bg-amber-50 group-hover:bg-amber-500 text-amber-600 group-hover:text-white flex items-center justify-center transition shadow-2xs">
                            <Calendar className="w-5 h-5" />
                          </div>
                          <div>
                            <h4 className="text-base font-black text-slate-900 group-hover:text-indigo-600 transition">{y.year}</h4>
                            <p className="text-xs text-slate-500">
                              {y.months.length} Month(s) • {formatBytes(y.totalSize)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : currentView.type === "year" ? (
                  /* LEVEL 3: Months */
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Months in {currentView.year.year} ({currentView.platform.displayName})
                      </h3>
                      <span className="text-xs text-slate-400">Select month</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                      {currentView.months.map((m) => (
                        <div
                          key={m.month}
                          onClick={() => setNavPath([...navPath, m.month])}
                          className="p-4 rounded-xl border border-slate-200 hover:border-indigo-400 hover:shadow-md bg-white transition cursor-pointer flex items-center justify-between group"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-blue-50 group-hover:bg-blue-600 text-blue-600 group-hover:text-white flex items-center justify-center transition shadow-2xs">
                              <Folder className="w-5 h-5" />
                            </div>
                            <div>
                              <h4 className="text-sm font-bold text-slate-900 group-hover:text-indigo-600 transition">Month {m.month}</h4>
                              <p className="text-xs text-slate-500">{m.roFolders.length} RO Orders</p>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold text-slate-600">{formatBytes(m.totalSize)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : currentView.type === "month" ? (
                  /* LEVEL 4: RO Number Folders */
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Consignment RO Folders ({currentView.roFolders.length} Orders)
                        </h3>
                        <p className="text-xs text-slate-400">Each folder shows the order&apos;s LR number.</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {currentView.roFolders.map((ro) => (
                        <div
                          key={ro.orderId}
                          onClick={() => setNavPath([...navPath, ro.orderId])}
                          className={`p-4 rounded-xl border transition cursor-pointer flex flex-col justify-between group shadow-2xs hover:shadow-md ${
                            ro.isCancelled
                              ? "bg-yellow-50 border-yellow-400 hover:border-yellow-500"
                              : ro.isArchived
                              ? "bg-slate-50 border-slate-300"
                              : "bg-white border-slate-200 hover:border-indigo-400"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center transition shadow-2xs ${
                                  ro.isCancelled
                                    ? "bg-yellow-200 text-yellow-900"
                                    : ro.isArchived
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-indigo-50 group-hover:bg-indigo-600 text-indigo-600 group-hover:text-white"
                                }`}
                              >
                                {ro.isArchived ? <FileArchive className="w-4.5 h-4.5" /> : <Folder className="w-4.5 h-4.5" />}
                              </div>
                              <div>
                                <span className="font-mono font-black text-sm text-slate-900 group-hover:text-indigo-600 transition block truncate max-w-[180px]">
                                  {ro.roNumber}
                                </span>
                                <span className="text-[11px] text-slate-500 block truncate max-w-[180px]">
                                  {ro.warehouseName || "Warehouse Unset"}
                                </span>
                              </div>
                            </div>

                            {ro.isCancelled ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-yellow-300 text-yellow-950 border border-yellow-500 whitespace-nowrap">
                                CANCELLED
                              </span>
                            ) : (
                              ro.isArchived && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                  Archived
                                </span>
                              )
                            )}
                          </div>

                          <div className="mt-2.5">
                            <LrChip lr={ro.lrNumber} />
                          </div>

                          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                            <span>{ro.files.length} Document(s)</span>
                            <span className="font-mono font-bold text-slate-700">{formatBytes(ro.totalSize)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : currentView.type === "ro" ? (
                  /* LEVEL 5: Inside an RO Folder (Files: preview + download) */
                  <div className="p-5 sm:p-6 space-y-5">
                    {/* RO Folder Header */}
                    <div
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border ${
                        currentView.roFolder.isCancelled ? "bg-yellow-50 border-yellow-400" : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl text-white flex items-center justify-center shadow-xs ${
                            currentView.roFolder.isCancelled ? "bg-yellow-500" : "bg-indigo-600"
                          }`}
                        >
                          <FolderOpen className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-black font-mono text-slate-900">RO #{currentView.roFolder.roNumber}</h3>
                            {currentView.roFolder.isCancelled && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-yellow-300 text-yellow-950 border border-yellow-500">
                                CANCELLED
                              </span>
                            )}
                            {currentView.roFolder.isArchived && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                Archived
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {currentView.platform.displayName} • {currentView.roFolder.warehouseName || "Hub"} • {currentView.files.length} File(s) (
                            {formatBytes(currentView.roFolder.totalSize)})
                          </p>
                        </div>
                      </div>

                      <LrChip lr={currentView.roFolder.lrNumber} size="md" />
                    </div>

                    {currentView.files.length === 0 ? (
                      <div className="p-12 text-center text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
                        <FolderOpen className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                        <p className="text-sm font-semibold text-slate-700">This RO folder is currently empty.</p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {/* View Toolbar: File count & Google Drive Grid vs List Switcher */}
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-700">Files in this RO Folder:</span>
                            <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {currentView.files.length} Document(s)
                            </span>
                          </div>

                          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => setFileDisplayMode("grid")}
                              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition ${
                                fileDisplayMode === "grid" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                              }`}
                              title="Google Drive Visual Cards Preview"
                            >
                              <LayoutGrid className="w-3.5 h-3.5" />
                              <span>Google Drive Grid</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setFileDisplayMode("list")}
                              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition ${
                                fileDisplayMode === "list" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                              }`}
                              title="Detailed List Table"
                            >
                              <List className="w-3.5 h-3.5" />
                              <span>List</span>
                            </button>
                          </div>
                        </div>

                        {fileDisplayMode === "grid" ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                            {currentView.files.map((file) => (
                              <FileCard
                                key={file.docId}
                                name={file.name}
                                kind={file.slotLabel}
                                fileUrl={file.fileUrl}
                                downloadUrl={file.downloadUrl}
                                size={formatBytes(file.sizeBytes)}
                                date={formatDateDisplay(file.mtime)}
                                onPreview={() => openPreview(file.name, file.fileUrl, file.downloadUrl)}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                            {currentView.files.map((file) => (
                              <div
                                key={file.docId}
                                className="p-3.5 sm:p-4 hover:bg-slate-50 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="p-2.5 rounded-lg shrink-0 bg-indigo-50 text-indigo-700">
                                    <FileText className="w-4 h-4" />
                                  </div>
                                  <div className="min-w-0">
                                    <span className="text-xs sm:text-sm font-bold text-slate-900 block truncate" title={file.name}>
                                      {file.name}
                                    </span>
                                    <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                                      <span className="font-semibold text-slate-500">{file.slotLabel}</span>
                                      <span>•</span>
                                      <span className="font-mono">{formatBytes(file.sizeBytes)}</span>
                                      <span>•</span>
                                      <span>{formatDateDisplay(file.mtime)}</span>
                                      {file.uploadedByName && (
                                        <>
                                          <span>•</span>
                                          <span>by {file.uploadedByName}</span>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                                  <button
                                    type="button"
                                    onClick={() => openPreview(file.name, file.fileUrl, file.downloadUrl)}
                                    className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                                    title="Instant In-App Document Preview"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                  <a
                                    href={file.downloadUrl}
                                    download={file.name.replace(/\.gz$/, "")}
                                    className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                                    title="Download File"
                                  >
                                    <Download className="w-4 h-4" />
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            {/* ─── FLAT RECORDS VIEW ─── */}
            {viewMode === "list" && (
              <div className="space-y-6">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-500 mr-1">Channel:</span>
                    {availablePlatformFilters.map(({ id, label }) => (
                      <button
                        key={id}
                        onClick={() => setChannelFilter(id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${
                          channelFilter === id ? "bg-indigo-600 text-white shadow-2xs" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
                  <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Vault Repository Records</h2>
                      <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {filteredDocuments.length} files
                      </span>
                    </div>

                    <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs font-bold self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setFileDisplayMode("grid")}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition ${
                          fileDisplayMode === "grid" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                        }`}
                        title="Google Drive Visual Cards Preview"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                        <span>Google Drive Grid</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFileDisplayMode("list")}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition ${
                          fileDisplayMode === "list" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                        }`}
                        title="Detailed List Table"
                      >
                        <List className="w-3.5 h-3.5" />
                        <span>List</span>
                      </button>
                    </div>
                  </div>

                  {loading && !vault ? (
                    <div className="p-12 text-center text-slate-400">Loading documents...</div>
                  ) : filteredDocuments.length === 0 ? (
                    <div className="p-12 text-center text-slate-400">No documents found.</div>
                  ) : fileDisplayMode === "grid" ? (
                    <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                      {filteredDocuments.map((doc) => (
                        <FileCard
                          key={doc.id}
                          name={doc.fileName}
                          kind={doc.slotLabel}
                          fileUrl={doc.fileUrl}
                          downloadUrl={doc.downloadUrl}
                          size={formatBytes(doc.fileSize)}
                          date={formatDateDisplay(doc.createdAt)}
                          onPreview={() => openPreview(doc.fileName, doc.fileUrl, doc.downloadUrl)}
                          header={
                            <>
                              <div className="flex items-center justify-between gap-1 mb-1.5">
                                <ChannelBadge channel={doc.channel} size="sm" />
                                <span className="text-[11px] font-mono font-bold text-slate-700 truncate">{doc.roPoNumber}</span>
                              </div>
                              <div className="mb-1.5">
                                <LrChip lr={doc.lrNumber} />
                              </div>
                            </>
                          }
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-4">Document / File Name</th>
                            <th className="py-3 px-4">Channel / Platform</th>
                            <th className="py-3 px-4">RO / PO Number</th>
                            <th className="py-3 px-4">LR Number</th>
                            <th className="py-3 px-4">Size</th>
                            <th className="py-3 px-4">Created Date</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredDocuments.map((doc) => (
                            <tr key={doc.id} className="hover:bg-slate-50 transition">
                              <td className="py-3 px-4 max-w-xs">
                                <span className="font-bold text-slate-900 block truncate">{doc.fileName}</span>
                                <span className="text-[10px] font-semibold text-slate-400">{doc.slotLabel}</span>
                              </td>
                              <td className="py-3 px-4">
                                <ChannelBadge channel={doc.channel} size="sm" />
                              </td>
                              <td className="py-3 px-4 font-mono font-bold text-slate-800">{doc.roPoNumber}</td>
                              <td className="py-3 px-4">
                                <LrChip lr={doc.lrNumber} />
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-600">{formatBytes(doc.fileSize)}</td>
                              <td className="py-3 px-4 text-slate-500 font-mono">{formatDateDisplay(doc.createdAt)}</td>
                              <td className="py-3 px-4 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openPreview(doc.fileName, doc.fileUrl, doc.downloadUrl)}
                                    className="p-1 text-slate-500 hover:text-indigo-600 transition cursor-pointer"
                                    title="Instant In-App Document Preview"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                  <a href={doc.downloadUrl} download={doc.fileName} className="p-1 text-slate-500 hover:text-indigo-600" title="Download File">
                                    <Download className="w-4 h-4" />
                                  </a>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* ─── IN-APP DOCUMENT PREVIEW MODAL ─── */}
        {previewFile && (
          <div className={`fixed inset-0 z-50 flex flex-col bg-slate-950/80 backdrop-blur-md transition-all ${isFullscreen ? "p-0" : "p-2 sm:p-6"}`}>
            <div className="relative w-full h-full bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200 gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate" title={previewFile.name}>
                      {previewFile.name}
                    </h3>
                    <span className="text-[10px] text-slate-500 font-mono">In-App Vault Document Preview</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(50, z - 25))}
                      className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono font-bold px-1.5 text-slate-700 min-w-[42px] text-center">{zoom}%</span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(200, z + 25))}
                      className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(100)}
                      className="p-1.5 text-slate-400 hover:text-slate-700 rounded transition border-l border-slate-200 ml-0.5 cursor-pointer"
                      title="Reset Zoom"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>

                  <a
                    href={previewFile.downloadUrl}
                    download={previewFile.name.replace(/\.gz$/, "")}
                    className="px-2.5 py-1.5 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-bold transition flex items-center gap-1.5"
                    title="Download Document"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Download</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setIsFullscreen(!isFullscreen)}
                    className="p-1.5 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg transition cursor-pointer"
                    title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPreviewFile(null);
                      setZoom(100);
                    }}
                    className="p-1.5 bg-slate-200 hover:bg-rose-500 hover:text-white text-slate-700 rounded-lg transition cursor-pointer"
                    title="Close Preview (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto bg-slate-200/70 flex items-center justify-center p-2 sm:p-4">
                {isImageName(previewFile.name) ? (
                  <div
                    className="max-w-full max-h-full flex items-center justify-center overflow-auto p-4"
                    style={{ transform: `scale(${zoom / 100})`, transformOrigin: "center center", transition: "transform 0.15s ease-out" }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewFile.fileUrl}
                      alt={previewFile.name}
                      className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-xl border border-slate-300 bg-white"
                    />
                  </div>
                ) : (
                  <iframe
                    src={previewFile.fileUrl}
                    title={previewFile.name}
                    className="w-full h-full border-0 bg-white rounded-lg shadow-md"
                    style={{
                      transform: zoom !== 100 ? `scale(${zoom / 100})` : undefined,
                      transformOrigin: "top center",
                      transition: "transform 0.15s ease-out",
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}

/** Google Drive style card: short visual preview + name, kind, size, date, preview / download. */
function FileCard({
  name,
  kind,
  fileUrl,
  downloadUrl,
  size,
  date,
  onPreview,
  header,
}: {
  name: string;
  kind: string;
  fileUrl: string;
  downloadUrl: string;
  size: string;
  date: string;
  onPreview: () => void;
  header?: React.ReactNode;
}) {
  const isImage = isImageName(name);
  const isPdf = isPdfName(name);
  const isSheet = isSheetName(name);
  return (
    <div className="group bg-white rounded-xl border border-slate-200 hover:border-indigo-400 hover:shadow-md transition-all flex flex-col overflow-hidden">
      <div onClick={onPreview} className="relative h-44 bg-slate-100 flex items-center justify-center overflow-hidden cursor-pointer border-b border-slate-100">
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={fileUrl} alt={name} className="w-full h-full object-cover object-top transition duration-200 group-hover:scale-105" loading="lazy" />
        ) : isPdf ? (
          <div className="w-full h-full relative overflow-hidden bg-white">
            <iframe
              src={`${fileUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
              className="w-full h-full pointer-events-none scale-100 border-0"
              title={name}
              loading="lazy"
            />
            <div className="absolute inset-0 bg-transparent" />
          </div>
        ) : isSheet ? (
          <div className="w-full h-full flex flex-col justify-center items-center bg-emerald-50/70 p-4">
            <FileSpreadsheet className="w-12 h-12 text-emerald-600 mb-1" />
            <span className="text-[11px] font-mono font-bold text-emerald-800">Spreadsheet File</span>
          </div>
        ) : (
          <div className="w-full h-full flex flex-col justify-center items-center bg-slate-50 p-4">
            <FileText className="w-12 h-12 text-indigo-500 mb-1" />
            <span className="text-[11px] font-mono text-slate-500">Document</span>
          </div>
        )}

        <div className="absolute inset-0 bg-slate-950/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
          <span className="px-3 py-1.5 rounded-lg bg-white/95 text-slate-900 text-xs font-bold shadow-lg flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-indigo-600" />
            <span>Preview Document</span>
          </span>
        </div>

        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[9px] font-bold bg-white/95 text-slate-700 border border-slate-200 shadow-2xs">
          {kind}
        </span>
      </div>

      <div className="p-3.5 flex-1 flex flex-col justify-between space-y-2">
        <div>
          {header}
          <div className="flex items-center gap-1.5 mb-1">
            {isPdf ? (
              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
            ) : isImage ? (
              <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
            ) : (
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            )}
            <h4 className="text-xs font-bold text-slate-900 truncate flex-1" title={name}>
              {name}
            </h4>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span className="font-mono font-semibold">{size}</span>
            <span>{date}</span>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onPreview}
            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer flex items-center gap-1 text-xs font-semibold"
            title="Open In-App Preview"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
          <a
            href={downloadUrl}
            download={name.replace(/\.gz$/, "")}
            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
            title="Download File"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
