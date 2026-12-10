/**
 * Builds the logistics Documents & RO Vault from the shared database, in the main app's folder
 * layout (Platform > Year > Month > RO). Year / month come from the order date (else its creation
 * date), as in the main app's vault. See lib/docs-vault.ts for what is and is not included.
 */
import { db } from "@/lib/db";
import type { PermissionHolder } from "@/lib/permissions";
import { canSeeOrder, channelScopeWhere } from "@/lib/permissions";
import { slotForDocType } from "@/lib/order-documents";
import { lrNumberOf } from "@/lib/lr-number";
import {
  docKindLabel,
  VAULT_MAX_DOCUMENTS,
  vaultDiskDownloadUrl,
  vaultDiskFileUrl,
  vaultDownloadUrl,
  vaultFileUrl,
  MAIN_APP_FILE_SLOT,
  type VaultDocumentRecord,
  type VaultPlatformFolder,
  type VaultResponse,
  type VaultRoFolder,
} from "@/lib/docs-vault";

const CANCELLED = new Set(["cancelled", "canceled"]);

/** A file that lives only on the main app's disk vault (no row in the shared database). */
export interface MainAppDiskFile {
  channel: string;
  year: string;
  month: string;
  roNumber: string;
  isCancelled: boolean;
  isArchived: boolean;
  orderId: string | null;
  warehouseName: string | null;
  name: string;
  relativePath: string;
  sizeBytes: number;
  mtime: string;
  mimeType: string | null;
}

export async function buildDocsVault(user: PermissionHolder, diskFiles: MainAppDiskFile[] = []): Promise<VaultResponse> {
  // Every document kind: the main app's RO / PO, slips, GRN … and this app's uploads, so both
  // apps show one vault. Unlinked files are scoped by their own platform.
  const platformScope = channelScopeWhere(user).channel as { in: string[] };
  const rows = await db.orderDocument.findMany({
    where: {
      OR: [
        { orderId: { not: null }, order: { AND: [channelScopeWhere(user), { OR: [{ isDeleted: false }, { isDeleted: null }] }] } },
        { orderId: null, roPoNumber: { not: null }, channel: { in: platformScope.in, mode: "insensitive" } },
      ],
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
      roPoNumber: true,
      channel: true,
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

  // Files not linked to an order yet go in the folder of the order with the same RO, when there is one
  const roKey = (channel: string, ro: string) => `${channel.toUpperCase()}|${ro.trim().toUpperCase()}`;
  const unlinkedRos = Array.from(new Set(rows.filter((d) => !d.order && d.roPoNumber).map((d) => d.roPoNumber!.trim())));
  const orderByRo = new Map<string, NonNullable<(typeof rows)[number]["order"]> & { id: string }>();
  if (unlinkedRos.length) {
    const matches = await db.consignmentOrder.findMany({
      where: { AND: [channelScopeWhere(user), { roPoNumber: { in: unlinkedRos, mode: "insensitive" } }, { OR: [{ isDeleted: false }, { isDeleted: null }] }] },
      select: { id: true, roPoNumber: true, channel: true, warehouseName: true, status: true, courierStatus: true, isArchived: true, orderDate: true, createdAt: true, trackingId: true, customData: true },
    });
    for (const m of matches) if (!orderByRo.has(roKey(m.channel, m.roPoNumber))) orderByRo.set(roKey(m.channel, m.roPoNumber), m);
  }

  for (const d of rows) {
    // A file not linked to an order yet is filed under its own RO number / platform
    const o =
      d.order ||
      (d.roPoNumber && d.channel ? orderByRo.get(roKey(d.channel, d.roPoNumber)) : undefined) ||
      (d.roPoNumber && d.channel
        ? {
            id: "",
            roPoNumber: d.roPoNumber,
            channel: d.channel,
            warehouseName: null,
            status: null,
            courierStatus: null,
            isArchived: false,
            orderDate: null,
            createdAt: d.createdAt,
            trackingId: null,
            customData: null,
          }
        : null);
    // Defence in depth: the query is already scoped
    if (!o || !canSeeOrder(user, o.channel)) continue;
    const slot = slotForDocType(d.docType) || String(d.docType || "OTHER").toUpperCase();
    const slotLabel = docKindLabel(d.docType);
    const lrNumber = o.id ? lrNumberOf(o) : null;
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
    // One folder per RO (like the main app's disk vault), whichever order row the file is on
    const folderKey = roKey(platform, o.roPoNumber);
    let folder: VaultRoFolder | undefined = folders.get(folderKey);
    if (folder && !folder.orderId && o.id) folder.orderId = o.id;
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
      folders.set(folderKey, folder);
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

  // Files kept only on the main app's disk (placed in its folders, generated there, older uploads):
  // filed in the same Platform > Year > Month > RO folders, so this is the main app's vault too.
  for (const f of diskFiles) {
    if (!f?.channel || !f.roNumber || !f.relativePath || !canSeeOrder(user, f.channel)) continue;
    const platform = f.channel.toUpperCase();
    const years = tree.get(platform) ?? new Map();
    tree.set(platform, years);
    const months = years.get(f.year) ?? new Map();
    years.set(f.year, months);
    const folders = months.get(f.month) ?? new Map();
    months.set(f.month, folders);
    const folderKey = roKey(platform, f.roNumber);
    let folder: VaultRoFolder | undefined = folders.get(folderKey);
    if (!folder) {
      folder = {
        roNumber: f.roNumber,
        isCancelled: f.isCancelled,
        channel: platform,
        year: f.year,
        month: f.month,
        files: [],
        totalSize: 0,
        isArchived: f.isArchived,
        orderId: f.orderId || "",
        warehouseName: f.warehouseName || undefined,
        lrNumber: null,
      };
      folders.set(folderKey, folder);
    }
    if (folder.files.some((x) => x.name === f.name)) continue;
    const id = `disk:${f.relativePath}`;
    const fileUrl = vaultDiskFileUrl(f.relativePath);
    const downloadUrl = vaultDiskDownloadUrl(f.relativePath);
    folder.files.push({
      name: f.name,
      slot: MAIN_APP_FILE_SLOT,
      slotLabel: docKindLabel(MAIN_APP_FILE_SLOT),
      fileUrl,
      downloadUrl,
      sizeBytes: f.sizeBytes || 0,
      mtime: f.mtime,
      mimeType: f.mimeType || undefined,
      docId: id,
      uploadedByName: null,
    });
    folder.totalSize += f.sizeBytes || 0;
    documents.push({
      id,
      orderId: folder.orderId,
      roPoNumber: f.roNumber,
      channel: platform,
      slot: MAIN_APP_FILE_SLOT,
      slotLabel: docKindLabel(MAIN_APP_FILE_SLOT),
      fileName: f.name,
      fileUrl,
      downloadUrl,
      fileSize: f.sizeBytes || null,
      mimeType: f.mimeType,
      uploadedByName: null,
      createdAt: f.mtime,
      lrNumber: folder.lrNumber,
      warehouseName: f.warehouseName,
    });
  }
  documents.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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
