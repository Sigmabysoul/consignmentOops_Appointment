"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BoxDimensionGroup, formatCbm, groupWeightPerBoxKg, summarizeCartons } from "@/lib/dimension-helper";
import { formatDecimalNumber } from "@/lib/courier-defaults";
import { Copy, Check, Layers, ArrowRight, ChevronRight, AlertTriangle, X } from "lucide-react";

interface BoxDimensionCopyHelperProps {
  groups: BoxDimensionGroup[];
  compact?: boolean;
  /** Full-width layout: each box group on a single row (label | values | copy buttons) on large screens. */
  wide?: boolean;
  orderNumber?: string;
  onDimensionsUpdated?: () => void;
}

type CopyField = "boxCount" | "lengthCm" | "widthCm" | "heightCm" | "weightKg";

/** One row of the dialog: a box size with the TOTAL weight of all its boxes (weightKg = total). */
export type DisplayBoxGroup = BoxDimensionGroup & { mergedRows: number };

/**
 * Rows of the same L×B×H are combined into one: each row's total (boxes × its own per-box weight)
 * is worked out first, then the totals are added. weightKg on the result is the group's TOTAL weight.
 */
export function toDisplayGroups(groups: BoxDimensionGroup[]): DisplayBoxGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, { sources: BoxDimensionGroup[]; boxCount: number; centi: number | null }>();
  (groups || []).forEach((g, i) => {
    const hasDims = g.lengthCm !== null && g.widthCm !== null && g.heightCm !== null;
    const key = hasDims ? `${g.lengthCm}x${g.widthCm}x${g.heightCm}` : `nodims-${i}`;
    // This row's own total first: its stored total, else boxes × its per-box weight
    const perBox = groupWeightPerBoxKg(g);
    const rowTotal =
      typeof g.totalWeightKg === "number" ? g.totalWeightKg : perBox !== null ? perBox * (g.boxCount || 0) : null;
    const rowCenti = rowTotal !== null ? Math.round(rowTotal * 100) : null;
    const cur = byKey.get(key);
    if (cur) {
      cur.sources.push(g);
      cur.boxCount += g.boxCount;
      cur.centi = cur.centi !== null && rowCenti !== null ? cur.centi + rowCenti : null;
    } else {
      order.push(key);
      byKey.set(key, { sources: [g], boxCount: g.boxCount, centi: rowCenti });
    }
  });
  return order.map((key) => {
    const { sources, boxCount, centi } = byKey.get(key)!;
    const first = sources[0];
    const total = centi !== null ? centi / 100 : null;
    return {
      ...first,
      id: `size-${key}`,
      key,
      boxCount,
      weightKg: total,
      totalWeightKg: total,
      weightPerBoxKg: null,
      isRemainder: sources.length === 1 ? first.isRemainder : false,
      mergedRows: sources.length,
    };
  });
}

/** "69x32x42" */
const dimText = (g: BoxDimensionGroup) => `${g.lengthCm || 0}x${g.widthCm || 0}x${g.heightCm || 0}`;
/** Total weight of the group, 2 dp ("" when not known). */
const totalWtText = (g: BoxDimensionGroup) => (typeof g.weightKg === "number" ? g.weightKg.toFixed(2) : "");

/** Visual state of a copy target: just copied (green), next in the auto-advance sequence (violet ring), idle. */
function chipState(copied: boolean, next: boolean) {
  if (copied) return "border-emerald-600 bg-emerald-600 text-white";
  if (next) return "border-violet-400 bg-violet-50 text-violet-900 ring-2 ring-violet-400/60";
  return "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50";
}

