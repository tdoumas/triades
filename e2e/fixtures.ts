import {
  test as base,
  expect,
  type Page,
  type Route,
} from '@playwright/test';

/**
 * Shared E2E plumbing: a console-error guard plus a full Supabase mock.
 *
 * No test may reach the production Supabase project
 * (bbajavoprtwdswasxgmh.supabase.co). installSupabaseMocks() intercepts
 * every request the page makes: localhost is let through, supabase.co is
 * answered from the mocks below, and anything else is recorded in
 * `unexpected` and aborted, so a new backend call (or a stray external
 * resource) fails the test loudly instead of silently hitting the network.
 * Realtime websockets to supabase.co are likewise recorded and closed;
 * battle join/leave is therefore not covered yet (see e2e/README.md).
 */

// ------------------------------------------------------------------ types

export interface E2eProfile {
  id: string;
  familyId: string;
  displayName: string;
  avatar: string;
  role: 'parent' | 'child';
  authUserId: string;
}

export interface E2eProgress {
  currentLevel: number;
  unlockedLevel: number;
  bestScores: Record<string, number>;
  bestTimesMs: Record<string, number>;
  sound: boolean;
  music: boolean;
  vibration: boolean;
  theme: string;
}

export const FAMILY_ID = 'e2e00000-0000-4000-8000-0000000000f1';
export const FAMILY_CODE = 'E2E0-TEST';

export const PROFILE_A: E2eProfile = {
  id: 'e2e00000-0000-4000-8000-0000000000a1',
  familyId: FAMILY_ID,
  displayName: 'Άλφα',
  avatar: '🦊',
  role: 'child',
  authUserId: 'e2e00000-0000-4000-8000-0000000000a2',
};

export const PROFILE_B: E2eProfile = {
  id: 'e2e00000-0000-4000-8000-0000000000b1',
  familyId: FAMILY_ID,
  displayName: 'Βήτα',
  avatar: '🐼',
  role: 'child',
  authUserId: 'e2e00000-0000-4000-8000-0000000000b2',
};

export function makeProgress(overrides: Partial<E2eProgress> = {}): E2eProgress {
  return {
    currentLevel: 1,
    unlockedLevel: 1,
    bestScores: {},
    bestTimesMs: {},
    // Silent in tests: no audio/music/vibration side effects.
    sound: false,
    music: false,
    vibration: false,
    theme: 'classic',
    ...overrides,
  };
}

/** A `progress` table row as PostgREST would return it. */
export function progressRow(
  profile: E2eProfile,
  progress: E2eProgress,
  version = 1,
): Record<string, unknown> {
  return {
    profile_id: profile.id,
    family_id: profile.familyId,
    current_level: progress.currentLevel,
    unlocked_level: progress.unlockedLevel,
    best_scores: progress.bestScores,
    best_times_ms: progress.bestTimesMs,
    theme: progress.theme,
    sound: progress.sound,
    vibration: progress.vibration,
    necklace: null,
    detective: null,
    version,
    updated_at: new Date().toISOString(),
  };
}

function profileRow(profile: E2eProfile): Record<string, unknown> {
  return {
    id: profile.id,
    family_id: profile.familyId,
    auth_user_id: profile.authUserId,
    role: profile.role,
    display_name: profile.displayName,
    avatar: profile.avatar,
  };
}

// ------------------------------------------------------------- fake session

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Unsigned-but-well-formed JWT; the mocks never verify the signature. */
function fakeJwt(profile: E2eProfile): string {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64Url({ alg: 'HS256', typ: 'JWT' }),
    base64Url({
      sub: profile.authUserId,
      aud: 'authenticated',
      role: 'authenticated',
      iat: now,
      exp: now + 3600,
    }),
    // Must be valid base64url of a plausible length: auth-js decodeJWT
    // rejects anything else before it even looks at the payload.
    Buffer.from('e2e-signature', 'utf8').toString('base64url'),
  ].join('.');
}

function authUser(profile: E2eProfile): Record<string, unknown> {
  return {
    id: profile.authUserId,
    aud: 'authenticated',
    role: 'authenticated',
    email: `e2e-${profile.id}@example.invalid`,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: new Date().toISOString(),
  };
}

function sessionPayload(profile: E2eProfile): Record<string, unknown> {
  return {
    access_token: fakeJwt(profile),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `e2e-refresh-${profile.id}`,
    user: authUser(profile),
  };
}

// ------------------------------------------------------------ local storage

/**
 * Seeds localStorage before any app code runs. Runs again on reload, so
 * only use it for state that is safe to re-apply (the offline test's guest
 * progress is; profile tests never reload).
 */
export async function seedLocalStorage(
  page: Page,
  entries: Record<string, unknown>,
): Promise<void> {
  await page.addInitScript((data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      localStorage.setItem(
        key,
        typeof value === 'string' ? value : JSON.stringify(value),
      );
    }
  }, entries);
}

