import { defineConfig } from '@playwright/test';

/**
 * Playwright E2E smoke tests (see e2e/README.md).
 *
 * They run against the production build served by `vite preview`, on a
 * phone-sized Chromium viewport, and they never touch the real Supabase
 * project: every supabase.co request is intercepted and mocked in
 * e2e/fixtures.ts. They are intentionally NOT part of CI yet; e2e/README.md
 * carries the workflow snippet for adding them manually.
 */
export default defineConfig({
  testDir: './e2e',
  // One worker, no retries: deterministic runs, failures stay visible
  // instead of being masked by a lucky second attempt.
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never' }]]
    : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'el-GR',
    timezoneId: 'Europe/Athens',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium-phone',
      use: { browserName: 'chromium' },
    },
  ],
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    // Locally, reuse a preview server that is already running (note: it
    // then serves whatever build it was started with). In CI always build.
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
