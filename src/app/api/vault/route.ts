import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { channelScopeWhere, canSeeOrder } from "@/lib/permissions";
import { getChannelAliases } from "@/lib/channel-aliases";
import { DOCUMENT_SLOTS, slotConfig, slotForDocType } from "@/lib/order-documents";
import { VAULT_DOC_TYPES, type VaultDocumentRow, type VaultListResponse } from "@/lib/docs-vault";
import { lrNumberOf } from "@/lib/lr-number";

export const dynamic = "force-dynamic";

const MAX_PAGE_SIZE = 100;

/**
 * GET /api/vault?channel=&type=<slot>&search=&page=&pageSize=
 * Lists the logistics document kinds (see lib/docs-vault.ts) of orders on the user's platforms,
 * newest first. Delivered and older orders are included: the vault is the place to find old files.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const sp = req.nextUrl.searchParams;
    const channel = sp.get("channel")?.trim();
    const type = sp.get("type")?.trim();
    const search = (sp.get("search") || "").trim().slice(0, 100);
    const pageSize = Math.min(Math.max(1, parseInt(sp.get("pageSize") || "50", 10) || 50), MAX_PAGE_SIZE);
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);

    const orderWhere: Prisma.ConsignmentOrderWhereInput = {
      AND: [
        channelScopeWhere(user),
        { OR: [{ isDeleted: false }, { isDeleted: null }] },
        ...(channel && channel !== "ALL" ? [{ channel: { in: getChannelAliases(channel), mode: "insensitive" as const } }] : []),
      ],
    };

    const slot = type && type !== "ALL" ? slotConfig(type) : null;
    const docTypes = slot ? slot.docTypes : VAULT_DOC_TYPES;

    const where: Prisma.OrderDocumentWhereInput = {
      docType: { in: docTypes },
      orderId: { not: null },
      order: orderWhere,
      ...(search
        ? {
            OR: [
              { fileName: { contains: search, mode: "insensitive" } },
              { order: { roPoNumber: { contains: search, mode: "insensitive" } } },
              { order: { trackingId: { contains: search, mode: "insensitive" } } },
              { order: { invoiceNo: { contains: search, mode: "insensitive" } } },
              { order: { warehouseName: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const [total, docs] = await Promise.all([
      db.orderDocument.count({ where }),
      db.orderDocument.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          orderId: true,
          docType: true,
          fileName: true,
          fileSize: true,
          createdAt: true,
          uploadedByName: true,
          order: {
            select: { id: true, roPoNumber: true, channel: true, warehouseName: true, status: true, trackingId: true, customData: true },
          },
        },
      }),
    ]);

    const documents: VaultDocumentRow[] = [];
    for (const d of docs) {
      const slotKey = slotForDocType(d.docType);
      // Defence in depth: the query is already scoped, but never return a row the user may not see
      if (!slotKey || !d.order || !canSeeOrder(user, d.order.channel)) continue;
      const base = `/api/vault/${d.id}`;
      documents.push({
        id: d.id,
        orderId: d.order.id,
        roPoNumber: d.order.roPoNumber,
        channel: d.order.channel,
        warehouseName: d.order.warehouseName,
        orderStatus: d.order.status,
        lrNumber: lrNumberOf(d.order),
        slot: slotKey,
        slotLabel: DOCUMENT_SLOTS.find((s) => s.slot === slotKey)?.label || d.docType,
        fileName: d.fileName,
        fileSize: d.fileSize,
        uploadedAt: d.createdAt.toISOString(),
        uploadedByName: d.uploadedByName,
        viewUrl: base,
        downloadUrl: `${base}?download=1`,
      });
    }

    const body: VaultListResponse = {
      documents,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("[vault] list failed:", error);
    return NextResponse.json({ error: "Failed to load the Docs Vault" }, { status: 500 });
  }
}
