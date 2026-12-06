"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BoxDimensionGroup, formatCbm, formatTabSeparatedBoxRow, summarizeCartons } from "@/lib/dimension-helper";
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
  groups,
  compact = false,
  wide = false,
  orderNumber,
}: BoxDimensionCopyHelperProps) {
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
    const tsv = formatTabSeparatedBoxRow(group);
    copyToClipboard(tsv, `${group.id}-tsv`);
  };

  /** "19 × 40x30x25": one size per line for "Copy all". */
  const dimLine = (g: BoxDimensionGroup) => `${g.boxCount} × ${g.lengthCm ?? "?"}x${g.widthCm ?? "?"}x${g.heightCm ?? "?"}`;

  const handleCopyDimString = (group: BoxDimensionGroup) => {
    const dim = `${group.lengthCm || 0}x${group.widthCm || 0}x${group.heightCm || 0}`;
    copyToClipboard(dim, `${group.id}-dim`);
  };

  // Order total (exact 2 dp, = the order's weightKg): rows show the weight of ONE box.
  const summary = summarizeCartons(groups || []);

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
      <div className="min-w-[190px] max-w-[230px] space-y-1.5">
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

        {/* Dimensions popup: sizes only, every value 1-click copy */}
        {expanded &&
          typeof document !== "undefined" &&
          createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
              <div className="ui-overlay" onClick={() => setExpanded(false)} />
              <div className="ui-dialog z-10 max-w-md animate-scale-in" role="dialog" aria-label="Box dimensions">
                <div className="ui-dialog-header py-3">
                  <div className="min-w-0">
                    <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Layers className="h-4 w-4 text-violet-600" /> Box dimensions
                      <span className="text-xs font-normal text-slate-500">(cm)</span>
                    </h4>
                    {orderNumber && <p className="ui-muted mt-0.5 font-mono">{orderNumber}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    <CopyTextButton
                      primary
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
                <div className="divide-y divide-slate-100 overflow-y-auto">
                  {groups.map((g, idx) => {
                    const dimKey = `${g.id}-dim`;
                    const chips: { field: CopyField; label: string; value: number | null }[] = [
                      { field: "boxCount", label: "Qty", value: g.boxCount },
                      { field: "lengthCm", label: "L", value: g.lengthCm },
                      { field: "widthCm", label: "B", value: g.widthCm },
                      { field: "heightCm", label: "H", value: g.heightCm },
                    ];
                    return (
                      <div key={g.id || idx} className="flex items-center justify-between gap-3 px-5 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {chips.map((c) => {
                            const key = `${g.id}-${c.field}`;
                            const copied = copiedKey === key;
                            return (
                              <button
                                key={c.field}
                                type="button"
                                disabled={c.value === null}
                                onClick={() => handleFieldClick(g, c.field, c.value, true)}
                                title={c.value === null ? `${c.label} not recorded` : `Copy ${c.label}`}
                                className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-xs transition disabled:cursor-default disabled:opacity-60 ${chipState(copied, isNext(g.id, c.field))}`}
                              >
                                <span className={copied ? "text-emerald-100" : "text-slate-400"}>{c.label}</span>
                                <span className="font-mono font-semibold tabular-nums">{c.value ?? "?"}</span>
                                {copied && <Check className="h-3 w-3" />}
                              </button>
                            );
                          })}
                        </div>
                        <CopyTextButton
                          copied={copiedKey === dimKey}
                          onClick={() => handleCopyDimString(g)}
                          title="Copy L x B x H, e.g. 40x30x25"
                          label="L×B×H"
                          copiedLabel="Copied"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  // EXPANDED / MODAL / DRAWER MODE (High-Productivity Copy Wizard)
  return (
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
              label: `5. Wt/box (${group.weightUnit})`,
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
                  {group.isRemainder && (
                    <span className="rounded bg-slate-100 px-1.5 py-px text-[11px] font-medium text-slate-600">Remainder</span>
                  )}
                </div>

                <div className={wide ? "flex items-center gap-1 lg:order-3 lg:shrink-0" : "flex items-center gap-1"}>
                  <CopyTextButton
                    copied={copiedKey === dimKey}
                    onClick={() => handleCopyDimString(group)}
                    title="Copy dimension string e.g. 23x40x25"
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

      {/* Order totals (weights above are per box) */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 bg-slate-50 px-4 py-2.5">
        <span className="text-xs font-semibold tabular-nums text-slate-800">
          Total: {summary.totalBoxes} box{summary.totalBoxes === 1 ? "" : "es"}
          {summary.totalWeightKg !== null ? ` · ${formatDecimalNumber(summary.totalWeightKg)} kg` : " · weight pending"}
          {summary.totalCbm !== null ? ` · ${formatCbm(summary.totalCbm)}` : ""}
        </span>
        <span className="ui-muted">
          Weights shown are per box. Rows of the same size can differ by 0.01 kg so the boxes add up to
          the exact order total.
        </span>
      </div>

      {/* Productivity tip */}
      <div className="flex items-center gap-1.5 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-violet-600" />
        <span>Sequential copy: clicking a value highlights the next one to paste into the carrier portal.</span>
      </div>
    </div>
  );
}
