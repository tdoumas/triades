import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Public Supabase configuration. The publishable key is safe to ship in a
 * web app: access is enforced by row-level security and the family-auth
 * Edge Function. No secret/service keys ever belong in the frontend.
 * Values can be overridden at build time with VITE_SUPABASE_URL and
 * VITE_SUPABASE_PUBLISHABLE_KEY (see .env.example). Setting either to an
 * empty string disables cloud features and keeps pure guest mode.
 */
const DEFAULT_URL = 'https://bbajavoprtwdswasxgmh.supabase.co';
const DEFAULT_PUBLISHABLE_KEY = 'sb_publishable_9R0mZz_h-_MmsDvLJlfKrg_8pLMHLV4';

function envValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

export const cloudConfig = {
  url: envValue(import.meta.env.VITE_SUPABASE_URL, DEFAULT_URL).replace(/\/+$/, ''),
  publishableKey: envValue(
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    DEFAULT_PUBLISHABLE_KEY,
  ),
};

export function isCloudConfigured(): boolean {
  return cloudConfig.url.length > 0 && cloudConfig.publishableKey.length > 0;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isCloudConfigured()) return null;
  if (!client) {
    client = createClient(cloudConfig.url, cloudConfig.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'triades-supabase-auth',
      },
    });
  }
  return client;
}

export class CloudError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CloudError';
    this.code = code;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  offline: 'Δεν υπάρχει σύνδεση στο διαδίκτυο. Δοκίμασε ξανά όταν συνδεθείς.',
  not_configured: 'Οι λειτουργίες προφίλ δεν είναι διαθέσιμες αυτή τη στιγμή.',
  invalid_pin: 'Λάθος PIN. Δοκίμασε ξανά.',
  wrong_pin: 'Λάθος PIN. Δοκίμασε ξανά.',
  invalid_credentials: 'Λάθος PIN. Δοκίμασε ξανά.',
  family_not_found: 'Δεν βρέθηκε οικογένεια με αυτόν τον κωδικό.',
  invalid_family_code: 'Ο κωδικός οικογένειας δεν φαίνεται σωστός.',
  profile_not_found: 'Δεν βρέθηκε αυτό το προφίλ.',
  rate_limited: 'Πολλές προσπάθειες. Περίμενε λίγο και δοκίμασε ξανά.',
  too_many_attempts: 'Πολλές προσπάθειες. Περίμενε λίγο και δοκίμασε ξανά.',
  unauthorized: 'Η σύνδεσή σου έληξε. Συνδέσου ξανά.',
  forbidden: 'Αυτή η ενέργεια επιτρέπεται μόνο από προφίλ γονέα.',
  parent_required: 'Αυτή η ενέργεια επιτρέπεται μόνο από προφίλ γονέα.',
  validation_error: 'Έλεγξε τα στοιχεία που έγραψες και δοκίμασε ξανά.',
  invalid_name: 'Γράψε ένα όνομα 1–24 χαρακτήρων.',
  invalid_avatar: 'Διάλεξε ένα εικονίδιο.',
  battle_not_found: 'Δεν βρέθηκε μάχη με αυτόν τον κωδικό.',
  battle_full: 'Αυτή η μάχη έχει ήδη τέσσερις παίκτες.',
  battle_finished: 'Αυτή η μάχη έχει τελειώσει.',
  battle_expired: 'Αυτή η μάχη έληξε. Δημιούργησε μια νέα.',
  already_in_battle: 'Είσαι ήδη σε αυτή τη μάχη.',
  server_error: 'Κάτι πήγε στραβά στον διακομιστή. Δοκίμασε ξανά σε λίγο.',
};

/** Greek, user-facing message for any cloud failure. Backend messages are
 * only trusted when they already look Greek; otherwise we map by code. */
export function friendlyError(error: unknown): string {
  if (error instanceof CloudError) return error.message;
  const record =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const code = typeof record.code === 'string' ? record.code : '';
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code] as string;
  const message = typeof record.message === 'string' ? record.message : '';
  if (/failed to fetch|network|load failed/i.test(message)) {
    return ERROR_MESSAGES.offline as string;
  }
  if (/[Ͱ-Ͽἀ-῿]/.test(message)) return message;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return ERROR_MESSAGES.offline as string;
  }
  return 'Κάτι πήγε στραβά. Δοκίμασε ξανά σε λίγο.';
}

export function cloudErrorFrom(code: string, message?: string): CloudError {
  const mapped = ERROR_MESSAGES[code];
  if (mapped) return new CloudError(code, mapped);
  if (message && /[Ͱ-Ͽἀ-῿]/.test(message)) return new CloudError(code, message);
  return new CloudError(code || 'server_error', ERROR_MESSAGES.server_error as string);
}

interface EdgeResponse<T> {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

/**
 * Calls the family-auth Edge Function. The publishable key goes only in
 * the apikey header (sb_publishable keys are not JWTs); parent actions
 * additionally send the signed-in user's JWT as bearer so the function
 * can verify the parent role server-side.
 */
export async function callFamilyAuth<T>(
  action: string,
  body: Record<string, unknown>,
  options: { asUser?: boolean } = {},
): Promise<T> {
  if (!isCloudConfigured()) {
    throw new CloudError('not_configured', ERROR_MESSAGES.not_configured as string);
  }
  let bearer: string | null = null;
  if (options.asUser) {
    const supabase = getSupabase();
    const { data } = supabase
      ? await supabase.auth.getSession()
      : { data: { session: null } };
    if (!data.session) {
      throw new CloudError('unauthorized', ERROR_MESSAGES.unauthorized as string);
    }
    bearer = data.session.access_token;
  }
  let response: Response;
  try {
    response = await fetch(`${cloudConfig.url}/functions/v1/family-auth`, {
      method: 'POST',
      headers: {
        apikey: cloudConfig.publishableKey,
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, ...body }),
    });
  } catch {
    throw new CloudError('offline', ERROR_MESSAGES.offline as string);
  }
  let payload: EdgeResponse<T> | null = null;
  try {
    payload = (await response.json()) as EdgeResponse<T>;
  } catch {
    payload = null;
  }
  if (!payload || payload.ok !== true || payload.data === undefined) {
    const code = payload?.error?.code ?? (response.status === 401 ? 'unauthorized' : 'server_error');
    throw cloudErrorFrom(code, payload?.error?.message);
  }
  return payload.data;
}
