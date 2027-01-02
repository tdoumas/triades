# Playwright E2E smoke tests

End-to-end smoke tests against the **production build** (`vite preview`),
on a phone-sized Chromium viewport (390×844, touch, `el-GR`).

## Run locally

```bash
npm ci            # once; @playwright/test is pinned exactly (1.66.1)
npx playwright install chromium   # once, downloads the matching browser
npm run test:e2e
```

`playwright.config.ts` builds the app and starts `vite preview` on
port 4173 itself (`reuseExistingServer` locally, so an already-running
preview is reused as-is — restart it if you need a fresh build).
One worker, no retries: failures stay visible. On failure, a trace and a
screenshot land in `test-results/` (`npx playwright show-trace …`).

The Playwright version is pinned exactly because each release pairs with
one Chromium revision; bumping it means downloading a new browser.

## What is covered

- `smoke.spec.ts` — guest: home lists all 10 games, Τριάδες starts, a tile
  can be picked, 🚪 walks back game → game page → home.
- `smoke.spec.ts` — offline: after the first load, a reload with the
  network off serves home from the service-worker cache and a guest game
  starts.
- `profile-sync.spec.ts` — switching profile while the previous profile's
  sync is still in flight (slow mocked progress GET): the late result
  never lands on the new profile's screen, but is preserved in the old
  profile's local snapshot.
- `profile-sync.spec.ts` — manual «Συγχρονισμός τώρα» during a Τριάδες
  run does not restart the run.

Every test also fails on page errors and console errors, which includes
Content-Security-Policy violations.

**Not covered:** battle join/leave. Battles need the Supabase Realtime
websocket; the mocks record and close any such socket instead of faking
the protocol, so a battle test waits for a deliberate realtime mock.

## Supabase is fully mocked

No test touches the production project. `fixtures.ts` intercepts every
request: localhost passes through, `*.supabase.co` is answered by mocks
(auth user/token/logout, `functions/v1/family-auth` list/login,
`rest/v1/profiles`, `rest/v1/progress` GET/PATCH/POST with version,
`score_events`, `rpc/get_open_family_battles`), realtime websockets are
closed, and anything else is recorded and aborted so new backend calls
fail loudly. Signed-in state is seeded in localStorage exactly as the app
persists it (supabase-js session under `triades-supabase-auth`, cached
profile, family code, per-profile progress snapshots).

## CI: not wired up yet

These tests do **not** run in CI. The existing workflow only runs
`npm test` + build. To add them, create `.github/workflows/e2e.yml`
manually with the content below — the GitHub connector Muse uses cannot
write workflow files, so this step is intentionally left to a human.

```yaml
name: E2E

on:
  push:
  pull_request:

jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e
      - if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: playwright-results
          path: |
            test-results/
            playwright-report/
          retention-days: 7
```

Notes for whoever adds it:

- The HTML report is only produced when `CI` is set (see
  `playwright.config.ts`); traces/screenshots are retained on failure.
- `npm run test:e2e` builds the app itself via the config's `webServer`,
  so no separate build step is needed.
- Vitest excludes `e2e/**` (see `vitest.config.ts`), so `npm test` and
  `npm run test:e2e` stay independent.
