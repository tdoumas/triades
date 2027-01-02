// Family authentication for the game.
//
// Deploy with JWT verification disabled (verify_jwt = false): several
// actions run before a session exists, so this function performs its own
// checks. Parent-only actions validate the caller's Bearer token against
// the Auth API and require a profile with role "parent".
//
// Model: a family is identified by a human-readable code (shown once,
// stored only as an HMAC hash). Each profile has a synthetic auth user
// "<profile-uuid>@triades.example.com" whose password is derived with
// HMAC-SHA256 from the internal pepper, family id, profile id and the
// profile PIN, so PINs themselves are never stored anywhere.
//
// Environment (provided by the platform): SUPABASE_URL plus either the
// new SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS dictionaries or the
// legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY. The secret key is
// used only here, server-side, and is never returned to clients.
//
// Every response is JSON: { ok: true, data } on success and
// { ok: false, error: { code, message } } on failure, with Greek
// user-facing messages.
//
// Deploy note: this function consists of index.ts AND logic.ts (pure
// helpers, unit-tested with vitest); upload both. logic.test.ts must
// not be deployed.

import {
  clientIpFromHeaders,
  FAMILY_CREATION_WINDOW_SECONDS,
  isMissingRpcError,
  RATE_MAX_FAMILY_CREATIONS_PER_IP_HOUR,
  RATE_MAX_IDENTIFIER_FAILURES,
  RATE_MAX_IP_FAILURES,
  RATE_WINDOW_SECONDS,
  rateLimitExceeded,
} from "./logic.ts";

const AVATARS = [
  "🙂", "😀", "🦊", "🐼", "🦁", "🐸", "🦉", "🐢",
  "🚀", "⭐", "🌈", "⚽", "🎨", "🎵", "🍀", "🔥",
] as const;

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const MAX_PROFILES_PER_FAMILY = 12;
// Rate-limit constants live in logic.ts so tests pin the same values.

type JsonRecord = Record<string, unknown>;

interface Env {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

interface ProfileRow {
  id: string;
  family_id: string;
  auth_user_id: string;
  role: "parent" | "child";
  display_name: string;
  avatar: string;
  created_at: string;
  updated_at: string;
}

interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: string;
}

class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

class UpstreamError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`upstream request failed with status ${status}`);
    this.status = status;
    this.body = body;
  }
  get pgCode(): string | null {
    if (this.body && typeof this.body === "object") {
      const code = (this.body as JsonRecord).code;
      if (typeof code === "string") return code;
    }
    return null;
  }
}

function readEnv(): Env {
  const deno = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno;
  const get = (name: string): string | undefined => deno?.env.get(name);
  const required = (value: string | undefined): string => {
    if (!value) {
      throw new ApiError(500, "server_misconfigured", "Ο διακομιστής δεν είναι ρυθμισμένος σωστά.");
    }
    return value;
  };
  // New-style keys arrive as JSON dictionaries keyed by key name; legacy
  // projects only have the plain anon/service_role variables.
  const fromDictionary = (name: string): string | undefined => {
    const raw = get(name);
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const value = parsed.default ?? Object.values(parsed)[0];
      return typeof value === "string" && value ? value : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    url: required(get("SUPABASE_URL")).replace(/\/+$/, ""),
    anonKey: required(fromDictionary("SUPABASE_PUBLISHABLE_KEYS") ?? get("SUPABASE_ANON_KEY")),
    serviceRoleKey: required(
      fromDictionary("SUPABASE_SECRET_KEYS") ?? get("SUPABASE_SERVICE_ROLE_KEY"),
    ),
  };
}

// ---------------------------------------------------------------------------
// CORS: the published site plus local development on any port.
// ---------------------------------------------------------------------------

function allowedOrigin(req: Request): string | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  if (origin === "https://tdoumas.github.io") return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = allowedOrigin(req);
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] =
      "authorization, x-client-info, apikey, content-type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function jsonResponse(req: Request, status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(req) },
  });
}

function ok(req: Request, data: unknown): Response {
  return jsonResponse(req, 200, { ok: true, data });
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "invalid_body", "Μη έγκυρο αίτημα.");
  }
  return value as JsonRecord;
}

function validateDisplayName(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError(400, "invalid_name", "Δώσε ένα όνομα από 1 έως 24 χαρακτήρες.");
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 1 || [...name].length > 24 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ApiError(400, "invalid_name", "Δώσε ένα όνομα από 1 έως 24 χαρακτήρες.");
  }
  return name;
}

