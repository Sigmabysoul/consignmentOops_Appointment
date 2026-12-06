import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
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

/**
 * GET /api/vault/:docId[?download=1] — opens (or downloads) one Docs Vault document.
 * Only logistics document kinds, only on orders of the user's platforms.
 * Files stored in the shared DB are served here; files kept on the main app's disk are opened there.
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
      blob: { select: { data: true } },
      order: { select: { channel: true, isDeleted: true } },
    },
  });
  if (!doc || !doc.order || doc.order.isDeleted || !isVaultDocType(doc.docType) || !canSeeOrder(user, doc.order.channel)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const download = req.nextUrl.searchParams.get("download") === "1";
  const name = safeFileName(doc.fileName);

  if (doc.blob) {
    const type = INLINE_TYPES[fileExtension(doc.fileName)];
    return new NextResponse(new Uint8Array(doc.blob.data), {
      headers: {
        "Content-Type": type || "application/octet-stream",
        "Content-Disposition": `${download || !type ? "attachment" : "inline"}; filename="${name}"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Not in the shared DB: the file lives in the main app's vault
  if (/^https?:\/\//i.test(doc.fileUrl)) return NextResponse.redirect(doc.fileUrl);
  if (doc.fileUrl.startsWith("/")) return NextResponse.redirect(`${consignmentAppUrl()}${doc.fileUrl}`);
  return new NextResponse("Not Found", { status: 404 });
}
