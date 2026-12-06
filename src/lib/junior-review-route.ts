/**
 * Wraps an order route whose change cannot be rolled back from the Approvals page (document
 * upload, Mark Delivered, courier booking / pickup / cancel …). After the handler succeeds, a
 * junior logistics manager's action is recorded as "Needs approval". The handler itself, and
 * the response the browser gets, are unchanged; for everyone else the wrapper does nothing.
 */
import type { NextRequest } from "next/server";
import { getSessionUser } from "./auth";
import { isJuniorLogistics } from "./permissions";
import { recordJuniorAction } from "./change-approvals";

type RouteContext = { params: Promise<{ id: string }> };
type Handler = (req: NextRequest, ctx: RouteContext) => Promise<Response>;

export interface ActionDescription {
  label: string;
  detail?: string | null;
}

/**
 * `describe` gets the successful response body (JSON, or null) and returns what the senior sees.
 * Return null to skip recording (e.g. a no-op).
 */
export function withJuniorReview(
  handler: Handler,
  describe: ActionDescription | ((body: any) => ActionDescription | null)
): Handler {
  return async (req, ctx) => {
    const res = await handler(req, ctx);
    if (!res.ok) return res;
    try {
      const user = await getSessionUser(req);
      if (!user || !isJuniorLogistics(user)) return res;
      const { id } = await ctx.params;
      let body: any = null;
      try {
        body = await res.clone().json();
      } catch {
        body = null;
      }
      const desc = typeof describe === "function" ? describe(body) : describe;
      if (desc) await recordJuniorAction(user, id, desc.label, desc.detail ?? null);
    } catch (err: any) {
      console.warn("[ChangeApproval] wrapper failed:", err?.message || err);
    }
    return res;
  };
}