function validateAvatar(value: unknown): string {
  if (value === undefined || value === null || value === "") return AVATARS[0];
  if (typeof value !== "string" || !(AVATARS as readonly string[]).includes(value)) {
    throw new ApiError(400, "invalid_avatar", "Διάλεξε ένα από τα διαθέσιμα εικονίδια.");
  }
  return value;
}

function validatePin(value: unknown, digits: number): string {
  if (typeof value !== "string" || !new RegExp(`^\\d{${digits}}$`).test(value)) {
    throw new ApiError(400, "invalid_pin", `Το PIN πρέπει να έχει ${digits} ψηφία.`);
  }
  return value;
}

function validateUuid(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new ApiError(400, "invalid_id", `Μη έγκυρο αναγνωριστικό (${field}).`);
  }
  return value.toLowerCase();
}

/** Uppercase and strip spaces/hyphens so users can type the code loosely. */
function normalizeFamilyCode(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError(400, "invalid_family_code", "Μη έγκυρος κωδικός οικογένειας.");
  }
  const normalized = value.toUpperCase().replace(/[\s-]/g, "");
  if (!new RegExp(`^[${CODE_ALPHABET}]{12}$`).test(normalized)) {
    throw new ApiError(400, "invalid_family_code", "Μη έγκυρος κωδικός οικογένειας.");
  }
  return normalized;
}

function formatFamilyCode(normalized: string): string {
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}`;
}

function generateFamilyCode(): string {
  let code = "";
  while (code.length < 12) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (code.length >= 12) break;
      if (byte >= 248) continue; // rejection sampling: 248 = 8 * 31
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return code;
}

// ---------------------------------------------------------------------------
// Crypto: everything is HMAC-SHA256 keyed with the internal pepper.
// ---------------------------------------------------------------------------

async function hmacHex(pepper: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message),
  );
  return [...new Uint8Array(signature)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function familyCodeHash(pepper: string, normalizedCode: string): Promise<string> {
  return hmacHex(pepper, `family-code:v1:${normalizedCode}`);
}

async function derivedPassword(
  pepper: string,
  familyId: string,
  profileId: string,
  pin: string,
): Promise<string> {
  const hex = await hmacHex(
    pepper,
    `auth-password:v1:${familyId}:${profileId}:${pin}`,
  );
  // 71 characters: long, and inside the 72-byte bcrypt input limit.
  return `Triades!${hex}`;
}

// ---------------------------------------------------------------------------
// REST access (PostgREST + Auth) with the service role. No SDK imports.
// ---------------------------------------------------------------------------

async function fetchJson(
  url: string,
  init: RequestInit,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: res.status, body };
}

function serviceHeaders(env: Env, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: env.serviceRoleKey,
    "Content-Type": "application/json",
    ...extra,
  };
  // Legacy service_role keys are JWTs and also go in Authorization;
  // sb_secret keys must only be sent as apikey.
  if (!env.serviceRoleKey.startsWith("sb_")) {
    headers.Authorization = `Bearer ${env.serviceRoleKey}`;
  }
  return headers;
}

async function pgSelect<T>(env: Env, path: string): Promise<T[]> {
  const { status, body } = await fetchJson(`${env.url}/rest/v1/${path}`, {
    method: "GET",
    headers: serviceHeaders(env),
  });
  if (status < 200 || status >= 300 || !Array.isArray(body)) {
    throw new UpstreamError(status, body);
  }
  return body as T[];
}

async function pgInsert<T>(env: Env, table: string, row: JsonRecord): Promise<T> {
  const { status, body } = await fetchJson(`${env.url}/rest/v1/${table}`, {
    method: "POST",
    headers: serviceHeaders(env, { Prefer: "return=representation" }),
    body: JSON.stringify(row),
  });
  if (status < 200 || status >= 300 || !Array.isArray(body) || body.length === 0) {
    throw new UpstreamError(status, body);
  }
  return body[0] as T;
}

async function pgUpdate<T>(
  env: Env,
  table: string,
  filter: string,
  patch: JsonRecord,
): Promise<T[]> {
  const { status, body } = await fetchJson(
    `${env.url}/rest/v1/${table}?${filter}`,
    {
      method: "PATCH",
      headers: serviceHeaders(env, { Prefer: "return=representation" }),
      body: JSON.stringify(patch),
    },
  );
  if (status < 200 || status >= 300 || !Array.isArray(body)) {
    throw new UpstreamError(status, body);
  }
  return body as T[];
}

async function pgDelete(env: Env, table: string, filter: string): Promise<void> {
  const { status, body } = await fetchJson(
    `${env.url}/rest/v1/${table}?${filter}`,
    { method: "DELETE", headers: serviceHeaders(env) },
  );
  if (status < 200 || status >= 300) throw new UpstreamError(status, body);
}

const eq = (column: string, value: string): string =>
  `${column}=eq.${encodeURIComponent(value)}`;

async function readPepper(env: Env): Promise<string> {
  const rows = await pgSelect<{ pepper: string }>(
    env,
    "internal_secrets?id=eq.1&select=pepper",
  );
  if (rows.length === 0 || !rows[0].pepper) {
    throw new ApiError(500, "server_misconfigured", "Ο διακομιστής δεν είναι ρυθμισμένος σωστά.");
  }
  return rows[0].pepper;
}

function syntheticEmail(profileId: string): string {
  return `${profileId}@triades.example.com`;
}

async function authAdminCreateUser(
  env: Env,
  profileId: string,
  familyId: string,
  role: string,
  password: string,
): Promise<string> {
  const { status, body } = await fetchJson(`${env.url}/auth/v1/admin/users`, {
    method: "POST",
    headers: serviceHeaders(env),
    body: JSON.stringify({
      email: syntheticEmail(profileId),
      password,
      email_confirm: true,
      user_metadata: { profile_id: profileId, family_id: familyId, role },
    }),
  });
  const id = (body as JsonRecord | null)?.id;
  if (status < 200 || status >= 300 || typeof id !== "string") {
    throw new UpstreamError(status, body);
  }
  return id;
}

async function authAdminUpdatePassword(
  env: Env,
  authUserId: string,
  password: string,
): Promise<void> {
  const { status, body } = await fetchJson(
    `${env.url}/auth/v1/admin/users/${authUserId}`,
    {
      method: "PUT",
      headers: serviceHeaders(env),
      body: JSON.stringify({ password }),
    },
  );
  if (status < 200 || status >= 300) throw new UpstreamError(status, body);
}

async function authAdminDeleteUser(env: Env, authUserId: string): Promise<void> {
  const { status, body } = await fetchJson(
    `${env.url}/auth/v1/admin/users/${authUserId}`,
    { method: "DELETE", headers: serviceHeaders(env) },
  );
  if (status < 200 || status >= 300) throw new UpstreamError(status, body);
}

/** Password grant for a synthetic profile user; null on bad credentials. */
async function authPasswordGrant(
  env: Env,
  profileId: string,
  password: string,
): Promise<Session | null> {
  const { status, body } = await fetchJson(
    `${env.url}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: { apikey: env.anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: syntheticEmail(profileId), password }),
    },
  );
  if (status === 400 || status === 401) return null;
  const session = body as Partial<Session> | null;
  if (
    status < 200 || status >= 300 || !session ||
    typeof session.access_token !== "string" ||
    typeof session.refresh_token !== "string"
  ) {
    throw new UpstreamError(status, body);
  }
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in ?? 3600,
    expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
    token_type: session.token_type ?? "bearer",
  };
}

