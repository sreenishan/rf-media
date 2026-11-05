import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** WCAG contrast checks for the light and dark palettes, read straight from app/globals.css. */
const css = readFileSync("app/globals.css", "utf8");

function tokens(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
const light = tokens(css.slice(css.indexOf("@theme"), css.indexOf("@layer base")));
const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf("@media screen and (prefers-color-scheme: dark)"));
const dark = { ...light, ...tokens(darkBlock) };
const systemDark = { ...light, ...tokens(css.slice(css.indexOf("@media screen and (prefers-color-scheme: dark)"), css.indexOf("@layer base {\n  html"))) };

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

const TEXT = ["fg", "fg-2", "muted", "primary", "success", "warning", "danger", "info"];
const BACKGROUNDS = ["bg", "surface", "subtle"];

describe.each([
  ["light", light],
  ["dark", dark],
])("%s palette", (_name, p) => {
  it.each(TEXT.flatMap((t) => BACKGROUNDS.map((bg) => [t, bg])))("%s text on %s is at least 4.5:1", (t, bg) => {
    expect(contrast(p[t]!, p[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["primary", "success", "warning", "danger", "info"])("%s text on its soft background is at least 4.5:1", (tone) => {
    expect(contrast(p[tone]!, p[`${tone}-soft`]!)).toBeGreaterThanOrEqual(4.5);
  });

  // "faint" is for placeholders, dashes and separators, never for content: 3:1 like other non-text UI.
  it.each(BACKGROUNDS)("faint on %s is at least 3:1", (bg) => {
    expect(contrast(p.faint!, p[bg]!)).toBeGreaterThanOrEqual(3);
  });

  it("text on solid primary (primary-fg) is at least 4.5:1", () => {
    expect(contrast(p["primary-fg"]!, p.primary!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("theme switching", () => {
  it("dark colours apply on screens only, so printed reports stay light", () => {
    expect(css).toMatch(/@media screen \{\s*:root\[data-theme="dark"\]/);
    expect(css).toContain("@media screen and (prefers-color-scheme: dark)");
    expect(css).not.toMatch(/@media \(prefers-color-scheme: dark\)/);
  });

  it("System mode uses exactly the same dark colours as the Dark choice", () => {
    expect(systemDark).toEqual(dark);
  });

  it("brand buttons keep white text readable in both themes", () => {
    expect(contrast("#ffffff", light.brand!)).toBeGreaterThanOrEqual(4.5);
    expect(dark.brand).toBe(light.brand);
  });
});
