import { describe, expect, it } from "vitest";
import { isIsolatedLoopbackUrl } from "../src/isolated";

describe("isolated prototype endpoint boundary", () => {
  const path = "/a2a/institutions/HARBOUR-HK";
  it("accepts only the exact IPv4 loopback HTTP listener and route", () => {
    expect(isIsolatedLoopbackUrl(`http://127.0.0.1:4042${path}`, path)).toBe(true);
    for (const url of [
      `http://example.com:4042${path}`,
      `http://127.0.0.2:4042${path}`,
      `https://127.0.0.1:4042${path}`,
      `http://user:pass@127.0.0.1:4042${path}`,
      `http://127.0.0.1:4042${path}?redirect=elsewhere`,
      `http://127.0.0.1:4042/a2a/institutions/HANGANG-KR`,
      `http://127.0.0.1${path}`,
      "not a URL",
    ])
      expect(isIsolatedLoopbackUrl(url, path)).toBe(false);
  });
});
