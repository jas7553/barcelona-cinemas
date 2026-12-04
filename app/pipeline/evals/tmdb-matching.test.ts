import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compare,
  loadBaseline,
  loadCases,
  report,
  runCases,
  TMDB_ORIGIN,
  type CaseResult,
  type Comparison,
} from "./tmdb-eval.ts";

describe("TMDb matching eval", () => {
  let results: CaseResult[];
  let comparison: Comparison;

  beforeAll(async () => {
    results = await runCases();
    comparison = compare(loadBaseline(), results);
    console.log(report(results, comparison));
  });

  it("answers every lookup from the fixture", () => {
    expect(
      results.flatMap(({ case: c, missing }) => missing.map((url) => `${c.title}: ${url}`)),
    ).toEqual([]);
  });

  it("matches no title wrongly that the baseline didn't", () => {
    expect(comparison.newlyWrong).toEqual([]);
  });

  it("keeps precision at or above the baseline's", () => {
    expect(comparison.precision.after).toBeGreaterThanOrEqual(comparison.precision.before);
  });

  it("matches the baseline exactly: after a fix, record it with `npm run evals:tmdb -- baseline`", () => {
    expect(comparison.changed).toEqual([]);
  });

  it("labels each title once", () => {
    const titles = loadCases().map((c) => c.title);
    expect(titles.filter((title, i) => titles.indexOf(title) !== i)).toEqual([]);
  });

  it("stores nothing but TMDb responses, without credentials", () => {
    const text = readFileSync(new URL("./fixtures/tmdb-responses.json", import.meta.url), "utf8");
    const urls = Object.keys(JSON.parse(text) as Record<string, unknown>);
    expect(urls.filter((url) => !url.startsWith(`${TMDB_ORIGIN}/3/`))).toEqual([]);
    expect(text).not.toMatch(/api_key|access_token|example\.test/i);
  });
});
