"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CalendarClock, CheckCircle2, ChevronDown, ClipboardCheck, ExternalLink, Loader2, ScrollText, ShieldCheck, Upload } from "lucide-react";
import type { AppointmentOrder } from "@/lib/types";
import { APPOINTMENT_UPLOAD_SLOTS, DocumentSlot, OrderDocumentView, isSlotOptionalFor, slotConfig } from "@/lib/order-documents";
import { getPodRecord, podFileUrl } from "@/lib/pod";
import { uploadOrderDocument } from "@/components/drawer/order-documents-client";
import { useToast } from "@/components/ui/Toast";

const ICONS: Partial<Record<DocumentSlot, React.ComponentType<{ className?: string }>>> = {
  APPOINTMENT_SLIP: CalendarClock,
  EWAY_BILL: ShieldCheck,
  DOCKET: ScrollText,
  POD: ClipboardCheck,
};

const MENU_WIDTH = 264;

interface AppointmentUploadMenuProps {
  order: AppointmentOrder;
  isDelivered: boolean;
  /** Opens the Mark Delivered form: the POD is uploaded there, never on its own. */
  onMarkDelivered: () => void;
  onOrderUpdated: () => void;
}

/**
 * Appointment desk row menu: upload the appointment slip (optional), e-way bill, docket paper or
 * POD. Shows which of them are already on file.
 */
export function AppointmentUploadMenu({ order, isDelivered, onMarkDelivered, onOrderUpdated }: AppointmentUploadMenuProps) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [docs, setDocs] = useState<OrderDocumentView[] | null>(null);
  const [uploading, setUploading] = useState<DocumentSlot | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingSlot = useRef<DocumentSlot | null>(null);

  const loadDocs = useCallback(async () => {
    try {
      const res = await fetch(`/api/orders/${order.id}/documents`);
      const data = await res.json();
      if (res.ok) setDocs(data.documents || []);
    } catch {
      /* the menu still works without the on-file marks */
    }
  }, [order.id]);

  // The table scrolls sideways, so the menu is fixed to the viewport next to its button.
  const place = useCallback(() => {
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const below = r.bottom + 4;
    const top = below + 230 > window.innerHeight ? Math.max(8, r.top - 234) : below;
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    void loadDocs();
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onMove = () => setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, loadDocs]);

  const pick = (slot: DocumentSlot) => {
    pendingSlot.current = slot;
    const input = inputRef.current;
    if (!input) return;
    input.accept = (slotConfig(slot)?.extensions || []).map((e) => `.${e}`).join(",");
    input.click();
  };

  const onFile = async (file: File | undefined) => {
    const slot = slotConfig(pendingSlot.current);
    if (inputRef.current) inputRef.current.value = "";
    if (!file || !slot) return;
    setOpen(false);
    setUploading(slot.slot);
    try {
      const outcome = await uploadOrderDocument(order.id, slot, file);
      showToast(outcome.message, outcome.tone);
      if (outcome.ok) {
        setDocs(null);
        if (outcome.orderChanged) onOrderUpdated();
      }
    } finally {
      setUploading(null);
    }
  };

  const onFileFor = (slot: DocumentSlot) => docs?.some((d) => d.slot === slot) ?? false;
  const podOnFile = Boolean(getPodRecord(order.customData));

  return (
    <>
      <input ref={inputRef} type="file" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      <button
        ref={buttonRef}
        type="button"
        disabled={Boolean(uploading)}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Upload appointment slip, e-way bill, docket paper or POD"
        className="ui-btn-ghost ui-btn-sm"
      >
        {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
        <span>{uploading ? "Uploading…" : "Upload"}</span>
        {!uploading && <ChevronDown className="h-3 w-3" />}
      </button>

      {open && pos && (
        <div
          ref={menuRef}
          role="menu"
          style={{ position: "fixed", top: pos.top, left: pos.left, width: MENU_WIDTH }}
          className="z-50 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-left shadow-lg"
        >
          {APPOINTMENT_UPLOAD_SLOTS.map((key) => {
            const slot = slotConfig(key)!;
            const Icon = ICONS[key] || Upload;

            if (slot.storage === "mark-delivered") {
              if (podOnFile) {
                return (
                  <a
                    key={key}
                    role="menuitem"
                    href={podFileUrl(order.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <Icon className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="flex-1 font-medium">POD</span>
                    <span className="flex items-center gap-1 font-semibold text-violet-700">
                      View <ExternalLink className="h-3 w-3" />
                    </span>
                  </a>
                );
              }
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitem"
                  disabled={isDelivered}
                  onClick={() => {
                    setOpen(false);
                    onMarkDelivered();
                  }}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Icon className="mt-0.5 h-3.5 w-3.5 text-slate-400" />
                  <span className="flex-1">
                    <span className="block font-medium">POD</span>
                    <span className="block text-[11px] text-slate-500">
                      {isDelivered ? "Delivered without a POD: upload it in the main app" : "Opens Mark delivered (POD is required)"}
                    </span>
                  </span>
                </button>
              );
            }

            const has = onFileFor(key);
            return (
              <button
                key={key}
                type="button"
                role="menuitem"
                onClick={() => pick(key)}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
              >
                <Icon className={`h-3.5 w-3.5 ${has ? "text-emerald-600" : "text-slate-400"}`} />
                <span className="flex-1 font-medium">{slot.label}</span>
                {has ? (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" /> On file
                  </span>
                ) : isSlotOptionalFor(slot, order) ? (
                  <span className="text-[11px] text-slate-400">Optional</span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