async function authGetUserId(env: Env, accessToken: string): Promise<string | null> {
  const { status, body } = await fetchJson(`${env.url}/auth/v1/user`, {
    method: "GET",
    headers: { apikey: env.anonKey, Authorization: `Bearer ${accessToken}` },
  });
  if (status === 401 || status === 403) return null;
  const id = (body as JsonRecord | null)?.id;
  if (status < 200 || status >= 300 || typeof id !== "string") {
    throw new UpstreamError(status, body);
  }
  return id;
}

// ---------------------------------------------------------------------------
// Rate limiting on hashed identifiers, recorded in login_attempts.
//
// Primary path (migration 20270102230000 applied): auth_rate_limit_begin
// counts and inserts a pending reservation atomically under advisory
// locks, so concurrent attempts cannot all slip past the count check;
// auth_rate_limit_finish settles the reservation once the outcome is
// known. A pending reservation counts as a failure until settled, so
// in-flight attempts consume limit slots.
//
// Fallback path (RPC missing/erroring, e.g. this function deployed
// before the migration): the previous count-then-record behaviour.
// That path still enforces the same limits and messages; it is only
// racy under concurrency, never permissive beyond the old behaviour.
// ---------------------------------------------------------------------------

function clientIp(req: Request): string {
  // cf-connecting-ip (set/overwritten by the Cloudflare edge in front
  // of Supabase) first, then x-real-ip, and only lastly the first
  // x-forwarded-for element, which a client can spoof because proxies
  // append to that header. See logic.ts.
  return clientIpFromHeaders((name) => req.headers.get(name));
}

