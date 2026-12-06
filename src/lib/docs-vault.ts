/**
 * Docs Vault (logistics app): a read-only, LIMITED view of the main app's document vault.
 *
 * Logistics only sees the document kinds it works with (the DOCUMENT_SLOTS: tax invoice, courier
 * shipping label, appointment slip, e-way bill, docket paper, POD), only on orders of platforms
 * where the user holds "Logistics app desks", and can open or download them. RO/PO files,
 * packaging slips, product labels, GRN reports and every other vault document stay out.
 */
import { DOCUMENT_SLOTS, type DocumentSlot } from "@/lib/order-documents";

/** OrderDocument.docType values the Docs Vault may list and serve. */
export const VAULT_DOC_TYPES: string[] = DOCUMENT_SLOTS.flatMap((s) => s.docTypes);

/** The type filter offered in the vault (one entry per slot). */
export const VAULT_TYPE_FILTERS: Array<{ slot: DocumentSlot; label: string }> = DOCUMENT_SLOTS.map((s) => ({
  slot: s.slot,
  label: s.label,
}));

export function isVaultDocType(docType: string | null | undefined): boolean {
  return VAULT_DOC_TYPES.includes(String(docType || "").trim().toUpperCase());
}

export interface VaultDocumentRow {
  id: string;
  orderId: string;
  roPoNumber: string;
  channel: string;
  warehouseName: string | null;
  orderStatus: string | null;
  /** LR / Master AWB Number of the order. */
  lrNumber: string | null;
  slot: DocumentSlot;
  slotLabel: string;
  fileName: string;
  fileSize: number | null;
  uploadedAt: string;
  uploadedByName: string | null;
  /** Opens the file in the browser. */
  viewUrl: string;
  /** Downloads the file. */
  downloadUrl: string;
}

export interface VaultListResponse {
  documents: VaultDocumentRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
