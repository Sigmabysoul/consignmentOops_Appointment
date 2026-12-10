/**
 * Documents & RO Vault (logistics app): the SAME vault as the main app, read from the shared
 * database, so both apps show every document in one place (the user asked for this on 2026-12-10;
 * it used to list only the logistics document kinds).
 *
 * Same folder layout as the main app (Platform > Year > Month > RO folder > files):
 *  - every document kind (RO / PO, packaging slips, labels, GRN reports, invoices, PODs, …),
 *    including files not linked to an order yet (filed under their RO number);
 *  - only platforms where the user holds "Logistics app desks";
 *  - view and download only: no upload, delete, copy/paste, archive or Drive sync;
 *  - every RO folder and file shows the order's LR number.
 * The shapes below mirror the main app's VaultTree so the page can stay the same.
 */
import { DOCUMENT_SLOTS, type DocumentSlot } from "@/lib/order-documents";

/** The logistics document kinds (upload slots). The vault lists every kind, not only these. */
export const VAULT_DOC_TYPES: string[] = DOCUMENT_SLOTS.flatMap((s) => s.docTypes);

/** Every stored document kind is in the vault (kept for callers; any non-empty docType). */
export function isVaultDocType(docType: string | null | undefined): boolean {
  return String(docType || "").trim().length > 0;
}

/** Labels of the main app's document kinds that are not logistics upload slots. */
const OTHER_KIND_LABELS: Record<string, string> = {
  RO_PO: "RO / PO",
  PACKAGING_SLIP: "Packaging slip",
  PRODUCT_LABEL: "Product label",
  FBF_BOX_LABEL: "FBF box label",
  GRN: "GRN report",
  GRN_REPORT: "GRN report",
  CHALLAN: "Challan",
  DELIVERY_CHALLAN: "Delivery challan",
  SALES_ORDER: "Sales order",
  VAULT_FILE: "File in main app vault",
};

/** "RO / PO", "Tax invoice", … for any docType. */
export function docKindLabel(docType: string | null | undefined): string {
  const t = String(docType || "").trim().toUpperCase();
  const slot = DOCUMENT_SLOTS.find((s) => s.docTypes.includes(t));
  if (slot) return slot.label;
  if (OTHER_KIND_LABELS[t]) return OTHER_KIND_LABELS[t];
  const words = t.replace(/_/g, " ").toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Document";
}

/** Most recent documents loaded into the tree (keeps the page fast). */
export const VAULT_MAX_DOCUMENTS = 5000;

/** Where the browser opens / downloads a vault document (served by this app). */
export const vaultFileUrl = (docId: string) => `/api/vault/${docId}`;
export const vaultDownloadUrl = (docId: string) => `/api/vault/${docId}?download=1`;
/** Files kept only on the main app's disk vault, fetched through this app (see /api/vault/disk). */
export const vaultDiskFileUrl = (relativePath: string) => `/api/vault/disk?path=${encodeURIComponent(relativePath)}`;
export const vaultDiskDownloadUrl = (relativePath: string) => `${vaultDiskFileUrl(relativePath)}&download=1`;
/** Kind of a main-app vault file that has no document record (put in its RO folder by hand, etc.). */
export const MAIN_APP_FILE_SLOT = "VAULT_FILE";

export interface VaultFileItem {
  name: string;
  /** Document kind label (Tax invoice, Courier shipping label, …). */
  slotLabel: string;
  /** Logistics slot, or the raw docType for the main app's other kinds (RO_PO, GRN, …). */
  slot: DocumentSlot | string;
  fileUrl: string;
  downloadUrl: string;
  sizeBytes: number;
  mtime: string;
  mimeType?: string;
  docId: string;
  uploadedByName?: string | null;
}

export interface VaultRoFolder {
  roNumber: string;
  isCancelled?: boolean;
  channel: string;
  year: string;
  month: string;
  files: VaultFileItem[];
  totalSize: number;
  isArchived: boolean;
  /** Empty for files not linked to an order yet. */
  orderId: string;
  warehouseName?: string;
  /** LR / Master AWB Number of the order. */
  lrNumber: string | null;
  createdAt?: string;
}

export interface VaultMonthFolder {
  month: string;
  roFolders: VaultRoFolder[];
  totalFiles: number;
  totalSize: number;
}

export interface VaultYearFolder {
  year: string;
  months: VaultMonthFolder[];
  totalFiles: number;
  totalSize: number;
}

export interface VaultPlatformFolder {
  platform: string;
  displayName: string;
  years: VaultYearFolder[];
  totalFiles: number;
  totalSize: number;
}

export interface VaultTree {
  platforms: VaultPlatformFolder[];
  totalFiles: number;
  totalSize: number;
}

/** One row of the flat "Grid View" (all documents, newest first). */
export interface VaultDocumentRecord {
  id: string;
  orderId: string;
  roPoNumber: string;
  channel: string;
  slot: DocumentSlot | string;
  slotLabel: string;
  fileName: string;
  fileUrl: string;
  downloadUrl: string;
  fileSize: number | null;
  mimeType: string | null;
  uploadedByName: string | null;
  createdAt: string;
  lrNumber: string | null;
  warehouseName: string | null;
}

export interface VaultResponse {
  tree: VaultTree;
  documents: VaultDocumentRecord[];
  /** True when more than VAULT_MAX_DOCUMENTS matched (older ones are not shown). */
  truncated: boolean;
}

export const VAULT_TYPE_FILTERS: Array<{ slot: DocumentSlot; label: string }> = DOCUMENT_SLOTS.map((s) => ({
  slot: s.slot,
  label: s.label,
}));
