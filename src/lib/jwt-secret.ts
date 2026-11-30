/**
 * Session-signing secret. Edge-runtime safe (no Node imports) so middleware.ts and auth.ts share it.
 */

// Same rule as consignment/src/lib/jwt-secret.ts: both apps sign sessions with JWT_SECRET
// (a consignment_session cookie is accepted here), and published values are refused in production.
const DEV_ONLY_FALLBACK_SECRET = "dev-only-consignment-secret-not-for-production-use";
const KNOWN_PUBLIC_SECRETS = new Set([
  DEV_ONLY_FALLBACK_SECRET,
  "consignment-operations-secret-key-32-chars-minimum",
  "consignment-appointment-secret-key-32-chars-minimum",
  "consignment_super_secret_jwt_key_2026_production_safe_token",
]);

export function resolveJwtSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = env.JWT_SECRET || env.AUTH_SECRET;
  const isProd = env.NODE_ENV === "production";
  if (!secret) {
    if (isProd) throw new Error("CRITICAL SECURITY ERROR: JWT_SECRET must be set in production.");
    return DEV_ONLY_FALLBACK_SECRET;
  }
  if (isProd && (secret.length < 32 || secret.includes("CHANGE_ME") || KNOWN_PUBLIC_SECRETS.has(secret))) {
    throw new Error(
      "CRITICAL SECURITY ERROR: JWT_SECRET must be at least 32 characters and not a published example value."
    );
  }
  return secret;
}