/** Guest device: progress only, no session. */
export async function seedGuest(
  page: Page,
  progress: E2eProgress = makeProgress(),
): Promise<void> {
  await seedLocalStorage(page, {
    'tile-trio-progress-v1': progress,
    'triades-guest-progress-v1': progress,
  });
}

/**
 * Signed-in device, mirroring what the app itself persists:
 * supabase-js session under its custom storageKey
 * ('triades-supabase-auth', see src/cloud/client.ts), the cached profile,
 * the remembered family code and per-profile progress snapshots.
 */
export async function seedSignedIn(
  page: Page,
  profile: E2eProfile,
  options: {
    snapshot: E2eProgress;
    snapshots?: Record<string, E2eProgress>;
    guest?: E2eProgress;
  },
): Promise<void> {
  await seedLocalStorage(page, {
    'triades-supabase-auth': sessionPayload(profile),
    'triades-profile-cache': profile,
    'triades-family-code': FAMILY_CODE,
    'tile-trio-progress-v1': options.snapshot,
    'triades-progress-by-profile-v1': {
      [profile.id]: options.snapshot,
      ...(options.snapshots ?? {}),
    },
    'triades-guest-progress-v1': options.guest ?? makeProgress(),
    // Guest progress was already claimed on this device, so signing in as
    // another profile must not inherit it.
    'triades-guest-progress-claimed-v1': true,
  });
}

export async function readLocalJson<T>(page: Page, key: string): Promise<T | null> {
  return page.evaluate((storageKey: string) => {
    const raw = localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as unknown) : null;
  }, key) as Promise<T | null>;
}

// -------------------------------------------------------------- supabase mock

export interface ProgressReply {
  /** Artificial latency, to hold a sync open while the test acts. */
  delayMs?: number;
  /**
   * Hold the reply until this promise resolves. Prefer this over a fixed
   * delay when the test must act *before* the sync lands: ordering stays
   * deterministic no matter how slow the machine is.
   */
  waitFor?: Promise<void>;
  /** Row to return, or null for "no cloud row yet". */
  row: Record<string, unknown> | null;
}

export interface SupabaseMockOptions {
  profiles?: E2eProfile[];
  /**
   * Answers GET /rest/v1/progress. `getIndex` is 1-based per profile, so a
   * test can make the login sync fast and the manual sync slow (or the
   * other way round). Default: a fresh level-1 row.
   */
  progress?: (profile: E2eProfile, getIndex: number) => ProgressReply;
}

