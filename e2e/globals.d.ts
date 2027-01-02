/**
 * The project has no @types/node (the app targets the browser); declare
 * just the Node globals the E2E config/fixtures use, so
 * `npx tsc -p e2e/tsconfig.json --noEmit` stays clean.
 */
declare const process: {
  env: Record<string, string | undefined>;
};

declare const Buffer: {
  from(
    data: string,
    encoding: string,
  ): { toString(encoding: string): string };
};
