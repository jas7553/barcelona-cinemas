/**
 * The version and audio label eval (plan §7.3): each distinct raw label a source gave, with the
 * version and audio the showing really had. Mooby and SensaCine cases go through their parsers in
 * a one-showing wrapper; Verdi's through `verdiVersion`, the language heard stated in the case.
 * A SensaCine case at a Mooby or Verdi cinema may carry `own`, that source's labels for the same
 * showing. Each then resolves against the film's language (`film_lang`, `null` for an unmatched
 * film) and goes through the document stage, which publishes the version and audio.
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
import { buildDocument, cinemaFacts } from "../document.ts";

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

/** One source's labels for a showing. */
const MoobyLabels = z.strictObject({
  source: z.literal("mooby"),
  shop: z.string(),
  labels: z.strictObject({ version: z.string(), language: z.string(), subtitles: z.string() }),
});
const SensacineLabels = z.strictObject({
  source: z.literal("sensacine"),
  cinema: z.string(),
  labels: z.strictObject({
    key: z.string(),
    languages: z.array(z.string()),
    tags: z.array(z.string()),
  }),
});
const VerdiLabels = z.strictObject({
  source: z.literal("verdi"),
  labels: z.strictObject({ label: z.string(), spoken: z.string().exactOptional() }),
});
type Listing = z.infer<typeof MoobyLabels | typeof SensacineLabels | typeof VerdiLabels>;

const VersionCase = z.discriminatedUnion("source", [
  MoobyLabels.extend(common),
  SensacineLabels.extend({
    /** The cinema's own source's labels for the same showing. */
    own: z.discriminatedUnion("source", [MoobyLabels, VerdiLabels]).exactOptional(),
    ...common,
  }),
  VerdiLabels.extend(common),
]);
type VersionCase = z.infer<typeof VersionCase>;

const cases = z
  .array(VersionCase)
  .parse(JSON.parse(readFileSync(new URL("./fixtures/versions.json", import.meta.url), "utf8")));

const silent: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const registry = loadRegistry();
const cinemas = cinemaFacts(registry);
const DATE = "2026-11-28";
const TIME = "20:00";
const NOW = new Date(`${DATE}T10:00:00+01:00`);
const cinemaStatus = new Map(
  [...cinemas.keys()].map((key) => [key, { checked_at: NOW.toISOString() }]),
);
const PROVIDERS = { mooby: "secondary", sensacine: "sensacine", verdi: "verdi" } as const;

/** The showings `c`'s labels give, each naming its provider as `collect` does. */
function scraped(c: VersionCase): ScrapedShowing[] {
  const listings: Listing[] = c.source === "sensacine" && c.own ? [c, c.own] : [c];
  return listings.flatMap((listing) =>
    parsed(listing, c.title).map((showing) => ({
      ...showing,
      sources: [PROVIDERS[listing.source]],
    })),
  );
}

function parsed(c: Listing, title: string): ScrapedShowing[] {
  switch (c.source) {
    case "mooby": {
      const { version, language, subtitles } = c.labels;
      const event = {
        name: title,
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
        movie: { title, type: "FEATURE_FILM", languages },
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

/**
 * What the site publishes from the labels: the version and audio of its one showing, "dropped" for
 * none, every showing when there are more.
 */
function read(c: VersionCase): unknown {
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
  const { listings } = buildDocument({
    now: NOW,
    cinemas,
    cinemaStatus,
    films: resolveVersions([film], silent),
  });
  const published = listings.films
    .flatMap((f) => f.showings)
    .map(({ version, audio }) => ({ version, ...(audio !== "unknown" && { audio_lang: audio }) }));
  return published.length === 0 ? "dropped" : published.length === 1 ? published[0] : published;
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
