// Unit tests for the pure family-auth helpers. Run with vitest from the
// repo root: npx vitest run supabase/functions/family-auth/logic.test.ts
// (the default vitest include pattern picks this file up in `npm test`
// too). This file imports vitest and must NOT be deployed with the
// Edge Function; deploy only index.ts + logic.ts.
import { describe, expect, it } from "vitest";
import {
  clientIpFromHeaders,
  isMissingRpcError,
  rateLimitExceeded,
} from "./logic.ts";

function headers(map: Record<string, string>): (name: string) => string | null {
  return (name: string) => map[name.toLowerCase()] ?? null;
}

describe("clientIpFromHeaders", () => {
  it("prefers cf-connecting-ip over spoofable headers", () => {
    expect(
      clientIpFromHeaders(
        headers({
          "cf-connecting-ip": "203.0.113.7",
          "x-real-ip": "198.51.100.2",
          "x-forwarded-for": "192.0.2.1, 198.51.100.2",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  it("falls back to x-real-ip, then the first x-forwarded-for element", () => {
    expect(
      clientIpFromHeaders(
        headers({
          "x-real-ip": "198.51.100.2",
          "x-forwarded-for": "192.0.2.1, 198.51.100.2",
        }),
      ),
    ).toBe("198.51.100.2");
    expect(
      clientIpFromHeaders(
        headers({ "x-forwarded-for": " 192.0.2.1 , 198.51.100.2" }),
      ),
    ).toBe("192.0.2.1");
  });

  it("ignores blank headers and falls back to unknown", () => {
    expect(clientIpFromHeaders(headers({}))).toBe("unknown");
    expect(
      clientIpFromHeaders(
        headers({
          "cf-connecting-ip": "  ",
          "x-real-ip": "",
          "x-forwarded-for": " , 198.51.100.2",
        }),
      ),
    ).toBe("unknown");
  });
});

describe("rateLimitExceeded", () => {
  it("allows counts below both maxima and blocks at the maximum", () => {
    expect(rateLimitExceeded(9, 29, 10, 30)).toBeNull();
    expect(rateLimitExceeded(10, 0, 10, 30)).toBe("identifier");
    expect(rateLimitExceeded(0, 30, 10, 30)).toBe("ip");
    expect(rateLimitExceeded(10, 30, 10, 30)).toBe("identifier");
  });

  it("skips the IP scope when maxIp is 0 or null (family creation)", () => {
    expect(rateLimitExceeded(9, 10_000, 10, 0)).toBeNull();
    expect(rateLimitExceeded(9, 10_000, 10, null)).toBeNull();
    expect(rateLimitExceeded(10, 0, 10, 0)).toBe("identifier");
  });
});

describe("isMissingRpcError", () => {
  it("recognises the PostgREST missing-function response", () => {
    expect(
      isMissingRpcError(404, {
        code: "PGRST202",
        message:
          "Could not find the function public.auth_rate_limit_begin(...) in the schema cache",
      }),
    ).toBe(true);
    expect(
      isMissingRpcError(404, {
        message: "Could not find the function public.auth_rate_limit_begin",
      }),
    ).toBe(true);
  });

  it("does not treat other failures as a missing RPC", () => {
    expect(isMissingRpcError(403, { code: "42501" })).toBe(false);
    expect(isMissingRpcError(404, { code: "PGRST116" })).toBe(false);
    expect(isMissingRpcError(500, null)).toBe(false);
    expect(isMissingRpcError(404, "not found")).toBe(false);
  });
});
