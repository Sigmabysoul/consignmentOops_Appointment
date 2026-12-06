/**
 * Documents & RO Vault (logistics app): a read-only, LIMITED copy of the main app's vault page.
 *
 * Same folder layout as the main app (Platform > Year > Month > RO folder > files), but:
 *  - only the document kinds logistics works with (the DOCUMENT_SLOTS: tax invoice, courier
 *    shipping label, appointment slip, e-way bill, docket paper, POD). RO/PO files, packaging
 *    slips, product labels, GRN reports and every other vault document stay out;
 *  - only orders of platforms where the user holds "Logistics app desks";
 *  - view and download only: no upload, delete, copy/paste, archive or Drive sync;
 *  - every RO folder and file shows the order's LR number.
 * The shapes below mirror the main app's VaultTree so the page can stay the same.
 */
import { DOCUMENT_SLOTS, type DocumentSlot } from "@/lib/order-documents";

/** OrderDocument.docType values the vault may list and serve. */
export const VAULT_DOC_TYPES: string[] = DOCUMENT_SLOTS.flatMap((s) => s.docTypes);

export function isVaultDocType(docType: string | null | undefined): boolean {
  return VAULT_DOC_TYPES.includes(String(docType || "").trim().toUpperCase());
}

/** Most recent documents loaded into the tree (keeps the page fast). */
export const VAULT_MAX_DOCUMENTS = 5000;

/** Where the browser opens / downloads a vault document (served by this app). */
export const vaultFileUrl = (docId: string) => `/api/vault/${docId}`;
export const vaultDownloadUrl = (docId: string) => `/api/vault/${docId}?download=1`;

export interface VaultFileItem {
  name: string;
  /** Document kind label (Tax invoice, Courier shipping label, …). */
  slotLabel: string;
  slot: DocumentSlot;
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
  slot: DocumentSlot;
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
