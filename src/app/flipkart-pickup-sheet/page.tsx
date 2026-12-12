"use client";

/**
 * Flipkart pickup sheet: upload the photo Ekart sends each day (… LR … fk_mp_<CID> … boxes …).
 * Every row is matched to its Flipkart order by the full CID (= RO / PO number, never altered). When
 * the CID is unclear in the photo or not in the app, the app may guess a near CID, but only when
 * that order's boxes AND units are exactly the sheet's (else the row is blocked). Each row is shown with ALL the changes saving it makes
 * (courier → Ekart, master AWB → LR, child box labels → LR + 0001…), replacing whatever the order
 * held before. Nothing is saved until a person approves: all at once, the ticked rows, or one by one;
 * a row can also be rejected (left unchanged).
 */
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCheck,
  CheckCircle2,
  FileImage,
  Loader2,
  RotateCcw,
  ScanLine,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { useToast } from "@/components/ui/Toast";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { useShellData } from "@/components/shell/use-shell-data";
import {
  isValidLr,
  pickupSheetChanges,
  pickupSheetWarnings,
  type PickupSheetOrderSnapshot,
  type PickupSheetProposal,
} from "@/lib/flipkart-pickup-sheet";

type RowStatus = "pending" | "saving" | "saved" | "failed" | "rejected";

interface Row extends PickupSheetProposal {
  lrInput: string;
  status: RowStatus;
  error?: string;
  needsApproval?: boolean;
  /** The order as it was when read (what the approver saw), for the stale-change check. */
  seen: PickupSheetOrderSnapshot | null;
}

function Digits({ value, uncertain }: { value: string; uncertain: number[] }) {
  return (
    <span className="ui-mono">
      {value.split("").map((d, i) => (
        <span key={i} className={uncertain.includes(i) ? "rounded-sm bg-amber-200 px-px font-bold text-amber-900" : ""}>
          {d}
        </span>
      ))}
    </span>
  );
}

