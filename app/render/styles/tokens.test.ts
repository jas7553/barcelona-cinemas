// The brief's visual system (docs/brief.md, Visual system): the token values, the contrast
// figures (WCAG 2.2 relative luminance) and the OKLCH relationships the colors were chosen by.
import { readFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const TOKENS_CSS = path.join(import.meta.dirname, "tokens.css");

/** The custom properties set on `:root` outside any at-rule. */
function rootTokens(): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const node of postcss.parse(readFileSync(TOKENS_CSS, "utf8")).nodes) {
    if (node.type !== "rule" || node.selector.trim() !== ":root") continue;
    node.walkDecls(/^--/, (decl) => {
      if (decl.parent === node) tokens.set(decl.prop, decl.value.trim());
    });
  }
  return tokens;
}

function token(name: string): string {
  const value = rootTokens().get(name);
  if (value === undefined) throw new Error(`${name} isn't set on :root in tokens.css`);
  return value;
}

/** A color token as `#RRGGBB`, from `#rgb` or `#rrggbb` in any case. */
function color(name: string): string {
  const value = token(name);
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  const hex = short
    ? `#${short
        .slice(1)
        .map((d) => d + d)
        .join("")}`
    : value;
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`${name} isn't a hex color: ${value}`);
  return hex.toUpperCase();
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

/** sRGB channel (0–255) to linear light. */
function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Björn Ottosson's OKLab, as lightness, chroma and hue in degrees. */
function oklch(hex: string): { l: number; c: number; h: number } {
  const [r, g, b] = parseHex(hex).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

const PAGE = "#F4F3EF";
const SURFACE = "#FFFFFF";
const WHITE = "#FFFFFF";

/** The brief's color table: value and contrast on Page (undefined: decorative or a background). */
const COLORS: [name: string, value: string, onPage: number | undefined][] = [
  ["--ink", "#1C2126", 14.6],
  ["--secondary", "#4B5156", 7.2],
  ["--muted", "#5E646A", 5.4],
  ["--outline", "#7B8187", 3.5],
  ["--rule", "#D6D8DB", undefined],
  ["--placeholder", "#E2E0DA", undefined],
  ["--page", PAGE, undefined],
  ["--surface", SURFACE, undefined],
  ["--accent", "#B03C27", 5.4],
];

const CHAINS: [name: string, value: string, withWhite: number][] = [
  ["--chain-mooby", "#08726F", 5.8],
  ["--chain-cinesa", "#974263", 6.4],
  ["--chain-yelmo", "#885703", 6.2],
  ["--chain-verdi", "#357430", 5.7],
  ["--chain-renoir", "#3C61A7", 6.1],
  ["--chain-independent", "#7A4D94", 6.3],
];

const TEXT = ["--ink", "--secondary", "--muted", "--accent"];
/** The cool slate ink family: OKLCH hue 248°, chroma 0.012. */
const SLATE = ["--ink", "--secondary", "--muted", "--outline"];

describe("color tokens", () => {
  it.each([...COLORS, ...CHAINS])("%s is %s", (name, value) => {
    expect(color(name)).toBe(value);
  });

  it.each(COLORS.filter(([, , onPage]) => onPage !== undefined))(
    "%s has the brief's %s contrast on Page, %s:1",
    (name, _value, onPage) => {
      expect(contrast(color(name), color("--page")).toFixed(1)).toBe(onPage?.toFixed(1));
    },
  );

  it.each(TEXT)("%s text meets AA (4.5:1) on Page and on Surface", (name) => {
    expect(contrast(color(name), color("--page"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(name), color("--surface"))).toBeGreaterThanOrEqual(4.5);
  });

  it("Outline meets the 3:1 for non-text contrast on Page and on Surface", () => {
    expect(contrast(color("--outline"), color("--page"))).toBeGreaterThanOrEqual(3);
    expect(contrast(color("--outline"), color("--surface"))).toBeGreaterThanOrEqual(3);
  });

  it("Accent is only 2.7:1 against Ink", () => {
    expect(contrast(color("--accent"), color("--ink")).toFixed(1)).toBe("2.7");
  });

  it.each(SLATE)("%s is the cool slate: OKLCH hue 248°, chroma 0.012", (name) => {
    const { c, h } = oklch(color(name));
    expect(hueDistance(h, 248)).toBeLessThanOrEqual(6);
    expect(c).toBeCloseTo(0.012, 2);
  });

  it("Rule is a near-neutral of the same slate", () => {
    const { c, h } = oklch(color("--rule"));
    expect(hueDistance(h, 248)).toBeLessThanOrEqual(15);
    expect(c).toBeLessThanOrEqual(0.012);
  });
});

describe("chain colors", () => {
  it.each(CHAINS)("%s with white letters is %s, %s:1", (name, _value, withWhite) => {
    const ratio = contrast(color(name), WHITE);
    expect(ratio.toFixed(1)).toBe(withWhite.toFixed(1));
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  it.each(CHAINS)("%s has OKLCH lightness 0.50 and chroma up to 0.12", (name) => {
    const { l, c } = oklch(color(name));
    expect(l).toBeCloseTo(0.5, 2);
    // 0.12, less where sRGB has no room for it at this lightness (teal, ochre).
    expect(c).toBeGreaterThanOrEqual(0.08);
    expect(c).toBeLessThanOrEqual(0.125);
  });

  it("hues stay clear of the accent's and of each other's", () => {
    const accent = oklch(color("--accent")).h;
    const hues = CHAINS.map(([name]) => [name, oklch(color(name)).h] as const);
    for (const [name, hue] of hues) {
      expect(hueDistance(hue, accent), `${name} from --accent`).toBeGreaterThanOrEqual(30);
    }
    for (const [i, [a, hueA]] of hues.entries()) {
      for (const [b, hueB] of hues.slice(i + 1)) {
        expect(hueDistance(hueA, hueB), `${a} from ${b}`).toBeGreaterThanOrEqual(40);
      }
    }
  });
});

describe("type scale", () => {
  /** A size in px, from `px` or `rem` (16px). */
  function px(value: string): number {
    const match = /^(\d*\.?\d+)(px|rem)$/.exec(value);
    if (!match) throw new Error(`not a px or rem size: ${value}`);
    return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
  }

  // Base 16px, each step 1.2× the last, rounded to the brief's figures.
  it.each([
    ["--step--1", 13],
    ["--step-0", 16],
    ["--step-1", 19],
    ["--step-2", 23],
    ["--step-3", 28],
    ["--step-5", 40],
  ])("%s is %ipx", (name, size) => {
    expect(Math.round(px(token(name)))).toBe(size);
  });

  it("each step is 1.2× the one below", () => {
    const steps = ["--step--1", "--step-0", "--step-1", "--step-2", "--step-3"];
    for (const [i, name] of steps.slice(1).entries()) {
      expect(px(token(name)) / px(token(steps[i] ?? ""))).toBeCloseTo(1.2, 1);
    }
  });
});
