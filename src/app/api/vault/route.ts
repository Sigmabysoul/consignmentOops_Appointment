import { NextRequest, NextResponse } from "next/server";
import { getSessionToken, getSessionUser } from "@/lib/auth";
import { buildDocsVault } from "@/lib/server/docs-vault-tree";
import { fetchMainAppDiskFiles } from "@/lib/server/main-app-vault";

export const dynamic = "force-dynamic";

/**
 * GET /api/vault — the Documents & RO Vault shared with the main app: every document in the shared
 * database plus the files kept only on the main app's disk, on the user's platforms. Read-only.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    const disk = await fetchMainAppDiskFiles(getSessionToken(req));
    const vault = await buildDocsVault(user, disk.files);
    return NextResponse.json({ ...vault, mainAppReachable: disk.ok });
  } catch (error) {
    console.error("[vault] load failed:", error);
    return NextResponse.json({ error: "Failed to load the vault" }, { status: 500 });
  }
}
