/**
 * Order documents handled in the Logistics WorkHub drawer and the appointment desk's Upload menu:
 * tax invoice, courier shipping label, appointment slip, e-way bill, docket paper and POD.
 * Shared definitions for the API routes and the UI.
 *
 * - Tax invoice: stored here as OrderDocument + DocumentBlob (docType "INVOICE"), so both apps
 *   can open it (the main app serves blobs at /api/documents/<id>/file).
 * - Courier shipping label and appointment slip (optional): stored here like the tax invoice, then
 *   handed to the main consignment app to process (CONSIGNMENT_APP_URL, see LOGISTICS_HANDOFF_KEY):
 *   it reads the box AWB barcodes from the label for the BoxTrace dual-scan gate, and the
 *   appointment ID / date / slot from the slip (keeping one slip per order).
 * - E-way bill: stored here like the tax invoice.
 * - Docket paper: stored here, one per order (a new upload replaces it). Optional for Delhivery One
 *   shipments, whose LR copy is the docket.
 * - POD: uploaded through "Mark Delivered" (POD is mandatory for Delivered), shown here.
 */
import { getEffectiveCourierPartner, normalizeCourierName } from "@/lib/courier-defaults";

export type DocumentSlot = "TAX_INVOICE" | "SHIPPING_LABEL" | "FBF_BOX_LABEL" | "APPOINTMENT_SLIP" | "EWAY_BILL" | "DOCKET" | "POD";

/**
 * Where an upload goes: stored in the shared DB ("local"), stored there and then processed by the
 * main app ("main-app"), or only via Mark Delivered.
 */
export type DocumentStorage = "local" | "main-app" | "mark-delivered";

export interface DocumentSlotConfig {
  slot: DocumentSlot;
  label: string;
  hint: string;
  /** OrderDocument.docType values that fill this slot (first = the one we write). */
  docTypes: string[];
  extensions: string[];
  storage: DocumentStorage;
  /** Not every order has one: shown as "Optional" rather than "Missing". */
  optional?: boolean;
  /** An order keeps one file of this kind: a new upload replaces the earlier one(s). */
  single?: boolean;
}

export const DOCUMENT_SLOTS: DocumentSlotConfig[] = [
  {
    slot: "TAX_INVOICE",
    label: "Tax invoice",
    hint: "GST tax invoice sent with the consignment.",
    docTypes: ["INVOICE", "TAX_INVOICE", "GST_INVOICE"],
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    storage: "local",
  },
  {
    slot: "SHIPPING_LABEL",
    label: "Courier shipping label",
    hint: "Delhivery / Amazon ATS label PDF. The main app reads each box's AWB from it for the BoxTrace dual scan.",
    docTypes: ["SHIPPING_LABEL", "LABEL"],
    extensions: ["pdf", "png", "jpg", "jpeg"],
    storage: "main-app",
  },
  {
    slot: "FBF_BOX_LABEL",
    label: "Flipkart box label",
    hint: "Ekart / Flipkart box label PDF. The main app reads each box's barcode for the BoxTrace dual scan and re-lays the PDF out for printing.",
    docTypes: ["FBF_BOX_LABEL", "FLIPKART_BOX_LABEL"],
    extensions: ["pdf", "png", "jpg", "jpeg"],
    storage: "main-app",
  },
  {
    slot: "APPOINTMENT_SLIP",
    label: "Appointment slip",
    hint: "Optional. The main app reads the appointment ID, date and slot from it and replaces any earlier slip.",
    docTypes: ["APPOINTMENT_SLIP", "APPOINTMENT_PASS"],
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    storage: "main-app",
    optional: true,
  },
  {
    slot: "EWAY_BILL",
    label: "E-way bill",
    hint: "Government e-way bill for the consignment.",
    docTypes: ["EWAY_BILL", "E_WAY_BILL", "EWAYBILL", "EWAY"],
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    storage: "local",
  },
  {
    slot: "DOCKET",
    label: "Docket paper",
    hint: "Courier docket / consignment note copy. One per order: a new upload replaces it. Optional for Delhivery One shipments.",
    docTypes: ["DOCKET", "DOCKET_PAPER"],
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    storage: "local",
    single: true,
  },
  {
    slot: "POD",
    label: "Proof of delivery (POD)",
    hint: "Uploaded with Mark Delivered. Required before an order can be Delivered.",
    docTypes: ["POD"],
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    storage: "mark-delivered",
  },
];

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

export function slotConfig(slot: unknown): DocumentSlotConfig | null {
  return DOCUMENT_SLOTS.find((s) => s.slot === slot) || null;
}

