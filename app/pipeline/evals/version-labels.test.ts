/**
 * The version and audio label eval (plan §7.3): each distinct raw label a source gave, with the
 * version and audio the showing really had. Mooby and SensaCine cases go through their parsers in
 * a one-showing wrapper; Verdi's through `verdiVersion`, the language heard stated in the case.
 * Each then resolves against the film's language (`film_lang`, `null` for an unmatched film).
 * Gate: every case reads right, except the `failing` ones, known bugs that must still read wrong.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Logger } from "../log.ts";
import { parseShops } from "../providers/secondary.ts";
import { parsePage } from "../providers/sensacine.ts";
import { buildShowing } from "../providers/support.ts";
import { verdiVersion } from "../providers/verdi.ts";
import { loadRegistry } from "../registry.ts";
import type { ScrapedShowing } from "../types.ts";
import { resolveVersions } from "../versions.ts";

const common = {
  title: z.string().min(1),
  /** The film's original language; `null` when TMDb didn't match it. */
  film_lang: z.string().nullable().exactOptional(),
  truth: z.union([
    z.literal("dropped"),
    z.strictObject({
      version: z.enum(["original", "dubbed"]),
      audio_lang: z.enum(["en", "other"]).exactOptional(),
    }),
  ]),
  /** Why the labels read wrong today: a known bug, kept so the fix shows. */
  failing: z.string().min(1).exactOptional(),
  note: z.string().min(1).exactOptional(),
};

const VersionCase = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("mooby"),
    shop: z.string(),
    labels: z.strictObject({ version: z.string(), language: z.string(), subtitles: z.string() }),
    ...common,
  }),
  z.strictObject({
    source: z.literal("sensacine"),
    cinema: z.string(),
    labels: z.strictObject({
      key: z.string(),
      languages: z.array(z.string()),
      tags: z.array(z.string()),
    }),
    ...common,
  }),
  z.strictObject({
    source: z.literal("verdi"),
    labels: z.strictObject({ label: z.string(), spoken: z.string().exactOptional() }),
    ...common,
  }),
]);
type VersionCase = z.infer<typeof VersionCase>;

const cases = z
  .array(VersionCase)
  .parse(JSON.parse(readFileSync(new URL("./fixtures/versions.json", import.meta.url), "utf8")));

const silent: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const registry = loadRegistry();
const DATE = "2026-11-28";
const TIME = "20:00";

function scraped(c: VersionCase): ScrapedShowing[] {
  switch (c.source) {
    case "mooby": {
      const { version, language, subtitles } = c.labels;
      const event = {
        name: c.title,
        version,
        language,
        subtitles_lang: subtitles,
        performances: [
          { schedule_date: DATE.replaceAll("-", ""), time: `${DATE}${TIME}`.replace(/\D/g, "") },
        ],
      };
      const { films } = parseShops({ shop: { label: c.shop, events: [event] } }, registry, silent);
      return films.flatMap(({ film }) => film.showings);
    }
    case "sensacine": {
      const { key, languages, tags } = c.labels;
      const entry = {
        movie: { title: c.title, type: "FEATURE_FILM", languages },
        showtimes: { [key]: [{ startsAt: `${DATE}T${TIME}:00`, tags }] },
      };
      return (parsePage({ results: [entry] }, c.cinema) ?? []).flatMap(({ film }) => film.showings);
    }
    case "verdi": {
      const reading = verdiVersion(c.labels.label);
      const { spoken } = c.labels;
      const showing = buildShowing({
        cinema: "Verdi",
        date: DATE,
        time: TIME,
        reading: reading && spoken !== undefined ? { ...reading, spoken } : reading,
      });
      return showing === undefined ? [] : [showing];
    }
  }
}

/** What the site gets from the labels: the resolved version and audio, or nothing. */
function read(c: VersionCase): VersionCase["truth"] {
  const showings = scraped(c);
  const film =
    c.film_lang === null
      ? { title: c.title, showings }
      : {
          title: c.title,
          showings,
          tmdb_id: 1,
          ...(c.film_lang !== undefined && { original_lang: c.film_lang }),
        };
  const showing = resolveVersions([film], silent)[0]?.showings[0];
  if (showing?.version === undefined) return "dropped";
  return {
    version: showing.version,
    ...(showing.audio_lang !== undefined && { audio_lang: showing.audio_lang }),
  };
}

const label = (c: VersionCase): string => `${c.source} ${JSON.stringify(c.labels)} (${c.title})`;

describe("version label eval", () => {
  const passing = cases.filter((c) => c.failing === undefined);
  const failing = cases.filter((c) => c.failing !== undefined);

  it.each(passing.map((c) => [label(c), c] as const))("reads %s", (_, c) => {
    expect(read(c)).toEqual(c.truth);
  });

  it.each(failing.map((c) => [label(c), c] as const))("still misreads %s", (_, c) => {
    expect(read(c), `fixed? drop "failing" from the case: ${c.failing}`).not.toEqual(c.truth);
  });

  it.each([
    {
      source: "mooby",
      shop: "ARENAS",
      labels: { version: "SUBTITULADA", language: "", subtitles: "" },
    },
    {
      source: "sensacine",
      cinema: "Verdi",
      labels: { key: "imax", languages: ["ENGLISH"], tags: [] },
    },
    { source: "verdi", labels: { label: "V. ORIGINAL" } },
    { source: "verdi", labels: { label: "SUBTITULADA" } },
  ])("drops an unknown label: $source $labels", (unknown) => {
    const c = VersionCase.parse({
      ...unknown,
      title: "Unknown",
      film_lang: "en",
      truth: "dropped",
    });
    expect(read(c)).toBe("dropped");
  });

  it("states the film's language wherever the labels name the language heard", () => {
    const unstated = cases.filter(
      (c) =>
        c.film_lang === undefined && scraped(c).some((showing) => showing.spoken !== undefined),
    );
    expect(unstated.map(label)).toEqual([]);
  });

  it("reports the known misreadings", () => {
    console.log(
      [
        `Version labels: ${cases.length} cases, ${passing.length} read right, ${failing.length} known misreadings`,
        ...failing.map((c) => `  ${label(c)}: ${c.failing}`),
      ].join("\n"),
    );
    expect(passing.length).toBeGreaterThan(0);
  });
});
