"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";
import type { PendingApprovalSummary } from "@/lib/change-approvals-state";

/**
 * "Needs approval": a junior logistics manager changed this order and the senior has not
 * approved it yet. Shown next to the RO/PO number on every desk and in the drawer.
 */
export function NeedsApprovalBadge({
  summary,
  size = "sm",
}: {
  summary: PendingApprovalSummary | null | undefined;
  size?: "sm" | "md";
}) {
  if (!summary || summary.count <= 0) return null;
  const who = summary.requestedBy.filter(Boolean).join(", ");
  const title = `${summary.count} change${summary.count === 1 ? "" : "s"} by ${who || "a junior"} waiting for the senior logistics manager's approval`;
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 font-bold uppercase tracking-wide text-amber-800 ${
        size === "md" ? "px-2 py-0.5 text-[11px]" : "px-1.5 py-px text-[9.5px]"
      }`}
    >
      <ShieldAlert className={size === "md" ? "h-3.5 w-3.5" : "h-3 w-3"} />
      Needs approval{summary.count > 1 ? ` · ${summary.count}` : ""}
    </span>
  );
}
