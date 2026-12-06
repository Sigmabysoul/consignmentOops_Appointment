/**
 * Builds the logistics Documents & RO Vault from the shared database, in the main app's folder
 * layout (Platform > Year > Month > RO). Year / month come from the order date (else its creation
 * date), as in the main app's vault. See lib/docs-vault.ts for what is and is not included.
 */
import { db } from "@/lib/db";
import type { PermissionHolder } from "@/lib/permissions";
import { canSeeOrder, channelScopeWhere } from "@/lib/permissions";
import { DOCUMENT_SLOTS, slotForDocType } from "@/lib/order-documents";
import { lrNumberOf } from "@/lib/lr-number";
import {
  VAULT_DOC_TYPES,
  VAULT_MAX_DOCUMENTS,
  vaultDownloadUrl,
  vaultFileUrl,
  type VaultDocumentRecord,
  type VaultPlatformFolder,
  type VaultResponse,
  type VaultRoFolder,
} from "@/lib/docs-vault";

const CANCELLED = new Set(["cancelled", "canceled"]);

export async function buildDocsVault(user: PermissionHolder): Promise<VaultResponse> {
  const rows = await db.orderDocument.findMany({
    where: {
      docType: { in: VAULT_DOC_TYPES },
      orderId: { not: null },
      order: { AND: [channelScopeWhere(user), { OR: [{ isDeleted: false }, { isDeleted: null }] }] },
    },
    orderBy: { createdAt: "desc" },
    take: VAULT_MAX_DOCUMENTS + 1,
    select: {
      id: true,
      docType: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      uploadedByName: true,
      createdAt: true,
      order: {
        select: {
          id: true,
          roPoNumber: true,
          channel: true,
          warehouseName: true,
          status: true,
          courierStatus: true,
          isArchived: true,
          orderDate: true,
          createdAt: true,
          trackingId: true,
          customData: true,
        },
      },
    },
  });
  const truncated = rows.length > VAULT_MAX_DOCUMENTS;
  if (truncated) rows.pop();

  const platformRows = await db.platform.findMany({ select: { code: true, name: true } }).catch(() => []);
  const platformName = new Map(platformRows.map((p) => [p.code.toUpperCase(), p.name]));

  const documents: VaultDocumentRecord[] = [];
  // platform -> year -> month -> orderId -> folder
  const tree = new Map<string, Map<string, Map<string, Map<string, VaultRoFolder>>>>();

  for (const d of rows) {
    const o = d.order;
    const slot = slotForDocType(d.docType);
    // Defence in depth: the query is already scoped
    if (!o || !slot || !canSeeOrder(user, o.channel)) continue;
    const slotLabel = DOCUMENT_SLOTS.find((s) => s.slot === slot)?.label || d.docType;
    const lrNumber = lrNumberOf(o);
    const fileUrl = vaultFileUrl(d.id);
    const downloadUrl = vaultDownloadUrl(d.id);

    documents.push({
      id: d.id,
      orderId: o.id,
      roPoNumber: o.roPoNumber,
      channel: o.channel,
      slot,
      slotLabel,
      fileName: d.fileName,
      fileUrl,
      downloadUrl,
      fileSize: d.fileSize,
      mimeType: d.mimeType,
      uploadedByName: d.uploadedByName,
      createdAt: d.createdAt.toISOString(),
      lrNumber,
      warehouseName: o.warehouseName,
    });

    const date = o.orderDate || o.createdAt;
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const platform = o.channel.toUpperCase();

    const years = tree.get(platform) ?? new Map();
    tree.set(platform, years);
    const months = years.get(year) ?? new Map();
    years.set(year, months);
    const folders = months.get(month) ?? new Map();
    months.set(month, folders);
    let folder: VaultRoFolder | undefined = folders.get(o.id);
    if (!folder) {
      folder = {
        roNumber: o.roPoNumber,
        isCancelled: CANCELLED.has(String(o.status || "").toLowerCase()) || CANCELLED.has(String(o.courierStatus || "").toLowerCase()),
        channel: platform,
        year,
        month,
        files: [],
        totalSize: 0,
        isArchived: Boolean(o.isArchived),
        orderId: o.id,
        warehouseName: o.warehouseName || undefined,
        lrNumber,
        createdAt: o.createdAt.toISOString(),
      };
      folders.set(o.id, folder);
    }
    folder.files.push({
      name: d.fileName,
      slot,
      slotLabel,
      fileUrl,
      downloadUrl,
      sizeBytes: d.fileSize || 0,
      mtime: d.createdAt.toISOString(),
      mimeType: d.mimeType || undefined,
      docId: d.id,
      uploadedByName: d.uploadedByName,
    });
    folder.totalSize += d.fileSize || 0;
  }

  let totalFiles = 0;
  let totalSize = 0;
  const platforms: VaultPlatformFolder[] = [];
  for (const [platform, years] of tree) {
    let pFiles = 0;
    let pSize = 0;
    const yearList = [];
    for (const [year, months] of years) {
      let yFiles = 0;
      let ySize = 0;
      const monthList = [];
      for (const [month, folders] of months) {
        const roFolders = Array.from(folders.values()).sort((a, b) => a.roNumber.localeCompare(b.roNumber));
        const mFiles = roFolders.reduce((n, r) => n + r.files.length, 0);
        const mSize = roFolders.reduce((n, r) => n + r.totalSize, 0);
        monthList.push({ month, roFolders, totalFiles: mFiles, totalSize: mSize });
        yFiles += mFiles;
        ySize += mSize;
      }
      yearList.push({ year, months: monthList.sort((a, b) => b.month.localeCompare(a.month)), totalFiles: yFiles, totalSize: ySize });
      pFiles += yFiles;
      pSize += ySize;
    }
    platforms.push({
      platform,
      displayName: platformName.get(platform) || platform.replace(/_/g, " "),
      years: yearList.sort((a, b) => b.year.localeCompare(a.year)),
      totalFiles: pFiles,
      totalSize: pSize,
    });
    totalFiles += pFiles;
    totalSize += pSize;
  }
  platforms.sort((a, b) => a.displayName.localeCompare(b.displayName));

  return { tree: { platforms, totalFiles, totalSize }, documents, truncated };
}