interface AttemptContext {
  identifierHash: string;
  ipHash: string;
}

async function attemptContext(
  pepper: string,
  req: Request,
  identifier: string,
): Promise<AttemptContext> {
  return {
    identifierHash: await hmacHex(pepper, `login-attempt:v1:${identifier}`),
    ipHash: await hmacHex(pepper, `login-attempt:v1:ip:${clientIp(req)}`),
  };
}

interface RateLimitOptions {
  maxIdentifier: number;
  /** 0 skips the IP scope (family creation limits per IP via its identifier). */
  maxIp: number;
  windowSeconds: number;
  /** Count successes too, not only failures (family creation). */
  countSuccess: boolean;
  /** Greek 429 message, preserved per flow. */
  message: string;
}

interface RateReservation {
  /** login_attempts.id of the pending row; null on the fallback path. */
  attemptId: number | null;
  ctx: AttemptContext;
  action: string;
  finished: boolean;
}

const LOGIN_RATE_LIMIT: RateLimitOptions = {
  maxIdentifier: RATE_MAX_IDENTIFIER_FAILURES,
  maxIp: RATE_MAX_IP_FAILURES,
  windowSeconds: RATE_WINDOW_SECONDS,
  countSuccess: false,
  message: "Πολλές αποτυχημένες προσπάθειες. Δοκίμασε ξανά σε λίγα λεπτά.",
};

