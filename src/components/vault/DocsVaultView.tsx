"use client";

/**
 * Docs Vault desk: the logistics team's limited view of the main app's document vault.
 * Lists only logistics document kinds (invoice, shipping label, appointment slip, e-way bill,
 * docket, POD) on the user's platforms, with the order's LR number, and lets them open or
 * download each file. Read-only: uploads stay in the order drawer.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FileText, FolderLock, Search, X } from "lucide-react";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { useToast } from "@/components/ui/Toast";
import { VAULT_TYPE_FILTERS, type VaultDocumentRow, type VaultListResponse } from "@/lib/docs-vault";

const PAGE_SIZE = 50;

function formatSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

interface DocsVaultViewProps {
  /** Platform picked in the header ("ALL" for every platform the user may see). */
  channel: string;
  /** Changes when the header's Refresh button is pressed. */
  refreshKey?: number;
}

export function DocsVaultView({ channel, refreshKey = 0 }: DocsVaultViewProps) {
  const { showToast } = useToast();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [type, setType] = useState("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<VaultListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search]);

  // Any filter change starts again at page 1
  useEffect(() => setPage(1), [debounced, type, channel]);

  const load = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ channel, type, search: debounced, page: String(page), pageSize: String(PAGE_SIZE) });
    fetch(`/api/vault?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Failed to load the Docs Vault");
        setData(body as VaultListResponse);
      })
      .catch((e) => {
        if (e?.name === "AbortError") return;
        setError(e.message || "Failed to load the Docs Vault");
      })
      .finally(() => {
        if (abortRef.current === controller) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, type, debounced, page, refreshKey]);

  useEffect(() => {
    load();
    return () => abortRef.current?.abort();
  }, [load]);

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      showToast(`${label} copied to clipboard`, "success");
      setTimeout(() => setCopied(null), 1800);
    } catch {
      showToast("Could not copy", "error");
    }
  };

  const docs: VaultDocumentRow[] = data?.documents || [];
  const totalPages = data?.totalPages || 1;

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="ui-card flex flex-wrap items-center gap-2 p-3">
        <div className="flex items-center gap-2 pr-2 text-sm font-semibold text-slate-900">
          <FolderLock className="h-4 w-4 text-violet-600" />
          <span>Docs Vault</span>
        </div>
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search RO/PO, LR number, invoice, warehouse, file name…"
            className="ui-input w-full py-1.5 pl-8 pr-8 text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              title="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <select value={type} onChange={(e) => setType(e.target.value)} className="ui-select py-1.5 text-xs" title="Document type">
          <option value="ALL">All document types</option>
          {VAULT_TYPE_FILTERS.map((t) => (
            <option key={t.slot} value={t.slot}>
              {t.label}
            </option>
          ))}
        </select>
        <span className="ui-muted ml-auto tabular-nums">{data ? `${data.total} documents` : ""}</span>
      </div>

      <div className="ui-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ui-table text-xs">
            <thead>
              <tr className="select-none">
                <th className="ui-th whitespace-nowrap">Order</th>
                <th className="ui-th whitespace-nowrap" title="LR / Master AWB Number">LR No.</th>
                <th className="ui-th whitespace-nowrap">Document</th>
                <th className="ui-th whitespace-nowrap">Uploaded</th>
                <th className="ui-th whitespace-nowrap text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={5}>
                    <div className="flex items-center justify-center gap-2 py-16 text-xs font-medium text-slate-600">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600" />
                      <span>Loading documents…</span>
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={5}>
                    <div className="ui-empty">
                      <p className="font-medium text-rose-700">{error}</p>
                      <button type="button" onClick={load} className="ui-btn-secondary">
                        Retry
                      </button>
                    </div>
                  </td>
                </tr>
              ) : docs.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="ui-empty">
                      <FileText className="h-8 w-8 stroke-[1.5] text-slate-300" />
                      <p className="font-medium text-slate-700">No documents found</p>
                      <p className="ui-muted">Invoices, shipping labels, appointment slips, e-way bills, dockets and PODs appear here.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                docs.map((d) => (
                  <tr key={d.id} className={`ui-tr text-slate-800 ${loading ? "opacity-60" : ""}`}>
                    <td className="ui-td">
                      <div className="flex min-w-[170px] flex-col gap-1">
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-[13px] font-semibold text-violet-700">{d.roPoNumber}</span>
                          <button
                            type="button"
                            onClick={() => copy(d.roPoNumber, "RO/PO Number")}
                            title="Copy RO/PO Number"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            {copied === d.roPoNumber ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ChannelBadge channel={d.channel} size="sm" />
                          {d.orderStatus && <span className="text-[11px] text-slate-400">{d.orderStatus}</span>}
                        </div>
                        {d.warehouseName && <span className="line-clamp-1 max-w-[220px] text-[11px] text-slate-500">{d.warehouseName}</span>}
                      </div>
                    </td>
                    <td className="ui-td">
                      {d.lrNumber ? (
                        <div className="flex items-center gap-1">
                          <span className="ui-mono text-[12px] font-semibold text-slate-900">{d.lrNumber}</span>
                          <button
                            type="button"
                            onClick={() => copy(d.lrNumber!, "LR Number")}
                            title="Copy LR Number"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            {copied === d.lrNumber ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                    <td className="ui-td">
                      <div className="flex max-w-[320px] flex-col gap-0.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{d.slotLabel}</span>
                        <span className="truncate font-medium text-slate-900" title={d.fileName}>
                          {d.fileName}
                        </span>
                        {d.fileSize ? <span className="text-[11px] text-slate-400">{formatSize(d.fileSize)}</span> : null}
                      </div>
                    </td>
                    <td className="ui-td whitespace-nowrap">
                      <div className="flex flex-col gap-0.5">
                        <span>{formatWhen(d.uploadedAt)}</span>
                        {d.uploadedByName && <span className="text-[11px] text-slate-400">by {d.uploadedByName}</span>}
                      </div>
                    </td>
                    <td className="ui-td text-right">
                      <div className="flex items-center justify-end gap-1">
                        <a href={d.viewUrl} target="_blank" rel="noopener noreferrer" className="ui-btn-ghost ui-btn-sm" title="Open in a new tab">
                          <ExternalLink className="h-3 w-3" />
                          <span>View</span>
                        </a>
                        <a href={d.downloadUrl} download={d.fileName} className="ui-btn-secondary ui-btn-sm" title="Download this file">
                          <Download className="h-3 w-3" />
                          <span>Download</span>
                        </a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {data && data.total > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-slate-300 bg-slate-50/60 px-4 py-2.5">
            <div className="ui-muted tabular-nums">
              Page <span className="font-semibold text-slate-900">{page}</span> of{" "}
              <span className="font-semibold text-slate-900">{totalPages}</span> · {data.total} documents
            </div>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="ui-btn-secondary">
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </button>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="ui-btn-secondary">
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
