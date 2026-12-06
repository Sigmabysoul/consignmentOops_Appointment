import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { buildDocsVault } from "@/lib/server/docs-vault-tree";

export const dynamic = "force-dynamic";

/**
 * GET /api/vault — the logistics Documents & RO Vault: folder tree + flat list of the logistics
 * document kinds on the user's platforms (see lib/docs-vault.ts). Read-only.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });
    return NextResponse.json(await buildDocsVault(user));
  } catch (error) {
    console.error("[vault] load failed:", error);
    return NextResponse.json({ error: "Failed to load the vault" }, { status: 500 });
  }
}