export interface SupabaseMockState {
  /** Every intercepted supabase.co request, "METHOD /path". */
  requests: string[];
  /** Requests no mock covers (incl. non-Supabase external ones). */
  unexpected: string[];
  /** Realtime websocket URLs that were attempted (and closed). */
  websockets: string[];
  progressGets: Map<string, number>;
  progressWrites: Map<string, number>;
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

async function fulfillJson(
  route: Route,
  status: number,
  body: unknown,
): Promise<void> {
  await route.fulfill({
    status,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function installSupabaseMocks(
  page: Page,
  options: SupabaseMockOptions = {},
): Promise<SupabaseMockState> {
  const profiles = options.profiles ?? [PROFILE_A, PROFILE_B];
  const state: SupabaseMockState = {
    requests: [],
    unexpected: [],
    websockets: [],
    progressGets: new Map(),
    progressWrites: new Map(),
  };
  const byAuthUserId = new Map(profiles.map((p) => [p.authUserId, p]));
  const byId = new Map(profiles.map((p) => [p.id, p]));

  const bump = (map: Map<string, number>, key: string): number => {
    const next = (map.get(key) ?? 0) + 1;
    map.set(key, next);
    return next;
  };

  await page.routeWebSocket(/supabase\.co/, (ws) => {
    state.websockets.push(ws.url());
    void ws.close();
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.protocol === 'data:' ||
      url.protocol === 'blob:'
    ) {
      await route.continue();
      return;
    }

    if (!url.hostname.endsWith('.supabase.co')) {
      state.unexpected.push(`${method} ${url.href}`);
      await route.abort('blockedbyclient');
      return;
    }

    state.requests.push(`${method} ${url.pathname}`);
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }

    const path = url.pathname;

    // --- auth ---------------------------------------------------------
    if (path === '/auth/v1/user' && method === 'GET') {
      const bearer = (request.headers()['authorization'] ?? '').replace(
        /^Bearer\s+/i,
        '',
      );
      let sub = '';
      try {
        sub = JSON.parse(
          Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString('utf8'),
        ).sub as string;
      } catch {
        sub = '';
      }
      const profile = byAuthUserId.get(sub);
      if (profile) await fulfillJson(route, 200, authUser(profile));
      else await fulfillJson(route, 401, { message: 'invalid token' });
      return;
    }
    if (path === '/auth/v1/token' && method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as { refresh_token?: string };
      const profile = profiles.find(
        (p) => body.refresh_token === `e2e-refresh-${p.id}`,
      );
      if (profile) await fulfillJson(route, 200, sessionPayload(profile));
      else await fulfillJson(route, 400, { error: 'invalid_grant' });
      return;
    }
    if (path === '/auth/v1/logout' && method === 'POST') {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }

    // --- family-auth Edge Function ------------------------------------
    if (path === '/functions/v1/family-auth' && method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as {
        action?: string;
        profile_id?: string;
      };
      if (body.action === 'list_profiles') {
        await fulfillJson(route, 200, {
          ok: true,
          data: {
            family: { id: FAMILY_ID },
            profiles: profiles.map(profileRow),
          },
        });
        return;
      }
      if (body.action === 'login') {
        const profile = byId.get(body.profile_id ?? '');
        if (!profile) {
          await fulfillJson(route, 404, {
            ok: false,
            error: { code: 'profile_not_found' },
          });
          return;
        }
        await fulfillJson(route, 200, {
          ok: true,
          data: {
            family: { id: FAMILY_ID },
            profile: profileRow(profile),
            session: sessionPayload(profile),
          },
        });
        return;
      }
      // create_family / create_profile / reset_pin / regenerate_family_code
      // are not exercised by the smoke tests; answer generically so an
      // incidental call does not hang, but record it as unexpected.
      state.unexpected.push(`${method} ${path} action=${body.action ?? '?'}`);
      await fulfillJson(route, 200, { ok: true, data: {} });
      return;
    }

    // --- REST: profiles ------------------------------------------------
    if (path === '/rest/v1/profiles' && method === 'GET') {
      const authUserId = (url.searchParams.get('auth_user_id') ?? '').replace(
        /^eq\./,
        '',
      );
      if (authUserId) {
        const profile = byAuthUserId.get(authUserId);
        if (profile) await fulfillJson(route, 200, profileRow(profile));
        else {
          await fulfillJson(route, 406, {
            code: 'PGRST116',
            message: 'no rows',
          });
        }
        return;
      }
      await fulfillJson(route, 200, profiles.map(profileRow));
      return;
    }

    // --- REST: progress -------------------------------------------------
    if (path === '/rest/v1/progress' && method === 'GET') {
      const profileId = (url.searchParams.get('profile_id') ?? '').replace(
        /^eq\./,
        '',
      );
      const profile = byId.get(profileId) ?? PROFILE_A;
      const getIndex = bump(state.progressGets, profile.id);
      const reply = options.progress
        ? options.progress(profile, getIndex)
        : { row: progressRow(profile, makeProgress()) };
      if (reply.waitFor) await reply.waitFor;
      if (reply.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
      }
      if (reply.row) await fulfillJson(route, 200, reply.row);
      else {
        await fulfillJson(route, 406, {
          code: 'PGRST116',
          message: 'no rows',
        });
      }
      return;
    }
    if (path === '/rest/v1/progress' && (method === 'PATCH' || method === 'POST')) {
      let profileId = (url.searchParams.get('profile_id') ?? '').replace(
        /^eq\./,
        '',
      );
      if (!profileId) {
        const body = (request.postDataJSON() ?? {}) as { profile_id?: string };
        profileId = body.profile_id ?? '';
      }
      bump(state.progressWrites, profileId);
      // Conditional update (.select('profile_id')) expects the matched row
      // back; insert/upsert without select expects an empty body list.
      await fulfillJson(
        route,
        method === 'PATCH' ? 200 : 201,
        method === 'PATCH' ? [{ profile_id: profileId }] : [],
      );
      return;
    }

    // --- REST: score events + the one RPC the home screen calls ---------
    if (path === '/rest/v1/score_events' && method === 'POST') {
      await fulfillJson(route, 201, []);
      return;
    }
    if (path === '/rest/v1/rpc/get_open_family_battles' && method === 'POST') {
      await fulfillJson(route, 200, []);
      return;
    }

    state.unexpected.push(`${method} ${url.href}`);
    await route.abort('blockedbyclient');
  });

  return state;
}

/** Fails when the app talked to anything the mocks do not cover. */
export function expectNoUnexpectedRequests(state: SupabaseMockState): void {
  expect(state.unexpected, 'unexpected external requests').toEqual([]);
  expect(state.websockets, 'unexpected realtime websockets').toEqual([]);
}

// ------------------------------------------------------------- console guard

/**
 * Every test fails on pageerrors and console errors — which includes CSP
 * violations ("Refused to … because it violates the following Content
 * Security Policy directive"), so a CSP regression cannot slip through.
 */
export const test = base.extend<{ consoleGuard: void }>({
  consoleGuard: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => {
        problems.push(`pageerror: ${error.message}`);
      });
      page.on('console', (message) => {
        if (message.type() === 'error') {
          problems.push(`console: ${message.text()}`);
        }
      });
      await use();
      expect(problems, 'page/console errors during test').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
