import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const stylesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../styles");
const css = readFileSync(resolve(stylesDir, "fonts.css"), "utf8");

const budgetBytes = new Map([
  ["schibsted-grotesk.woff2", 40_000],
  ["newsreader-roman.woff2", 60_000],
  ["newsreader-italic.woff2", 60_000],
]);

const files = [...css.matchAll(/url\("([^"]+\.woff2)"\)/g)].flatMap((m) => (m[1] ? [m[1]] : []));

function unicodeRanges(): [number, number][] {
  const lists = new Set([...css.matchAll(/unicode-range:\s*([^;]+);/g)].map((m) => m[1]));
  expect(lists.size).toBe(1);
  return [...lists].flatMap((list) =>
    (list ?? "").split(",").map((part): [number, number] => {
      const [from = "", to = from] = part.trim().replace("U+", "").split("-");
      return [parseInt(from, 16), parseInt(to, 16)];
    }),
  );
}

describe("fonts.css", () => {
  it("references the three subset files", () => {
    expect(files.map((f) => f.split("/").pop()).sort()).toEqual([...budgetBytes.keys()].sort());
  });

  it.each(files)("%s exists and fits its budget", (file) => {
    const path = resolve(stylesDir, file);
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).size).toBeLessThanOrEqual(
      budgetBytes.get(file.split("/").pop() ?? "") ?? 0,
    );
  });

  it("covers every character English, Spanish and Catalan need", () => {
    const ranges = unicodeRanges();
    for (const char of "ñÑçÇáéíóúüàèòïÁÉÍÓÚ¿¡«»·Ŀŀ’‘“”–—…× ") {
      const code = char.codePointAt(0) ?? -1;
      expect(
        ranges.some(([from, to]) => code >= from && code <= to),
        `U+${code.toString(16)} ${char}`,
      ).toBe(true);
    }
  });

  it("exports the font stacks with their fallbacks", () => {
    expect(css).toMatch(/--font-serif:[^;]*"Newsreader",\s*"Newsreader Fallback"/);
    expect(css).toMatch(/--font-sans:[^;]*"Schibsted Grotesk",\s*"Schibsted Grotesk Fallback"/);
  });
});
