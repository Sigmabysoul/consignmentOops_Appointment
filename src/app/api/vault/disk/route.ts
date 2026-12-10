import { NextRequest, NextResponse } from "next/server";
import { getSessionToken, getSessionUser } from "@/lib/auth";
import { consignmentAppUrl } from "@/lib/order-documents";

export const dynamic = "force-dynamic";

/**
 * GET /api/vault/disk?path=<vault-relative path>[&download=1] — opens a file kept only on the main
 * app's disk vault. Fetched from the main app with the user's own session; the main app checks the
 * path and that the user may see that RO's platform.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!user.isLogisticsAuthorized) return new NextResponse("Forbidden", { status: 403 });
  const rel = req.nextUrl.searchParams.get("path") || "";
  if (!rel || rel.includes("..") || rel.includes("\\") || rel.includes("\0") || rel.startsWith("/")) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const token = getSessionToken(req);
  if (!token) return new NextResponse("Unauthorized", { status: 401 });

  const url = new URL(`${consignmentAppUrl()}/api/vault/shared-files`);
  url.searchParams.set("path", rel);
  if (req.nextUrl.searchParams.get("download") === "1") url.searchParams.set("download", "1");
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
    if (!res.ok) return new NextResponse("File not found in the main app vault.", { status: res.status === 403 ? 403 : 404 });
    const headers = new Headers({ "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" });
    for (const h of ["content-type", "content-disposition"]) {
      const v = res.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new NextResponse(new Uint8Array(await res.arrayBuffer()), { headers });
  } catch (err) {
    console.error("[vault] main app disk file fetch failed:", err);
    return new NextResponse("The main consignment app could not be reached.", { status: 502 });
  }
}
