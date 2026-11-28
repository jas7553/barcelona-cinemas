import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  backsStandIn,
  contradictsSource,
  inSpanishFirstRun,
  isFeatureLength,
  rankCandidates,
} from "./tmdb-rank.ts";
import { Detail, SearchResponse } from "./tmdb-schema.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));
}

interface RankCase {
  today: string;
  title?: string;
  results?: unknown[];
  year?: number;
  details?: unknown[];
}

describe("TMDb ranking parity with Python", () => {
  const cases = readdirSync(new URL("recorded/inline/tmdb-rank/", FIXTURES)).sort();

  it("has a golden for every recorded case, and a case for every golden", () => {
    const goldens = readdirSync(new URL("goldens/inline/tmdb-rank/", FIXTURES))
      .map((file) => file.replace(/\.json$/, ""))
      .sort();
    expect(cases).toEqual(goldens);
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)("%s", (name) => {
    const { today, title, results, year, details } = readJson(
      `recorded/inline/tmdb-rank/${name}/case.json`,
    ) as RankCase;
    const actual: { firstRun?: number[]; ordered?: number[]; inSpanishFirstRun?: boolean[] } = {};
    if (title !== undefined && results !== undefined) {
      const parsed = SearchResponse.parse({ results }).results;
      expect(parsed).toHaveLength(results.length);
      const { firstRun, ordered } = rankCandidates(title, parsed, { year, today });
      actual.firstRun = firstRun.map((r) => r.id);
      actual.ordered = ordered.map((r) => r.id);
    }
    if (details !== undefined) {
      actual.inSpanishFirstRun = details.map((d) => inSpanishFirstRun(Detail.parse(d), today));
    }
    expect(actual).toEqual(readJson(`goldens/inline/tmdb-rank/${name}.json`));
  });
});

describe("isFeatureLength", () => {
  it.each([
    [undefined, true],
    [0, true],
    [39, false],
    [40, true],
    [-10, false],
  ])("runtime %s → %s", (runtime, expected) => {
    expect(isFeatureLength(Detail.parse({ runtime }))).toBe(expected);
  });
});

const TODAY = "2026-11-27";

function results(...films: [number, string, string, string?][]) {
  return SearchResponse.parse({
    results: films.map(([id, title, release_date, original_title]) => ({
      id,
      title,
      release_date,
      original_title,
    })),
  }).results;
}

const ids = (films: readonly { id: number }[]): number[] => films.map((film) => film.id);

describe("rankCandidates, without a year", () => {
  it.each([
    ["without accents", "Cómo robar un banco", [1, "Como robar un banco", "2026-11-10"]],
    ["without its subtitle", "Ramayana", [1, "Ramayana: Rise of a Legend", "2026-11-05"]],
    ["by its original title", "Sanguine", [1, "Species", "2026-10-28", "Sanguine"]],
  ] as const)(
    "leaves out same-title films TMDb ranks below a recent film the title names %s",
    (_, title, rival) => {
      const found = results([...rival], [2, title, "2024-06-04"], [3, title, "1976-06-06"]);
      expect(ids(rankCandidates(title, found, { year: undefined, today: TODAY }).ordered)).toEqual(
        [],
      );
    },
  );

  it("keeps the same-title films TMDb ranks above that film", () => {
    const found = results(
      [1, "Dune", "2021-09-15"],
      [2, "Dune: Part Three", "2026-12-15"],
      [3, "Dune", "1984-12-14"],
    );
    expect(ids(rankCandidates("Dune", found, { year: undefined, today: TODAY }).ordered)).toEqual([
      1,
    ]);
  });

  it("still tries a recent same-title film for its first run", () => {
    const found = results(
      [1, "Ramayana: Rise of a Legend", "2026-11-05"],
      [2, "Ramayana", "2026-10-01"],
    );
    expect(rankCandidates("Ramayana", found, { year: undefined, today: TODAY })).toMatchObject({
      firstRun: [{ id: 2 }],
      ordered: [],
    });
  });

  it.each([
    ["an older film the title names", "Alien", [1, "Alien: Romulus", "2024-08-13"]],
    ["a recent film it doesn't", "Sospecha", [1, "La sospecha de Sofía", "2026-03-01"]],
  ] as const)("keeps TMDb's order below %s", (_, title, other) => {
    const found = results([...other], [2, title, "1979-05-25"], [3, title, "1941-11-14"]);
    expect(ids(rankCandidates(title, found, { year: undefined, today: TODAY }).ordered)).toEqual([
      2, 3,
    ]);
  });
});

describe("backsStandIn", () => {
  const SPANISH_RELEASE = {
    release_dates: {
      results: [{ iso_3166_1: "ES", release_dates: [{ type: 3, release_date: "2026-11-13" }] }],
    },
  };
  const [old, recent] = results([1, "Old", "1971-07-16"], [2, "Recent", "2026-10-30"]);

  it.each([
    ["an older feature", true, old, { runtime: 111 }],
    ["an older short", false, old, { runtime: 11 }],
    [
      "a recent feature in its Spanish first run",
      true,
      recent,
      { runtime: 115, ...SPANISH_RELEASE },
    ],
    ["a recent feature not released in Spain", false, recent, { runtime: 85 }],
    ["a recent short in its Spanish first run", false, recent, { runtime: 11, ...SPANISH_RELEASE }],
  ])("%s → %s", (_, expected, candidate, detail) => {
    expect(candidate && backsStandIn(candidate, Detail.parse(detail), TODAY)).toBe(expected);
  });
});

describe("contradictsSource", () => {
  it.each([
    ["tt0087182", "tt1160419", true],
    ["tt0087182", "tt0087182", false],
    [undefined, "tt1160419", false],
    ["tt0087182", undefined, false],
  ])("source %s, TMDb %s → %s", (source, imdb_id, expected) => {
    expect(contradictsSource(Detail.parse({ imdb_id }), source)).toBe(expected);
  });
});
