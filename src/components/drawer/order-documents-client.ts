import { MAX_DOCUMENT_BYTES, type DocumentSlotConfig } from "@/lib/order-documents";

export type UploadTone = "success" | "info" | "error";

/** "891745245447" → "8917 4524 5447", the way the e-way bill portal prints it. */
export function formatEwayBillNumber(n: string): string {
  return n.replace(/(\d{4})(?=\d)/g, "$1 ");
}

export interface UploadOutcome {
  ok: boolean;
  message: string;
  tone: UploadTone;
  /** Order fields changed by the upload (an appointment slip fills appointment ID / date / slot). */
  orderChanged: boolean;
}

const SLIP_FIELD_LABELS: Record<string, string> = {
  appointmentId: "appointment ID",
  appointmentDate: "date",
  appointmentSlot: "slot",
};

function fieldList(fields: string[]): string {
  return fields.map((f) => SLIP_FIELD_LABELS[f] || f).join(", ");
}

/** Message for an uploaded appointment slip, from what the main app read and wrote. */
export function appointmentSlipMessage(slip: {
  updatedFields?: string[];
  unreadFields?: string[];
  deniedFields?: string[];
} | null | undefined): { message: string; tone: UploadTone } {
  const updated = slip?.updatedFields || [];
  const unread = slip?.unreadFields || [];
  const denied = slip?.deniedFields || [];
  const parts: string[] = [];
  if (updated.length) parts.push(`filled ${fieldList(updated)}`);
  if (unread.length) parts.push(`could not read ${fieldList(unread)}`);
  if (denied.length) parts.push(`no permission to change ${fieldList(denied)}`);
  if (!parts.length) return { message: "Appointment slip uploaded", tone: "success" };
  return {
    message: `Appointment slip uploaded: ${parts.join("; ")}`,
    tone: unread.length || denied.length ? "info" : "success",
  };
}

/** Uploads one file to an order document slot and says what happened, ready for a toast. */
export async function uploadOrderDocument(orderId: string, slot: DocumentSlotConfig, file: File): Promise<UploadOutcome> {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!slot.extensions.includes(ext)) {
    return { ok: false, message: `${slot.label} must be one of: ${slot.extensions.join(", ")}`, tone: "error", orderChanged: false };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return { ok: false, message: `${slot.label} is ${mb} MB; the maximum is ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB.`, tone: "error", orderChanged: false };
  }
  try {
    const form = new FormData();
    form.append("slot", slot.slot);
    form.append("file", file);
    const res = await fetch(`/api/orders/${orderId}/documents`, { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (HTTP ${res.status})`);

    if (slot.slot === "SHIPPING_LABEL" || slot.slot === "FBF_BOX_LABEL") {
      const n = Number(data.extractedBarcodeCount) || 0;
      return {
        ok: true,
        orderChanged: false,
        tone: n > 0 ? "success" : "info",
        message:
          n > 0
            ? `Label sent to the main app: ${n} box label${n === 1 ? "" : "s"} read for BoxTrace`
            : "Label saved, but no box barcodes could be read from it. Check the file in the main app.",
      };
    }
    if (slot.slot === "APPOINTMENT_SLIP") {
      const { message, tone } = appointmentSlipMessage(data.appointmentSlip);
      return { ok: true, message, tone, orderChanged: (data.appointmentSlip?.updatedFields || []).length > 0 };
    }
    if (slot.slot === "EWAY_BILL" && data.ewayBill) {
      const eb = data.ewayBill;
      if (typeof eb.number === "string") {
        const until = eb.validUntil ? `, valid until ${eb.validUntil}` : "";
        return { ok: true, orderChanged: true, tone: "success", message: `E-way bill ${formatEwayBillNumber(eb.number)}${until} saved for bookings` };
      }
      return { ok: true, orderChanged: false, tone: "info", message: `E-way bill uploaded. ${eb.problem || "Its number could not be read."}` };
    }
    if (slot.slot === "TAX_INVOICE" && data.invoice) {
      const inv = data.invoice;
      if (typeof inv.value === "number") {
        const amt = `₹${inv.value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        return { ok: true, orderChanged: true, tone: "success", message: `Invoice${inv.number ? ` ${inv.number}` : ""} uploaded: value ${amt} saved for freight quotes` };
      }
      return { ok: true, orderChanged: false, tone: "info", message: `Invoice uploaded. ${inv.problem || "Its value could not be read."}` };
    }
    return { ok: true, orderChanged: false, tone: "success", message: `${slot.label} uploaded` };
  } catch (err: any) {
    return { ok: false, message: err?.message || "Upload failed", tone: "error", orderChanged: false };
  }
}
