import { configDefaults, defineConfig } from 'vitest/config';

/**
 * Unit tests only. The Playwright specs under e2e/ also match Vitest's
 * default *.spec.ts include pattern, so they are excluded here; they run
 * via `npm run test:e2e` instead. Everything else keeps Vitest defaults
 * (the app tests need neither the Vite PWA plugin nor a DOM environment).
 */
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});