/** Small "Copy row" / "Copy string" button with a copied confirmation. */
function CopyTextButton({
  copied,
  onClick,
  title,
  label,
  copiedLabel,
  primary = false,
}: {
  copied: boolean;
  onClick: () => void;
  title: string;
  label: string;
  copiedLabel: string;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`${primary ? "ui-btn-secondary text-violet-700 hover:text-violet-800" : "ui-btn-ghost"} ui-btn-sm`}
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-emerald-600" />
          <span className="text-emerald-700">{copiedLabel}</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export function BoxDimensionCopyHelper({
  groups: rawGroups,
  compact = false,
  wide = false,
  orderNumber,
}: BoxDimensionCopyHelperProps) {
  // One row per box size, with the total weight of its boxes
  const groups = React.useMemo(() => toDisplayGroups(rawGroups || []), [rawGroups]);
  // Table cell: the per-size dimensions open in a popup (not an inline dropdown).
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);
  // State tracking which field was just copied: `${groupId}-${fieldKey}`
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Active step sequence: [boxCount -> lengthCm -> widthCm -> heightCm -> weightKg]
  const [activeStep, setActiveStep] = useState<{
    groupId: string;
    field: "boxCount" | "lengthCm" | "widthCm" | "heightCm" | "weightKg";
  } | null>(null);

  const copyToClipboard = async (text: string | number | null | undefined, key: string) => {
    if (text === null || text === undefined || text === "") return;
    const cleanVal = String(text).trim();
    try {
      await navigator.clipboard.writeText(cleanVal);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback for non-secure contexts
      const ta = document.createElement("textarea");
      ta.value = cleanVal;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  // Helper to copy a field and auto-advance to the next field in sequence
  const handleFieldClick = (
    group: BoxDimensionGroup,
    field: "boxCount" | "lengthCm" | "widthCm" | "heightCm" | "weightKg",
    val: number | string | null,
    /** Dimensions-only popup: no weight chip, so H moves on to the next size. */
    skipWeight = false
  ) => {
    const key = `${group.id}-${field}`;
    copyToClipboard(val, key);

    // Sequence progression: boxCount -> lengthCm -> widthCm -> heightCm -> weightKg
    if (field === "boxCount") {
      setActiveStep({ groupId: group.id, field: "lengthCm" });
    } else if (field === "lengthCm") {
      setActiveStep({ groupId: group.id, field: "widthCm" });
    } else if (field === "widthCm") {
      setActiveStep({ groupId: group.id, field: "heightCm" });
    } else if (field === "heightCm") {
      if (group.weightKg && !skipWeight) {
        setActiveStep({ groupId: group.id, field: "weightKg" });
      } else {
        // Move to next group if available
        const currIdx = groups.findIndex((g) => g.id === group.id);
        if (currIdx >= 0 && currIdx < groups.length - 1) {
          setActiveStep({ groupId: groups[currIdx + 1].id, field: "boxCount" });
        } else {
          setActiveStep(null);
        }
      }
    } else if (field === "weightKg") {
      const currIdx = groups.findIndex((g) => g.id === group.id);
      if (currIdx >= 0 && currIdx < groups.length - 1) {
        setActiveStep({ groupId: groups[currIdx + 1].id, field: "boxCount" });
      } else {
        setActiveStep(null);
      }
    }
  };

  const handleCopyRowTsv = (group: BoxDimensionGroup) => {
    // Count \t L \t B \t H \t TOTAL weight of the group (kg)
    const tsv = `${group.boxCount || 1}\t${group.lengthCm ?? ""}\t${group.widthCm ?? ""}\t${group.heightCm ?? ""}\t${totalWtText(group)}`;
    copyToClipboard(tsv, `${group.id}-tsv`);
  };

  /** "19 × 40x30x25": one size per line for "Copy all". */
  const dimLine = (g: BoxDimensionGroup) =>
    `${g.boxCount} × ${g.lengthCm ?? "?"}x${g.widthCm ?? "?"}x${g.heightCm ?? "?"}${totalWtText(g) ? ` - ${totalWtText(g)} kg` : ""}`;

  /** "69x32x42 - 18.62 kg": the size and the total weight of the group. */
  const handleCopyDimString = (group: BoxDimensionGroup) => {
    const wt = totalWtText(group);
    copyToClipboard(wt ? `${dimText(group)} - ${wt} kg` : dimText(group), `${group.id}-dim`);
  };

  // Order total (exact 2 dp, = the order's weightKg), from the original rows
  const summary = summarizeCartons(rawGroups || []);

  if (!groups || groups.length === 0) {
    return (
      <div className="flex items-center gap-1.5 py-1 text-xs text-slate-400">
        <Layers className="h-3.5 w-3.5 text-slate-300" />
        <span>No box dimensions recorded yet</span>
      </div>
    );
  }

  const isNext = (groupId: string, field: CopyField) =>
    activeStep?.groupId === groupId && activeStep?.field === field;

  /** The full copy wizard (also shown in the table cell's popup, wide). */
  const renderWizard = (wide: boolean) => (
    <div className="ui-card overflow-hidden">
      {/* Wizard header */}
      <div className="ui-card-header">
        <h4 className="ui-card-title">
          <Layers className="h-4 w-4 text-violet-600" />
          Carrier booking box dimensions
        </h4>
        <span className="ui-muted hidden sm:inline">Click any value to copy it into the booking form</span>
      </div>

      {/* Box dimension groups */}
      <div className="divide-y divide-slate-100">
        {groups.map((group, idx) => {
          const tsvKey = `${group.id}-tsv`;
          const dimKey = `${group.id}-dim`;
          const fields: { field: CopyField; label: string; display: React.ReactNode; value: number | string | null }[] = [
            { field: "boxCount", label: "1. Box count", display: group.boxCount, value: group.boxCount },
            { field: "lengthCm", label: `2. Length (${group.dimensionUnit})`, display: group.lengthCm ?? "-", value: group.lengthCm },
            { field: "widthCm", label: `3. Breadth (${group.dimensionUnit})`, display: group.widthCm ?? "-", value: group.widthCm },
            { field: "heightCm", label: `4. Height (${group.dimensionUnit})`, display: group.heightCm ?? "-", value: group.heightCm },
            {
              field: "weightKg",
              label: `5. Total wt (${group.weightUnit})`,
              display: group.weightKg !== null ? formatDecimalNumber(group.weightKg) : "-",
              value: group.weightKg !== null ? formatDecimalNumber(group.weightKg) : "",
            },
          ];

          return (
            <div
              key={group.id || idx}
              className={
                wide
                  ? "flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:gap-4"
                  : "space-y-2 px-4 py-3"
              }
            >
              <div className={wide ? "flex items-center justify-between gap-2 lg:contents" : "flex items-center justify-between gap-2"}>
                <div className={wide ? "flex items-center gap-2 lg:order-1 lg:w-44 lg:shrink-0" : "flex items-center gap-2"}>
                  <span className="ui-eyebrow">Group {idx + 1}</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-900">
                    {group.boxCount} box{group.boxCount > 1 ? "es" : ""}
                  </span>
                  {group.mergedRows > 1 && (
                    <span
                      className="rounded bg-violet-50 px-1.5 py-px text-[11px] font-medium text-violet-700"
                      title="Rows of this size with different weights per box: each row's total was worked out, then added"
                    >
                      {group.mergedRows} rows combined
                    </span>
                  )}
                  {group.isRemainder && (
                    <span className="rounded bg-slate-100 px-1.5 py-px text-[11px] font-medium text-slate-600">Remainder</span>
                  )}
                </div>

                <div className={wide ? "flex items-center gap-1 lg:order-3 lg:shrink-0" : "flex items-center gap-1"}>
                  <CopyTextButton
                    copied={copiedKey === dimKey}
                    onClick={() => handleCopyDimString(group)}
                    title="Copy the size and the group's total weight, e.g. 23x40x25 - 18.62 kg"
                    label="Copy string"
                    copiedLabel="Copied"
                  />
                  <CopyTextButton
                    primary
                    copied={copiedKey === tsvKey}
                    onClick={() => handleCopyRowTsv(group)}
                    title="Copy entire row (tab-separated) for quick Excel/form paste"
                    label={wide ? "Copy row" : "Copy row (tab-separated)"}
                    copiedLabel="Row copied"
                  />
                </div>
              </div>

              {/* Sequential / step-by-step value buttons */}
              <div className={wide ? "grid grid-cols-2 gap-1.5 sm:grid-cols-5 lg:order-2 lg:flex-1" : "grid grid-cols-2 gap-1.5 sm:grid-cols-5"}>
                {fields.map((f) => {
                  const copied = copiedKey === `${group.id}-${f.field}`;
                  return (
                    <button
                      key={f.field}
                      type="button"
                      onClick={() => handleFieldClick(group, f.field, f.value)}
                      className={`flex cursor-pointer flex-col justify-between rounded-lg border px-2.5 py-2 text-left transition ${chipState(copied, isNext(group.id, f.field))}`}
                    >
                      <span className={`flex items-center justify-between gap-1 whitespace-nowrap text-[11px] font-medium ${copied ? "text-emerald-50" : "text-slate-500"}`}>
                        <span>{f.label}</span>
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5 opacity-40" />}
                      </span>
                      <span className="mt-1 font-mono text-sm font-semibold tabular-nums">{f.display}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Order totals (weights above are per group) */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 bg-slate-50 px-4 py-2.5">
        <span className="text-xs font-semibold tabular-nums text-slate-800">
          Total: {summary.totalBoxes} box{summary.totalBoxes === 1 ? "" : "es"}
          {summary.totalWeightKg !== null ? ` · ${formatDecimalNumber(summary.totalWeightKg)} kg` : " · weight pending"}
          {summary.totalCbm !== null ? ` · ${formatCbm(summary.totalCbm)}` : ""}
        </span>
        <span className="ui-muted">
          Weights shown are the total for each group of boxes. Sizes that repeat are combined into one
          group: each row's weight is worked out first, then added.
        </span>
      </div>

      {/* Productivity tip */}
      <div className="flex items-center gap-1.5 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-violet-600" />
        <span>Sequential copy: clicking a value highlights the next one to paste into the carrier portal.</span>
      </div>
    </div>
  );

  // COMPACT TABLE CELL MODE (Used in Booking Table view)
  if (compact) {
    const sizeCount = groups.length;
    const single = sizeCount === 1 ? groups[0] : null;
    const totals: { key: string; label: string; display: string; value: string | number | null; title: string }[] = [
      { key: "total-boxes", label: "Boxes", display: String(summary.totalBoxes), value: summary.totalBoxes, title: "Click to copy the total box count" },
      {
        key: "total-weight",
        label: "Wt",
        display: summary.totalWeightKg !== null ? `${formatDecimalNumber(summary.totalWeightKg)} kg` : "pending",
        value: summary.totalWeightKg !== null ? formatDecimalNumber(summary.totalWeightKg) : null,
        title: "Click to copy the total weight (kg)",
      },
      {
        key: "total-cbm",
        label: "CBM",
        display: summary.totalCbm !== null ? summary.totalCbm.toFixed(3) : "pending",
        value: summary.totalCbm !== null ? summary.totalCbm.toFixed(3) : null,
        title: "Click to copy the total volume (CBM)",
      },
    ];

    return (
      <div className="min-w-[160px] max-w-[200px] space-y-1.5">
        {/* Summary: always visible */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-1.5">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-haspopup="dialog"
            title="Show the box dimensions with 1-click copy"
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-0.5 text-left transition hover:bg-white"
          >
            <span className="flex items-center gap-1 text-xs font-semibold text-slate-800">
              <ChevronRight className="h-3.5 w-3.5 text-violet-600" />
              <span className="tabular-nums">
                {summary.totalBoxes} box{summary.totalBoxes === 1 ? "" : "es"}
              </span>
            </span>
            <span className="text-[10.5px] font-medium text-slate-500">
              {single
                ? `${single.lengthCm ?? "?"}×${single.widthCm ?? "?"}×${single.heightCm ?? "?"}`
                : `${sizeCount} sizes`}
            </span>
          </button>
          <div className="mt-1 flex flex-wrap gap-1">
            {totals.map((t) => {
              const copied = copiedKey === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  disabled={t.value === null}
                  onClick={() => copyToClipboard(t.value, t.key)}
                  title={t.value === null ? `${t.label} not recorded yet` : t.title}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] transition disabled:cursor-default disabled:opacity-60 ${
                    t.value === null ? "border-slate-200 bg-white text-slate-500" : `cursor-pointer ${chipState(copied, false)}`
                  }`}
                >
                  <span className={copied ? "text-emerald-100" : "text-slate-400"}>{t.label}</span>
                  <span className="font-mono font-semibold tabular-nums">{t.display}</span>
                  {copied && <Check className="h-3 w-3" />}
                </button>
              );
            })}
          </div>
          {!summary.allDimensionsKnown && (
            <div className="mt-1 flex items-center gap-1 px-1 text-[10.5px] font-medium text-amber-700">
              <AlertTriangle className="h-3 w-3" /> Some sizes missing
            </div>
          )}
        </div>

        {/* Box data popup: the same full box panel as the courier rate screen (box data only) */}
        {expanded &&
          typeof document !== "undefined" &&
          createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
              <div className="ui-overlay" onClick={() => setExpanded(false)} />
              <div className="ui-dialog z-10 flex max-h-[92vh] w-full max-w-6xl flex-col animate-scale-in" role="dialog" aria-label="Box dimensions for carrier portals">
                <div className="ui-dialog-header py-3">
                  <div className="min-w-0">
                    <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                      <Layers className="h-4 w-4 text-violet-600" /> Box dimensions for carrier portals
                      <span className="text-xs font-normal text-slate-500">
                        · {groups.length} size{groups.length === 1 ? "" : "s"} · {summary.totalBoxes} box{summary.totalBoxes === 1 ? "" : "es"}
                      </span>
                    </h4>
                    {orderNumber && <p className="ui-muted mt-0.5 font-mono">{orderNumber}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    <CopyTextButton
                      copied={copiedKey === "all-dims"}
                      onClick={() => copyToClipboard(groups.map(dimLine).join("\n"), "all-dims")}
                      title="Copy every size, one per line (qty × L x B x H)"
                      label="Copy all"
                      copiedLabel="Copied"
                    />
                    <button type="button" onClick={() => setExpanded(false)} className="ui-btn-ghost ui-btn-sm" title="Close (Esc)">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="overflow-y-auto p-3">{renderWizard(true)}</div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  // EXPANDED / MODAL / DRAWER MODE (High-Productivity Copy Wizard)
  return renderWizard(wide);
}