async function pgRpc(
  env: Env,
  name: string,
  args: JsonRecord,
): Promise<{ status: number; body: unknown }> {
  return fetchJson(`${env.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: serviceHeaders(env),
    body: JSON.stringify(args),
  });
}

async function countAttempts(
  env: Env,
  filter: string,
  windowSeconds: number,
  limit: number,
): Promise<number> {
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();
  const rows = await pgSelect<{ id: number }>(
    env,
    `login_attempts?select=id&${filter}` +
      `&created_at=gte.${encodeURIComponent(since)}&limit=${limit}`,
  );
  return rows.length;
}

/** Fallback limit check: count rows, exactly as before reservations. */
async function assertNotRateLimitedLegacy(
  env: Env,
  ctx: AttemptContext,
  options: RateLimitOptions,
): Promise<void> {
  const identifierFilter = options.countSuccess
    ? eq("identifier_hash", ctx.identifierHash)
    : `${eq("identifier_hash", ctx.identifierHash)}&success=eq.false`;
  const [byIdentifier, byIp] = await Promise.all([
    countAttempts(
      env,
      identifierFilter,
      options.windowSeconds,
      options.maxIdentifier + 1,
    ),
    options.maxIp > 0
      ? countAttempts(
          env,
          `${eq("ip_hash", ctx.ipHash)}&success=eq.false`,
          options.windowSeconds,
          options.maxIp + 1,
        )
      : Promise.resolve(0),
  ]);
  if (
    rateLimitExceeded(byIdentifier, byIp, options.maxIdentifier, options.maxIp)
  ) {
    throw new ApiError(429, "rate_limited", options.message);
  }
}

async function recordAttempt(
  env: Env,
  ctx: AttemptContext,
  action: string,
  success: boolean,
): Promise<void> {
  try {
    await pgInsert(env, "login_attempts", {
      identifier_hash: ctx.identifierHash,
      ip_hash: ctx.ipHash,
      action,
      success,
    });
  } catch (err) {
    // Rate-limit bookkeeping must not break the actual request.
    console.error("failed to record login attempt", err);
  }
}

/**
 * Reserve one attempt slot, or throw 429 rate_limited. Uses the atomic
 * reservation RPC when available; on a missing RPC (migration not yet
 * applied) or any other RPC error it logs and falls back to the legacy
 * count check, so deploy order cannot break sign-in. A failed begin
 * inserted nothing (the RPC is one transaction), so falling back
 * cannot double-count.
 */
async function beginAttempt(
  env: Env,
  ctx: AttemptContext,
  action: string,
  options: RateLimitOptions,
): Promise<RateReservation> {
  try {
    const { status, body } = await pgRpc(env, "auth_rate_limit_begin", {
      p_identifier_hash: ctx.identifierHash,
      p_ip_hash: ctx.ipHash,
      p_action: action,
      p_max_identifier: options.maxIdentifier,
      p_max_ip: options.maxIp,
      p_window_seconds: options.windowSeconds,
      p_count_success: options.countSuccess,
    });
    if (status >= 200 && status < 300 && body && typeof body === "object") {
      const result = body as JsonRecord;
      if (result.allowed === true && typeof result.attempt_id === "number") {
        return { attemptId: result.attempt_id, ctx, action, finished: false };
      }
      if (result.allowed === false) {
        throw new ApiError(429, "rate_limited", options.message);
      }
      throw new UpstreamError(status, body);
    }
    if (!isMissingRpcError(status, body)) {
      console.error(
        "auth_rate_limit_begin failed, falling back to count check",
        new UpstreamError(status, body),
      );
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(
      "auth_rate_limit_begin unavailable, falling back to count check",
      err,
    );
  }
  await assertNotRateLimitedLegacy(env, ctx, options);
  return { attemptId: null, ctx, action, finished: false };
}

/**
 * Settle a reservation with its outcome. Idempotent per reservation
 * object, so error paths can call it unconditionally. Best-effort: a
 * failed finish leaves the row pending, where it counts as a failure
 * until it ages out of the window — logged, never fatal.
 */
async function finishAttempt(
  env: Env,
  reservation: RateReservation,
  success: boolean,
): Promise<void> {
  if (reservation.finished) return;
  reservation.finished = true;
  if (reservation.attemptId === null) {
    await recordAttempt(env, reservation.ctx, reservation.action, success);
    return;
  }
  try {
    const { status, body } = await pgRpc(env, "auth_rate_limit_finish", {
      p_attempt_id: reservation.attemptId,
      p_success: success,
    });
    if (status < 200 || status >= 300) {
      console.error(
        "failed to finish login attempt reservation",
        new UpstreamError(status, body),
      );
    }
  } catch (err) {
    console.error("failed to finish login attempt reservation", err);
  }
}

// ---------------------------------------------------------------------------
// Shared lookups and response shapes
// ---------------------------------------------------------------------------

const PROFILE_COLUMNS =
  "id,family_id,auth_user_id,role,display_name,avatar,created_at,updated_at";

function publicProfile(profile: ProfileRow): JsonRecord {
  return {
    id: profile.id,
    family_id: profile.family_id,
    role: profile.role,
    display_name: profile.display_name,
    avatar: profile.avatar,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
  };
}

async function findFamilyByCode(
  env: Env,
  pepper: string,
  normalizedCode: string,
): Promise<{ id: string; created_at: string } | null> {
  const hash = await familyCodeHash(pepper, normalizedCode);
  const rows = await pgSelect<{ id: string; created_at: string }>(
    env,
    `families?select=id,created_at&${eq("family_code_hash", hash)}&limit=1`,
  );
  return rows[0] ?? null;
}

async function insertProfile(
  env: Env,
  profile: {
    id: string;
    familyId: string;
    authUserId: string;
    role: "parent" | "child";
    displayName: string;
    avatar: string;
  },
): Promise<ProfileRow> {
  const row = await pgInsert<ProfileRow>(env, "profiles", {
    id: profile.id,
    family_id: profile.familyId,
    auth_user_id: profile.authUserId,
    role: profile.role,
    display_name: profile.displayName,
    avatar: profile.avatar,
  });
  // No progress row yet: the client creates it on first sign-in, which
  // lets it distinguish a brand-new profile (upload local guest progress
  // and settings) from one that already has cloud progress.
  return row;
}

/** Validates the Bearer token and requires a parent profile. */
async function requireParent(req: Request, env: Env): Promise<ProfileRow> {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) {
    throw new ApiError(401, "unauthorized", "Χρειάζεται σύνδεση γονέα για αυτή την ενέργεια.");
  }
  const authUserId = await authGetUserId(env, match[1].trim());
  if (!authUserId) {
    throw new ApiError(401, "unauthorized", "Η σύνδεση έληξε. Συνδέσου ξανά.");
  }
  const rows = await pgSelect<ProfileRow>(
    env,
    `profiles?select=${PROFILE_COLUMNS}&${eq("auth_user_id", authUserId)}&limit=1`,
  );
  const profile = rows[0];
  if (!profile) {
    throw new ApiError(401, "unauthorized", "Δεν βρέθηκε προφίλ για αυτή τη σύνδεση.");
  }
  if (profile.role !== "parent") {
    throw new ApiError(403, "parent_only", "Αυτή η ενέργεια γίνεται μόνο από γονέα.");
  }
  return profile;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function createFamily(
  req: Request,
  env: Env,
  pepper: string,
  body: JsonRecord,
): Promise<unknown> {
  const displayName = validateDisplayName(body.display_name);
  const avatar = validateAvatar(body.avatar);
  const pin = validatePin(body.pin, 6);

  // Family creations use the same reservation model with a per-IP
  // identifier, a 1-hour window and countSuccess: every creation
  // (successful or not) counts toward the 10/hour cap, including ones
  // still in flight. The IP scope is skipped because the identifier
  // already encodes the IP and unrelated login failures from the same
  // IP must not block creation. (The legacy fallback counts the same
  // identifier rows, which is the same set the old ip+action count
  // saw, since this identifier is only used for creations.)
  const ctx = await attemptContext(pepper, req, `create-family:${clientIp(req)}`);
  const reservation = await beginAttempt(env, ctx, "create_family", {
    maxIdentifier: RATE_MAX_FAMILY_CREATIONS_PER_IP_HOUR,
    maxIp: 0,
    windowSeconds: FAMILY_CREATION_WINDOW_SECONDS,
    countSuccess: true,
    message: "Πολλές δημιουργίες οικογένειας. Δοκίμασε ξανά αργότερα.",
  });

  const familyId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  let familyCreated = false;
  let authUserId: string | null = null;
  let normalizedCode = "";

  try {
    // Insert the family, regenerating the code on the (unlikely) hash clash.
    for (let attempt = 0; attempt < 5 && !familyCreated; attempt++) {
      normalizedCode = generateFamilyCode();
      try {
        await pgInsert(env, "families", {
          id: familyId,
          family_code_hash: await familyCodeHash(pepper, normalizedCode),
        });
        familyCreated = true;
      } catch (err) {
        if (err instanceof UpstreamError && err.pgCode === "23505" && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    const password = await derivedPassword(pepper, familyId, profileId, pin);
    authUserId = await authAdminCreateUser(env, profileId, familyId, "parent", password);
    const profile = await insertProfile(env, {
      id: profileId,
      familyId,
      authUserId,
      role: "parent",
      displayName,
      avatar,
    });
    const session = await authPasswordGrant(env, profileId, password);
    if (!session) {
      throw new ApiError(500, "session_failed", "Δεν ήταν δυνατή η σύνδεση. Δοκίμασε ξανά.");
    }

    await finishAttempt(env, reservation, true);
    return {
      // Shown once; only its hash is stored. Losing it means a parent
      // must regenerate it from a signed-in device.
      family_code: formatFamilyCode(normalizedCode),
      family: { id: familyId },
      profile: publicProfile(profile),
      session,
    };
  } catch (err) {
    // Roll back partial state so a retry starts clean.
    if (authUserId) {
      await authAdminDeleteUser(env, authUserId).catch(() => undefined);
    }
    if (familyCreated) {
      // Cascades to profiles/progress.
      await pgDelete(env, "families", eq("id", familyId)).catch(() => undefined);
    }
    await finishAttempt(env, reservation, false);
    throw err;
  }
}

async function listProfiles(
  req: Request,
  env: Env,
  pepper: string,
  body: JsonRecord,
): Promise<unknown> {
  const normalizedCode = normalizeFamilyCode(body.family_code);
  const ctx = await attemptContext(pepper, req, `family-code:${normalizedCode}`);
  const reservation = await beginAttempt(
    env,
    ctx,
    "list_profiles",
    LOGIN_RATE_LIMIT,
  );

  try {
    const family = await findFamilyByCode(env, pepper, normalizedCode);
    if (!family) {
      await finishAttempt(env, reservation, false);
      throw new ApiError(401, "invalid_family_code", "Λάθος κωδικός οικογένειας.");
    }
    await finishAttempt(env, reservation, true);

    const profiles = await pgSelect<ProfileRow>(
      env,
      `profiles?select=${PROFILE_COLUMNS}&${eq("family_id", family.id)}` +
        "&order=created_at.asc",
    );
    return {
      family: { id: family.id },
      profiles: profiles.map(publicProfile),
    };
  } catch (err) {
    // No-op if already settled above; otherwise the reservation must
    // not stay pending just because an upstream call failed.
    await finishAttempt(env, reservation, false);
    throw err;
  }
}

async function login(
  req: Request,
  env: Env,
  pepper: string,
  body: JsonRecord,
): Promise<unknown> {
  const normalizedCode = normalizeFamilyCode(body.family_code);
  const profileId = validateUuid(body.profile_id, "profile_id");
  if (typeof body.pin !== "string" || !/^\d{4,6}$/.test(body.pin)) {
    throw new ApiError(400, "invalid_pin", "Το PIN πρέπει να έχει 4 ή 6 ψηφία.");
  }
  const pin = body.pin;

  const ctx = await attemptContext(
    pepper,
    req,
    `login:${normalizedCode}:${profileId}`,
  );
  const reservation = await beginAttempt(env, ctx, "login", LOGIN_RATE_LIMIT);

  // One generic error for every failure mode, so the response never
  // reveals whether the family code or the profile exists.
  const invalid = new ApiError(
    401,
    "invalid_credentials",
    "Λάθος κωδικός οικογένειας, προφίλ ή PIN.",
  );

  try {
    const family = await findFamilyByCode(env, pepper, normalizedCode);
    if (!family) {
      await finishAttempt(env, reservation, false);
      throw invalid;
    }
    const profiles = await pgSelect<ProfileRow>(
      env,
      `profiles?select=${PROFILE_COLUMNS}&${eq("id", profileId)}` +
        `&${eq("family_id", family.id)}&limit=1`,
    );
    const profile = profiles[0];
    if (!profile) {
      await finishAttempt(env, reservation, false);
      throw invalid;
    }

    const password = await derivedPassword(pepper, family.id, profile.id, pin);
    const session = await authPasswordGrant(env, profile.id, password);
    if (!session) {
      await finishAttempt(env, reservation, false);
      throw invalid;
    }
    await finishAttempt(env, reservation, true);

    return {
      family: { id: family.id },
      profile: publicProfile(profile),
      session,
    };
  } catch (err) {
    // No-op if already settled above; an upstream failure also counts
    // as a failed attempt rather than leaving the reservation pending.
    await finishAttempt(env, reservation, false);
    throw err;
  }
}

async function createProfile(
  req: Request,
  env: Env,
  pepper: string,
  body: JsonRecord,
): Promise<unknown> {
  const parent = await requireParent(req, env);
  const displayName = validateDisplayName(body.display_name);
  const avatar = validateAvatar(body.avatar);
  const role = body.role === undefined ? "child" : body.role;
  if (role !== "child" && role !== "parent") {
    throw new ApiError(400, "invalid_role", "Μη έγκυρος ρόλος προφίλ.");
  }
  const pin = validatePin(body.pin, role === "parent" ? 6 : 4);

  const existing = await pgSelect<{ id: string }>(
    env,
    `profiles?select=id&${eq("family_id", parent.family_id)}` +
      `&limit=${MAX_PROFILES_PER_FAMILY + 1}`,
  );
  if (existing.length >= MAX_PROFILES_PER_FAMILY) {
    throw new ApiError(
      400,
      "profile_limit",
      `Η οικογένεια μπορεί να έχει έως ${MAX_PROFILES_PER_FAMILY} προφίλ.`,
    );
  }

  const profileId = crypto.randomUUID();
  const password = await derivedPassword(pepper, parent.family_id, profileId, pin);
  const authUserId = await authAdminCreateUser(
    env,
    profileId,
    parent.family_id,
    role,
    password,
  );
  try {
    const profile = await insertProfile(env, {
      id: profileId,
      familyId: parent.family_id,
      authUserId,
      role,
      displayName,
      avatar,
    });
    return { profile: publicProfile(profile) };
  } catch (err) {
    await authAdminDeleteUser(env, authUserId).catch(() => undefined);
    throw err;
  }
}

async function resetPin(
  req: Request,
  env: Env,
  pepper: string,
  body: JsonRecord,
): Promise<unknown> {
  const parent = await requireParent(req, env);
  const profileId = validateUuid(body.profile_id, "profile_id");

  const rows = await pgSelect<ProfileRow>(
    env,
    `profiles?select=${PROFILE_COLUMNS}&${eq("id", profileId)}` +
      `&${eq("family_id", parent.family_id)}&limit=1`,
  );
  const target = rows[0];
  if (!target) {
    throw new ApiError(404, "profile_not_found", "Δεν βρέθηκε το προφίλ.");
  }
  const pin = validatePin(body.pin, target.role === "parent" ? 6 : 4);
  const password = await derivedPassword(pepper, parent.family_id, target.id, pin);
  await authAdminUpdatePassword(env, target.auth_user_id, password);
  // Revoke the profile's existing sessions so a device signed in with
  // the old PIN cannot keep refreshing forever; it must sign in again
  // with the new PIN. Best-effort: the PIN change itself already
  // succeeded, so a revocation failure (including the RPC not being
  // deployed yet) is logged, not fatal. Note an already-issued access
  // token is a JWT and stays valid until it expires (~1 hour); only
  // refresh is cut off. If a parent resets their OWN PIN this also
  // revokes their current session's refresh token.
  try {
    const { status, body: revokeBody } = await pgRpc(
      env,
      "auth_revoke_user_sessions",
      { p_auth_user_id: target.auth_user_id },
    );
    if (status < 200 || status >= 300) {
      console.error(
        "failed to revoke sessions after PIN reset",
        new UpstreamError(status, revokeBody),
      );
    }
  } catch (err) {
    console.error("failed to revoke sessions after PIN reset", err);
  }
  return { profile_id: target.id, reset: true };
}

async function regenerateFamilyCode(
  req: Request,
  env: Env,
  pepper: string,
): Promise<unknown> {
  const parent = await requireParent(req, env);
  for (let attempt = 0; attempt < 5; attempt++) {
    const normalizedCode = generateFamilyCode();
    try {
      const updated = await pgUpdate<{ id: string }>(
        env,
        "families",
        eq("id", parent.family_id),
        { family_code_hash: await familyCodeHash(pepper, normalizedCode) },
      );
      if (updated.length === 0) {
        throw new ApiError(404, "family_not_found", "Δεν βρέθηκε η οικογένεια.");
      }
      // The previous code stops working immediately. Existing
      // sessions are deliberately NOT revoked: the family code only
      // gates NEW sign-ins on new devices, while devices already
      // signed in are trusted family devices. (Contrast resetPin,
      // where the credential itself changed and sessions are revoked.)
      return {
        family: { id: parent.family_id },
        family_code: formatFamilyCode(normalizedCode),
      };
    } catch (err) {
      if (err instanceof UpstreamError && err.pgCode === "23505" && attempt < 4) {
        continue;
      }
      throw err;
    }
  }
  throw new ApiError(500, "code_generation_failed", "Δεν ήταν δυνατή η δημιουργία νέου κωδικού.");
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    if (req.headers.get("origin") && !allowedOrigin(req)) {
      return jsonResponse(req, 403, {
        ok: false,
        error: { code: "origin_not_allowed", message: "Μη επιτρεπτή προέλευση." },
      });
    }
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse(req, 405, {
      ok: false,
      error: { code: "method_not_allowed", message: "Μη επιτρεπτή μέθοδος." },
    });
  }
  if (req.headers.get("origin") && !allowedOrigin(req)) {
    return jsonResponse(req, 403, {
      ok: false,
      error: { code: "origin_not_allowed", message: "Μη επιτρεπτή προέλευση." },
    });
  }

  const text = await req.text();
  if (text.length > 16384) {
    throw new ApiError(413, "body_too_large", "Το αίτημα είναι πολύ μεγάλο.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "Μη έγκυρο αίτημα.");
  }
  const body = asRecord(parsed);
  const action = body.action;
  if (typeof action !== "string") {
    throw new ApiError(400, "invalid_action", "Λείπει η ενέργεια.");
  }

  const env = readEnv();
  const pepper = await readPepper(env);

  switch (action) {
    case "create_family":
      return ok(req, await createFamily(req, env, pepper, body));
    case "list_profiles":
      return ok(req, await listProfiles(req, env, pepper, body));
    case "login":
      return ok(req, await login(req, env, pepper, body));
    case "create_profile":
      return ok(req, await createProfile(req, env, pepper, body));
    case "reset_pin":
      return ok(req, await resetPin(req, env, pepper, body));
    case "regenerate_family_code":
      return ok(req, await regenerateFamilyCode(req, env, pepper));
    default:
      throw new ApiError(400, "unknown_action", "Άγνωστη ενέργεια.");
  }
}

const denoServe = (
  globalThis as {
    Deno?: { serve: (handler: (req: Request) => Promise<Response>) => void };
  }
).Deno?.serve;

if (!denoServe) {
  throw new Error("This function must run on the Deno edge runtime.");
}

denoServe(async (req: Request): Promise<Response> => {
  try {
    return await handle(req);
  } catch (err) {
    if (err instanceof ApiError) {
      return jsonResponse(req, err.status, {
        ok: false,
        error: { code: err.code, message: err.message },
      });
    }
    // Upstream bodies are logged server-side only; clients get a generic
    // message so internals never leak.
    console.error("family-auth failed", err);
    return jsonResponse(req, 500, {
      ok: false,
      error: { code: "internal_error", message: "Κάτι πήγε στραβά. Δοκίμασε ξανά." },
    });
  }
});