export default function FlipkartPickupSheetPage() {
  const { showToast } = useToast();
  const { user: shellUser, counts: shellCounts, refreshCounts } = useShellData();
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((list: FileList | File[] | null) => {
    const imgs = Array.from(list || []).filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    setFiles((prev) => [...prev, ...imgs].slice(0, 10));
    setPreviews((prev) => [...prev, ...imgs.map((f) => URL.createObjectURL(f))].slice(0, 10));
    setRows(null);
  }, []);

  const clearAll = () => {
    previews.forEach((u) => URL.revokeObjectURL(u));
    setFiles([]);
    setPreviews([]);
    setRows(null);
    setSelected(new Set());
  };

  const read = async () => {
    if (!files.length) return;
    setReading(true);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("file", f));
      const res = await fetch("/api/flipkart-pickup-sheet/read", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not read the photo");
      const next: Row[] = (data.proposals || []).map((p: PickupSheetProposal) => ({
        ...p,
        lrInput: p.lr,
        status: "pending" as const,
        seen: p.order,
      }));
      setRows(next);
      setSelected(new Set());
      if (!next.length) showToast("No LR / CID rows found. Try a clearer (enhanced) photo.", "error");
    } catch (err: any) {
      showToast(err.message || "Could not read the photo", "error");
    } finally {
      setReading(false);
    }
  };

  const changesOf = (r: Row) => (r.order ? pickupSheetChanges(r.order, r.lrInput, r.sheetBoxes) : []);
  const canApprove = (r: Row) =>
    r.status !== "saved" && r.status !== "rejected" && r.status !== "saving" && !r.blocked && !!r.order && isValidLr(r.lrInput) && changesOf(r).length > 0;

  const approvable = useMemo(() => (rows || []).filter(canApprove), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const withWarnings = approvable.filter((r) => pickupSheetWarnings(r, r.lrInput).length > 0).length;
  const summary = useMemo(() => {
    const s = { pending: 0, saved: 0, rejected: 0, failed: 0, blocked: 0, upToDate: 0 };
    for (const r of rows || []) {
      if (r.status === "saved") s.saved++;
      else if (r.status === "rejected") s.rejected++;
      else if (r.status === "failed") s.failed++;
      else if (r.blocked) s.blocked++;
      else if (r.order && changesOf(r).length === 0) s.upToDate++;
      else s.pending++;
    }
    return s;
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchRow = (key: string, patch: Partial<Row>) => setRows((prev) => (prev ? prev.map((r) => (r.key === key ? { ...r, ...patch } : r)) : prev));

  const approve = async (targets: Row[]) => {
    const list = targets.filter(canApprove);
    if (!list.length) return;
    setBusy(true);
    setConfirmAll(false);
    const keys = new Set(list.map((r) => r.key));
    setRows((prev) => (prev ? prev.map((r) => (keys.has(r.key) ? { ...r, status: "saving", error: undefined } : r)) : prev));
    try {
      const res = await fetch("/api/flipkart-pickup-sheet/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: list.map((r) => ({
            orderId: r.order!.id,
            // A guessed row is saved under the order's own CID; the CID read is sent so the server re-checks the guess
            cid: r.match === "guessed" ? r.order!.roPoNumber : r.cid,
            lr: r.lrInput.trim(),
            sheetBoxes: r.sheetBoxes,
            sheetUnits: r.sheetUnits,
            guessedFromCid: r.match === "guessed" ? r.cid : null,
            expectedCourier: r.seen?.courierPartner ?? null,
            expectedTrackingId: r.seen?.trackingId ?? null,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save");
      const byOrder = new Map<string, any>((data.results || []).map((x: any) => [x.orderId, x]));
      setRows((prev) =>
        prev
          ? prev.map((r) => {
              if (!keys.has(r.key)) return r;
              const result = byOrder.get(r.order!.id);
              if (result?.ok) {
                return { ...r, status: "saved", order: { ...r.order!, ...result.order }, needsApproval: result.needsApproval };
              }
              return { ...r, status: "failed", error: result?.error || "Not saved" };
            })
          : prev
      );
      setSelected((prev) => new Set(Array.from(prev).filter((k) => !keys.has(k))));
      refreshCounts();
      const failed = list.length - (data.results || []).filter((x: any) => x.ok).length;
      if (failed) showToast(`${list.length - failed} saved, ${failed} not saved: see the rows in red`, "error");
      else showToast(`Saved ${list.length} order${list.length === 1 ? "" : "s"} as Ekart with the sheet's LR`, "success");
    } catch (err: any) {
      setRows((prev) => (prev ? prev.map((r) => (keys.has(r.key) ? { ...r, status: "failed", error: err.message || "Not saved" } : r)) : prev));
      showToast(err.message || "Could not save", "error");
    } finally {
      setBusy(false);
    }
  };

  const reject = (r: Row) => {
    patchRow(r.key, { status: "rejected" });
    setSelected((prev) => {
      const n = new Set(prev);
      n.delete(r.key);
      return n;
    });
  };

  const rejectAllPending = () => {
    setRows((prev) => (prev ? prev.map((r) => (canApprove(r) ? { ...r, status: "rejected" } : r)) : prev));
    setSelected(new Set());
  };

  const toggle = (key: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  if (!shellUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-page">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
      </div>
    );
  }

  const selectedRows = (rows || []).filter((r) => selected.has(r.key) && canApprove(r));

  return (
    <AppShell user={shellUser} counts={shellCounts}>
      <div className="ui-card overflow-hidden">
        <PageHeader
          icon={ScanLine}
          title="Flipkart pickup sheet"
          description="Upload Ekart's daily pickup sheet photo: each CID's LR becomes the order's master AWB with Ekart box labels, after you approve."
        />
        <main className="space-y-3 bg-[#fbfbfc] p-3">
          {/* Upload */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              addFiles(e.dataTransfer.files);
            }}
            className={`ui-card flex flex-col gap-3 border-2 border-dashed p-4 transition ${dragOver ? "border-brand-400 bg-brand-50" : "border-surface-line"}`}
          >
            <div className="flex flex-wrap items-center gap-3">
              <FileImage className="h-7 w-7 text-ink-400" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#121212]">Drop the pickup sheet photo(s) here</div>
                <div className="text-[12px] text-[#737373]">
                  Up to 10 images. WhatsApp photos are low resolution: run them through a photo enhancer first for fewer misread digits.
                </div>
              </div>
              <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              <button type="button" onClick={() => input.current?.click()} className="ui-btn-secondary px-3 py-1.5 text-xs">
                <Upload className="h-3.5 w-3.5" /> Choose photos
              </button>
              {files.length > 0 && (
                <>
                  <button type="button" onClick={clearAll} disabled={reading || busy} className="ui-btn-secondary px-3 py-1.5 text-xs">
                    <RotateCcw className="h-3.5 w-3.5" /> Start over
                  </button>
                  <button type="button" onClick={read} disabled={reading || busy} className="ui-btn-primary px-3 py-1.5 text-xs">
                    {reading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanLine className="h-3.5 w-3.5" />}
                    {reading ? "Reading… (up to a minute)" : rows ? "Read again" : "Read sheet"}
                  </button>
                </>
              )}
            </div>
            {previews.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {previews.map((u, i) => (
                  <button key={u} type="button" onClick={() => setZoom(u)} className="overflow-hidden rounded border border-surface-line" title={files[i]?.name}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt={files[i]?.name || "pickup sheet"} className="h-20 w-auto object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Review */}
          {rows && rows.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="ui-chip">{rows.length} rows read</span>
                {summary.pending > 0 && <span className="ui-chip border-amber-200 bg-amber-50 text-amber-800">{summary.pending} to review</span>}
                {summary.saved > 0 && <span className="ui-chip border-emerald-200 bg-emerald-50 text-emerald-700">{summary.saved} saved</span>}
                {summary.rejected > 0 && <span className="ui-chip">{summary.rejected} rejected</span>}
                {summary.upToDate > 0 && <span className="ui-chip">{summary.upToDate} already up to date</span>}
                {summary.blocked > 0 && <span className="ui-chip border-rose-200 bg-rose-50 text-rose-700">{summary.blocked} can&apos;t be saved</span>}
                {summary.failed > 0 && <span className="ui-chip border-rose-200 bg-rose-50 text-rose-700">{summary.failed} failed</span>}
                {approvable.length > 0 && (
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <button type="button" disabled={busy} onClick={rejectAllPending} className="ui-btn-danger px-3 py-1.5 text-xs">
                      <X className="h-3.5 w-3.5" /> Reject all
                    </button>
                    {selectedRows.length > 0 && (
                      <button type="button" disabled={busy} onClick={() => approve(selectedRows)} className="ui-btn-secondary px-3 py-1.5 text-xs">
                        <Check className="h-3.5 w-3.5" /> Approve selected ({selectedRows.length})
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => (confirmAll ? approve(approvable) : setConfirmAll(true))}
                      onBlur={() => setConfirmAll(false)}
                      className="ui-btn-success px-3 py-1.5 text-xs"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                      {confirmAll
                        ? `Click again to save ${approvable.length}${withWarnings ? ` (${withWarnings} with warnings)` : ""}`
                        : `Approve all (${approvable.length})`}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {rows.map((r) => {
                  const changes = changesOf(r);
                  const warnings = r.status === "pending" || r.status === "failed" ? pickupSheetWarnings(r, r.lrInput) : [];
                  const editable = (r.status === "pending" || r.status === "failed") && !r.blocked && !!r.order;
                  const lrBad = editable && !isValidLr(r.lrInput);
                  const tone =
                    r.status === "saved" ? "border-emerald-200 bg-emerald-50/40"
                    : r.status === "rejected" ? "opacity-60"
                    : r.status === "failed" || r.blocked ? "border-rose-200 bg-rose-50/40"
                    : warnings.length ? "border-amber-200" : "";
                  return (
                    <section key={r.key} className={`ui-card overflow-hidden ${tone}`}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-emerald-600"
                          disabled={!canApprove(r) || busy}
                          checked={selected.has(r.key) && canApprove(r)}
                          onChange={() => toggle(r.key)}
                          aria-label={`Select CID ${r.cid}`}
                        />
                        <div className="text-[12px]">
                          <div className="text-[10px] uppercase tracking-wide text-[#a3a3a3]">CID</div>
                          <Digits value={r.cid} uncertain={r.uncertainCidDigits} />
                        </div>
                        <div className="text-[12px]">
                          <div className="text-[10px] uppercase tracking-wide text-[#a3a3a3]">Order in app</div>
                          {r.order && r.match === "guessed" ? (
                            <span
                              className="flex items-center gap-1.5"
                              title={`Guessed: the photo reads ${r.cid}; order ${r.order.roPoNumber} is the only near CID with the sheet's boxes and units`}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                              <span className="ui-mono font-semibold text-amber-800">{r.order.roPoNumber}</span>
                              <span className="rounded border border-amber-200 bg-amber-50 px-1 text-[10px] font-semibold text-amber-800">Guessed</span>
                              <ChannelBadge channel={r.order.channel} size="sm" />
                            </span>
                          ) : r.order ? (
                            <span className="flex items-center gap-1.5" title="Matched on the full CID (= RO / PO number)">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              <ChannelBadge channel={r.order.channel} size="sm" />
                              {r.order.status && <span className="text-[11px] text-[#737373]">{r.order.status}</span>}
                            </span>
                          ) : r.uncertainCidDigits.length > 0 ? (
                            <span className="font-semibold text-amber-700">CID unclear</span>
                          ) : (
                            <span className="font-semibold text-rose-700">Not found</span>
                          )}
                        </div>
                        <div className="text-[12px]">
                          <div className="text-[10px] uppercase tracking-wide text-[#a3a3a3]">LR on sheet</div>
                          {editable ? (
                            <input
                              value={r.lrInput}
                              onChange={(e) => patchRow(r.key, { lrInput: e.target.value.replace(/\D/g, "").slice(0, 14) })}
                              className={`ui-input ui-mono h-7 w-36 text-xs ${lrBad ? "border-rose-400" : ""}`}
                              inputMode="numeric"
                              aria-label={`LR for CID ${r.cid}`}
                            />
                          ) : (
                            <Digits value={r.lrInput} uncertain={r.lrInput === r.lr ? r.uncertainLrDigits : []} />
                          )}
                          {editable && r.lrInput === r.lr && r.uncertainLrDigits.length > 0 && (
                            <div className="mt-0.5 text-[10px] text-amber-700">
                              Unclear: <Digits value={r.lr} uncertain={r.uncertainLrDigits} />
                            </div>
                          )}
                        </div>
                        <div className="text-[12px]">
                          <div className="text-[10px] uppercase tracking-wide text-[#a3a3a3]">Boxes</div>
                          <span>
                            sheet {r.sheetBoxes ?? "?"} · order {r.order?.totalBoxes ?? r.order?.boxCount ?? "?"}
                          </span>
                        </div>
                        <div className="text-[12px]">
                          <div className="text-[10px] uppercase tracking-wide text-[#a3a3a3]">Units</div>
                          <span>
                            sheet {r.sheetUnits ?? "?"} · order {r.order?.totalUnits ?? "?"}
                          </span>
                        </div>

                        <div className="ml-auto flex items-center gap-2">
                          {r.status === "saving" && <Loader2 className="h-4 w-4 animate-spin text-ink-500" />}
                          {r.status === "saved" && (
                            <span className="flex items-center gap-1 text-[12px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-4 w-4" /> Saved{r.needsApproval ? " · needs senior approval" : ""}
                            </span>
                          )}
                          {r.status === "rejected" && (
                            <>
                              <span className="text-[12px] text-[#737373]">Rejected: not changed</span>
                              <button type="button" onClick={() => patchRow(r.key, { status: "pending" })} className="ui-btn-secondary ui-btn-sm">
                                Undo
                              </button>
                            </>
                          )}
                          {(r.status === "pending" || r.status === "failed") && !r.blocked && r.order && (
                            <>
                              <button type="button" disabled={busy} onClick={() => reject(r)} className="ui-btn-danger ui-btn-sm">
                                <X className="h-3.5 w-3.5" /> Reject
                              </button>
                              <button type="button" disabled={busy || !canApprove(r)} onClick={() => approve([r])} className="ui-btn-success ui-btn-sm">
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {r.blocked ? (
                        <div className="flex items-center gap-1.5 border-t border-rose-100 px-3 py-1.5 text-[12px] text-rose-700">
                          <XCircle className="h-3.5 w-3.5" /> {r.blocked}
                        </div>
                      ) : r.order && r.status !== "saved" && r.status !== "rejected" ? (
                        <div className="border-t border-slate-100 px-3 py-2">
                          {changes.length === 0 ? (
                            <div className="text-[12px] text-[#737373]">Already up to date: Ekart with this LR and its box labels.</div>
                          ) : (
                            <ul className="space-y-1">
                              {changes.map((c) => (
                                <li key={c.field} className="flex flex-wrap items-center gap-2 text-[12px]">
                                  <span className="w-36 shrink-0 text-[#737373]">{c.label}</span>
                                  <span className="ui-mono rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-300">{c.from}</span>
                                  <ArrowRight className="h-3.5 w-3.5 text-ink-400" />
                                  <span className="ui-mono rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800">{c.to}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {warnings.length > 0 && (
                            <ul className="mt-1.5 space-y-0.5">
                              {warnings.map((w) => (
                                <li key={w} className="flex items-center gap-1.5 text-[11px] text-amber-800">
                                  <AlertTriangle className="h-3 w-3 shrink-0" /> {w}
                                </li>
                              ))}
                            </ul>
                          )}
                          {r.status === "failed" && r.error && (
                            <div className="mt-1.5 flex items-center gap-1.5 text-[12px] font-medium text-rose-700">
                              <XCircle className="h-3.5 w-3.5" /> {r.error}
                            </div>
                          )}
                        </div>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            </>
          )}

          {!rows && files.length === 0 && (
            <div className="ui-card ui-empty">
              <ScanLine className="h-7 w-7 text-ink-300" />
              Nothing is saved until you approve it. Approved rows replace the order&apos;s courier, master AWB and box labels.
            </div>
          )}
        </main>
      </div>

      {zoom && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={() => setZoom(null)} role="dialog" aria-label="Pickup sheet photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="Pickup sheet" className="max-h-full max-w-full rounded bg-white object-contain" />
        </div>
      )}
    </AppShell>
  );
}
