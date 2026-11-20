import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/utils";

describe("where to go after signing in", () => {
  it("keeps paths on this site", () => {
    expect(safeNextPath("/app/calendar?view=list")).toBe("/app/calendar?view=list");
    expect(safeNextPath("/invite/abc")).toBe("/invite/abc");
  });

  it("refuses anything a browser would send to another site", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "evil.com", "/app\\..\\x", "/a\u0000b", "/a\tb", "", undefined, null]) {
      expect(safeNextPath(bad)).toBe("/app");
    }
  });
});