/**
 * Delhivery shipment: the courier is Delhivery One or Delhivery Enterprise (Delhivery booked through
 * Shiprocket Cargo, which follows the same rules), or it was booked through the Delhivery API.
 */
export function isDelhiveryOneShipment(order: { courierPartner?: string | null; customData?: unknown } | null | undefined): boolean {
  if (!order) return false;
  const courier = normalizeCourierName(order.courierPartner);
  if (courier === "Delhivery One" || courier === "Delhivery Enterprise") return true;
  const delhivery = ((order.customData as Record<string, any>) || {}).delhivery;
  return Boolean(delhivery && typeof delhivery === "object" && delhivery.lrn);
}

/** Slots that hand a courier label to the main app for box barcodes (one per courier family). */
export const COURIER_LABEL_SLOTS: DocumentSlot[] = ["SHIPPING_LABEL", "FBF_BOX_LABEL"];

export function isCourierLabelSlot(slot: DocumentSlot | null | undefined): boolean {
  return Boolean(slot && COURIER_LABEL_SLOTS.includes(slot));
}

/**
 * The courier label slot an order takes (mirrors the main app's courierLabelDocTypeFor):
 * Delhivery One / Enterprise and Amazon ATS → courier shipping label, Ekart → Flipkart box label,
 * anything else → none. A blank courier counts as the platform's default (Amazon ATS / Ekart).
 */
export function courierLabelSlotFor(
  order: { channel?: string | null; courierPartner?: string | null } | null | undefined
): DocumentSlot | null {
  if (!order) return null;
  const courier = normalizeCourierName(getEffectiveCourierPartner(order.channel, order.courierPartner));
  if (courier === "Ekart") return "FBF_BOX_LABEL";
  if (courier === "Delhivery One" || courier === "Delhivery Enterprise" || courier === "Amazon ATS") return "SHIPPING_LABEL";
  return null;
}

/** Is this slot offered for this order? Courier label slots only for their own courier. */
export function isSlotShownFor(
  slot: DocumentSlotConfig,
  order: { channel?: string | null; courierPartner?: string | null } | null | undefined
): boolean {
  if (!isCourierLabelSlot(slot.slot)) return true;
  return courierLabelSlotFor(order) === slot.slot;
}

/** Is this slot optional for this order? (A missing required file shows as "Missing".) */
export function isSlotOptionalFor(
  slot: DocumentSlotConfig,
  order: { courierPartner?: string | null; customData?: unknown } | null | undefined
): boolean {
  if (slot.optional) return true;
  // Delhivery (One and Enterprise) prints its own LR / waybill copy, which serves as the docket
  if (slot.slot === "DOCKET") return isDelhiveryOneShipment(order);
  return false;
}

/**
 * Handoff of a stored upload to the main app (mirrors the main app's
 * src/modules/documents/services/logistics-handoff-service.ts): the document is written with
 * extractedData[LOGISTICS_HANDOFF_KEY] = { status: "pending", requestedAt }, then
 * POST <main app>/api/documents/<id>/process processes it for the uploader and sets "done".
 */
export const LOGISTICS_HANDOFF_KEY = "logisticsHandoff";

/** The uploads offered on the appointment desk, in menu order. */
export const APPOINTMENT_UPLOAD_SLOTS: DocumentSlot[] = ["APPOINTMENT_SLIP", "EWAY_BILL", "DOCKET", "POD"];

/** Which slot a stored document belongs to (null for RO/PO, challans and other types). */
export function slotForDocType(docType: string | null | undefined): DocumentSlot | null {
  const t = String(docType || "").trim().toUpperCase();
  return DOCUMENT_SLOTS.find((s) => s.docTypes.includes(t))?.slot ?? null;
}

export function fileExtension(fileName: string): string {
  return (String(fileName || "").split(".").pop() || "").toLowerCase();
}

export function isAcceptedForSlot(slot: DocumentSlotConfig, fileName: string): boolean {
  return slot.extensions.includes(fileExtension(fileName));
}

export function safeFileName(name: string, fallback = "document"): string {
  const clean = String(name || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return clean || fallback;
}

/** Base URL of the main consignment app (no trailing slash). */
export function consignmentAppUrl(): string {
  return (process.env.CONSIGNMENT_APP_URL || "https://consignmentops.averretail.com").replace(/\/+$/, "");
}

export interface OrderDocumentView {
  id: string;
  slot: DocumentSlot;
  docType: string;
  fileName: string;
  fileSize: number | null;
  uploadedAt: string;
  uploadedByName: string | null;
  /** Where the browser can open it: this app for stored files, the main app for its vault files. */
  viewUrl: string | null;
}
