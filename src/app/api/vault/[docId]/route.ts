import { NextRequest, NextResponse } from "next/server";
import { getSessionToken, getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeOrder } from "@/lib/permissions";
import { consignmentAppUrl, fileExtension, safeFileName } from "@/lib/order-documents";
import { isVaultDocType } from "@/lib/docs-vault";

export const dynamic = "force-dynamic";

const INLINE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function fileResponse(bytes: Uint8Array, fileName: string, download: boolean, contentType?: string | null) {
  const cleanName = fileName.replace(/\.gz$/i, "");
  const type = INLINE_TYPES[fileExtension(cleanName)] || contentType || "application/octet-stream";
  const inline = !download && (type === "application/pdf" || type.startsWith("image/"));
  return new NextResponse(bytes as any, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeFileName(cleanName)}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * GET /api/vault/:docId[?download=1] — opens (or downloads) one vault document.
 * Every document kind (one vault with the main app), only on the user's platforms.
 * Files stored in the shared DB are served directly. Files kept on the main app's disk are fetched
 * from the main app with the user's own session (same JWT), so they open here too.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ docId: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!user.isLogisticsAuthorized) return new NextResponse("Forbidden", { status: 403 });

  const { docId } = await params;
  const doc = await db.orderDocument.findUnique({
    where: { id: docId },
    select: {
      docType: true,
      fileName: true,
      fileUrl: true,
      channel: true,
      blob: { select: { data: true } },
      order: { select: { channel: true, isDeleted: true } },
    },
  });
  // Every document kind (shared vault); a file not linked to an order is checked on its own platform
  const platform = doc?.order ? doc.order.channel : doc?.channel;
  if (!doc || doc.order?.isDeleted || !platform || !isVaultDocType(doc.docType) || !canSeeOrder(user, platform)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const download = req.nextUrl.searchParams.get("download") === "1";
  if (doc.blob) return fileResponse(new Uint8Array(doc.blob.data), doc.fileName, download);

  // Only the main app's own file paths (never an arbitrary URL) are fetched on the user's behalf
  if (!doc.fileUrl.startsWith("/") || doc.fileUrl.startsWith("//")) return new NextResponse("Not Found", { status: 404 });
  const token = getSessionToken(req);
  if (!token) return new NextResponse("Unauthorized", { status: 401 });
  try {
    const res = await fetch(`${consignmentAppUrl()}${doc.fileUrl}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
    if (!res.ok) {
      return new NextResponse(res.status === 403 ? "The main app refused this file for your account." : "File not found in the main app vault.", {
        status: res.status === 403 ? 403 : 404,
      });
    }
    return fileResponse(new Uint8Array(await res.arrayBuffer()), doc.fileName, download, res.headers.get("content-type"));
  } catch (err) {
    console.error("[vault] main app file fetch failed:", err);
    return new NextResponse("The main consignment app could not be reached.", { status: 502 });
  }
}
