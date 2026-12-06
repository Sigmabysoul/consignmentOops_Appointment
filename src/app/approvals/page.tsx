"use client";

/**
 * Approvals: the senior logistics manager reviews every change a junior logistics manager made
 * in this app. Until approved, those changes show "Needs approval" on the desks.
 *   - Approve: one change, a whole order, the selected changes, or everything shown.
 *   - Reject: puts the old value back (fields, planned pickup date, note) unless it has changed
 *     again since. Uploads, bookings and Mark Delivered can't be undone from here; rejecting them
 *     records the decision so they can be fixed by hand.
 * Senior level is granted in the consignment app: Admin → Users → Logistics role.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import { ChannelBadge } from "@/components/ui/ChannelBadge";
import { useToast } from "@/components/ui/Toast";
import { formatDateTimeDisplay } from "@/lib/date-utils";
import {
  formatApprovalValue,
  groupApprovalsByOrder,
  type ChangeApproval,
} from "@/lib/change-approvals-state";

type Tab = "PENDING" | "REVIEWED";

export default function ApprovalsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>("PENDING");
  const [items, setItems] = useState<ChangeApproval[]>([]);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [junior, setJunior] = useState("ALL");
  const [platform, setPlatform] = useState("ALL");
  const [rejecting, setRejecting] = useState<{ id: string; note: string } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(
    async (which: Tab = tab) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/approvals?status=${which}`);
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        if (res.status === 403) {
          setDenied(true);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not load approvals");
        setItems(data.items || []);
        if (which === "PENDING") setPendingCount((data.items || []).length);
        setSelected(new Set());
      } catch (err: any) {
        setError(err.message || "Could not load approvals");
      } finally {
        setLoading(false);
      }
    },
    [tab, router]
  );

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  const juniors = useMemo(() => Array.from(new Set(items.map((i) => i.requestedByName || "?"))).sort(), [items]);
  const platforms = useMemo(() => Array.from(new Set(items.map((i) => i.channel))).sort(), [items]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) =>
        (junior === "ALL" || (i.requestedByName || "?") === junior) &&
        (platform === "ALL" || i.channel === platform) &&
        (!q || i.roPoNumber.toLowerCase().includes(q) || i.label.toLowerCase().includes(q))
    );
  }, [items, search, junior, platform]);

  const groups = useMemo(() => groupApprovalsByOrder(visible), [visible]);

  const removeLocally = (ids: string[]) => {
    const gone = new Set(ids);
    setItems((prev) => prev.filter((i) => !gone.has(i.id)));
    setPendingCount((n) => (n === null ? n : Math.max(0, n - ids.length)));
    setSelected((prev) => new Set(Array.from(prev).filter((id) => !gone.has(id))));
  };

  const approve = async (ids: string[], key: string) => {
    if (!ids.length) return;
    setBusy(key);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", ids }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not approve");
      removeLocally(ids);
      showToast(`Approved ${data.approved} change${data.approved === 1 ? "" : "s"}`, "success");
      if (data.approved < ids.length) load("PENDING"); // some were already reviewed elsewhere
    } catch (err: any) {
      showToast(err.message || "Could not approve", "error");
    } finally {
      setBusy(null);
      setConfirmAll(false);
    }
  };

  const reject = async (change: ChangeApproval, note: string) => {
    setBusy(change.id);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", id: change.id, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not reject");
      removeLocally([change.id]);
      setRejecting(null);
      if (data.reverted) showToast(`Rejected and rolled back: ${change.label} on ${change.roPoNumber}`, "success");
      else showToast(`Rejected. ${data.notReverted || ""}`.trim(), "info");
    } catch (err: any) {
      showToast(err.message || "Could not reject", "error");
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (denied) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="ui-card max-w-md p-6 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-slate-400" />
          <h1 className="mt-2 text-base font-bold text-slate-900">Only the senior logistics manager can review changes</h1>
          <p className="mt-1 text-sm text-slate-500">
            Senior level is given in the consignment app: Admin → Users → Logistics role → Senior logistics.
          </p>
          <Link href="/" className="ui-btn-primary mt-4 inline-flex px-4 py-2">
            Back to the WorkHub
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-20 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="ui-page flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition hover:bg-slate-100" title="Back to the Logistics WorkHub">
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <h1 className="text-base font-bold sm:text-lg">Change approvals</h1>
              </div>
              <p className="hidden text-xs text-slate-500 sm:block">
                Every change a junior logistics manager makes shows &ldquo;Needs approval&rdquo; until you approve it. Reject rolls it back.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="ui-segment">
              <button type="button" onClick={() => setTab("PENDING")} className={`ui-segment-item ${tab === "PENDING" ? "ui-segment-item-active" : ""}`}>
                Needs approval {pendingCount !== null && <span className="ui-count">{pendingCount}</span>}
              </button>
              <button type="button" onClick={() => setTab("REVIEWED")} className={`ui-segment-item ${tab === "REVIEWED" ? "ui-segment-item-active" : ""}`}>
                Reviewed
              </button>
            </div>
            <button type="button" onClick={() => load(tab)} className="ui-icon-btn h-8 w-8" title="Refresh">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="ui-page space-y-3 pt-4">
        {/* Filters & bulk actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search RO/PO or change"
              className="ui-input h-8 w-56 pl-8 text-xs"
            />
          </div>
          <select value={junior} onChange={(e) => setJunior(e.target.value)} className="ui-select h-8 text-xs">
            <option value="ALL">All juniors</option>
            {juniors.map((j) => (
              <option key={j} value={j}>
                {j}
              </option>
            ))}
          </select>
          <select value={platform} onChange={(e) => setPlatform(e.target.value)} className="ui-select h-8 text-xs">
            <option value="ALL">All platforms</option>
            {platforms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {tab === "PENDING" && visible.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              {selected.size > 0 && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => approve(Array.from(selected), "selected")}
                  className="ui-btn-secondary px-3 py-1.5 text-xs"
                >
                  {busy === "selected" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Approve selected ({selected.size})
                </button>
              )}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => (confirmAll ? approve(visible.map((i) => i.id), "all") : setConfirmAll(true))}
                onBlur={() => setConfirmAll(false)}
                className="ui-btn-success px-3 py-1.5 text-xs"
                title="Approve every change shown (respects the filters)"
              >
                {busy === "all" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                {confirmAll ? `Click again to approve ${visible.length}` : `Approve all shown (${visible.length})`}
              </button>
            </div>
          )}
        </div>

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}

        {loading && items.length === 0 ? (
          <div className="ui-empty">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : visible.length === 0 ? (
          <div className="ui-card ui-empty">
            <ShieldCheck className="h-7 w-7 text-emerald-500" />
            {tab === "PENDING" ? "Nothing waiting for approval." : "No reviewed changes yet."}
          </div>
        ) : tab === "PENDING" ? (
          <div className="space-y-3">
            {groups.map((g) => {
              const ids = g.items.map((i) => i.id);
              const allSel = ids.every((id) => selected.has(id));
              return (
                <section key={g.orderId} className="ui-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-amber-50/60 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-emerald-600"
                        checked={allSel}
                        onChange={() =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            ids.forEach((id) => (allSel ? next.delete(id) : next.add(id)));
                            return next;
                          })
                        }
                        aria-label={`Select all changes on ${g.roPoNumber}`}
                      />
                      <span className="ui-mono text-sm font-semibold">{g.roPoNumber}</span>
                      <ChannelBadge channel={g.channel} size="sm" />
                      <span className="text-[11px] text-slate-500">
                        {g.items.length} change{g.items.length === 1 ? "" : "s"} by {Array.from(new Set(g.items.map((i) => i.requestedByName || "?"))).join(", ")}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => approve(ids, g.orderId)}
                      className="ui-btn-success ui-btn-sm px-2.5 py-1 text-xs"
                    >
                      {busy === g.orderId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                      Approve order
                    </button>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {g.items.map((c) => (
                      <li key={c.id} className="px-4 py-2.5">
                        <div className="flex flex-wrap items-start gap-3">
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 accent-emerald-600"
                            checked={selected.has(c.id)}
                            onChange={() => toggle(c.id)}
                            aria-label={`Select ${c.label}`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-semibold text-slate-900">
                              {c.label}
                              {!c.revertible && (
                                <span className="ml-2 rounded bg-slate-100 px-1.5 py-px text-[10px] font-bold uppercase text-slate-500" title="Rejecting can't undo this; fix it by hand">
                                  can&apos;t auto-undo
                                </span>
                              )}
                            </div>
                            {c.kind !== "ACTION" ? (
                              <div className="mt-0.5 text-xs">
                                <span className="text-slate-500 line-through">{formatApprovalValue(c.field, c.oldValue)}</span>
                                <span className="mx-1.5 text-slate-400">→</span>
                                <span className="font-semibold text-slate-900">{formatApprovalValue(c.field, c.newValue)}</span>
                              </div>
                            ) : c.newValue ? (
                              <div className="mt-0.5 text-xs text-slate-600">{String(c.newValue)}</div>
                            ) : null}
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {c.requestedByName || "?"} · {formatDateTimeDisplay(c.requestedAt)}
                            </div>
                          </div>
                          {rejecting?.id === c.id ? (
                            <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
                              <input
                                autoFocus
                                value={rejecting.note}
                                onChange={(e) => setRejecting({ id: c.id, note: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") reject(c, rejecting.note);
                                  if (e.key === "Escape") setRejecting(null);
                                }}
                                placeholder="Reason (optional)"
                                className="ui-input h-8 w-52 text-xs"
                              />
                              <button type="button" disabled={busy !== null} onClick={() => reject(c, rejecting.note)} className="ui-btn-danger ui-btn-sm px-2.5 py-1 text-xs">
                                {busy === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                                {c.revertible ? "Reject & roll back" : "Reject"}
                              </button>
                              <button type="button" onClick={() => setRejecting(null)} className="ui-icon-btn h-7 w-7" title="Cancel">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => approve([c.id], c.id)}
                                className="ui-btn-secondary ui-btn-sm px-2.5 py-1 text-xs text-emerald-700"
                              >
                                {busy === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => setRejecting({ id: c.id, note: "" })}
                                className="ui-btn-ghost ui-btn-sm px-2.5 py-1 text-xs text-rose-600"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="ui-card overflow-x-auto">
            <table className="ui-table">
              <thead>
                <tr>
                  <th className="ui-th">Decision</th>
                  <th className="ui-th">RO/PO</th>
                  <th className="ui-th">Change</th>
                  <th className="ui-th">By</th>
                  <th className="ui-th">Reviewed</th>
                  <th className="ui-th">Note</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((c) => (
                  <tr key={c.id} className="ui-tr">
                    <td className="ui-td">
                      {c.status === "APPROVED" ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">Approved</span>
                      ) : (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-800">
                          Rejected{c.reverted ? " · rolled back" : ""}
                        </span>
                      )}
                    </td>
                    <td className="ui-td">
                      <div className="ui-mono text-xs font-semibold">{c.roPoNumber}</div>
                      <ChannelBadge channel={c.channel} size="sm" />
                    </td>
                    <td className="ui-td text-xs">
                      <div className="font-semibold">{c.label}</div>
                      {c.kind !== "ACTION" ? (
                        <div className="text-slate-500">
                          {formatApprovalValue(c.field, c.oldValue)} → {formatApprovalValue(c.field, c.newValue)}
                        </div>
                      ) : c.newValue ? (
                        <div className="text-slate-500">{String(c.newValue)}</div>
                      ) : null}
                    </td>
                    <td className="ui-td text-xs">
                      {c.requestedByName || "?"}
                      <div className="text-[11px] text-slate-400">{formatDateTimeDisplay(c.requestedAt)}</div>
                    </td>
                    <td className="ui-td text-xs">
                      {c.reviewedByName || "?"}
                      <div className="text-[11px] text-slate-400">{formatDateTimeDisplay(c.reviewedAt)}</div>
                    </td>
                    <td className="ui-td max-w-[260px] text-xs text-slate-600">{c.reviewNote || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
