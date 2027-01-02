// Pure helpers for the family-auth Edge Function, kept in a separate
// module with no Deno/runtime globals so they can be unit-tested with
// vitest (logic.test.ts) while index.ts imports them on the Deno edge
// runtime. Deploy note: BOTH index.ts and this file must be uploaded
// for the function; logic.test.ts must NOT be deployed (it imports
// vitest).

export const RATE_WINDOW_SECONDS = 15 * 60;
export const RATE_MAX_IDENTIFIER_FAILURES = 10;
export const RATE_MAX_IP_FAILURES = 30;
export const RATE_MAX_FAMILY_CREATIONS_PER_IP_HOUR = 10;
export const FAMILY_CREATION_WINDOW_SECONDS = 60 * 60;

/**
 * Best available client IP for rate limiting.
 *
 * Header trust order matters: the Supabase edge sits behind Cloudflare,
 * which sets cf-connecting-ip itself and overwrites any client-supplied
 * value, so it cannot be spoofed by the caller. x-real-ip is likewise
 * set by the immediate proxy when present. x-forwarded-for is only a
 * last resort: proxies APPEND to it, so its first element can be a
 * value the client made up to dodge the per-IP limit (or to frame
 * someone else's IP). Falls back to "unknown", which rate-limits all
 * header-less callers as one bucket.
 */
export function clientIpFromHeaders(
  getHeader: (name: string) => string | null,
): string {
  const cfConnectingIp = getHeader("cf-connecting-ip")?.trim();
  if (cfConnectingIp) return cfConnectingIp;
  const realIp = getHeader("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwardedFor = getHeader("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/**
 * Legacy count-based limit decision (used only when the reservation
 * RPCs are unavailable): the attempt is blocked once failures in the
 * window REACH the maximum. A maxIp of 0/null/undefined skips the IP
 * scope (family creation is limited per IP through its identifier).
 */
export function rateLimitExceeded(
  byIdentifier: number,
  byIp: number,
  maxIdentifier: number,
  maxIp: number | null | undefined,
): "identifier" | "ip" | null {
  if (byIdentifier >= maxIdentifier) return "identifier";
  if (maxIp !== null && maxIp !== undefined && maxIp > 0 && byIp >= maxIp) {
    return "ip";
  }
  return null;
}

/**
 * True when a PostgREST RPC call failed because the function does not
 * exist yet (migration not applied): HTTP 404 with code PGRST202.
 * The message check covers PostgREST versions that omit the code.
 * This is what lets a new Edge Function run safely before the
 * auth-hardening migration is applied.
 */
export function isMissingRpcError(status: number, body: unknown): boolean {
  if (status !== 404) return false;
  if (!body || typeof body !== "object") return false;
  const record = body as Record<string, unknown>;
  if (record.code === "PGRST202") return true;
  return (
    typeof record.message === "string" &&
    record.message.includes("Could not find the function")
  );
}
