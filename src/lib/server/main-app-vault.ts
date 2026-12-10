/**
 * The main app's disk-only vault files (no row in the shared database), read with the user's own
 * session from its /api/vault/shared-files, which scopes them to the user's platforms.
 */
import { consignmentAppUrl } from "@/lib/order-documents";
import type { MainAppDiskFile } from "@/lib/server/docs-vault-tree";

export async function fetchMainAppDiskFiles(token: string | null): Promise<{ files: MainAppDiskFile[]; ok: boolean }> {
  if (!token) return { files: [], ok: false };
  try {
    const res = await fetch(`${consignmentAppUrl()}/api/vault/shared-files`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!res.ok) return { files: [], ok: false };
    const body = await res.json();
    return { files: Array.isArray(body?.files) ? body.files : [], ok: true };
  } catch (err) {
    console.warn("[vault] main app files unavailable:", (err as Error)?.message);
    return { files: [], ok: false };
  }
}
