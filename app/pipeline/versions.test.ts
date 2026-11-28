import { describe, expect, it } from "vitest";
import { recordingLogger } from "./providers/testFetcher.ts";
import type { EnrichedFilm } from "./tmdb.ts";
import type { ScrapedShowing } from "./types.ts";
import { resolveVersions } from "./versions.ts";

const at = (time: string, extra: Partial<ScrapedShowing> = {}): ScrapedShowing => ({
  cinema: "Verdi",
  starts_at: `2026-11-25T${time}+01:00`,
  version: "original",
  ...extra,
});

/** Verdi's "CASTELLÀ": heard in Spanish, version unsettled. */
const inSpanish = (time: string) => at(time, { audio_lang: "other", spoken: "es" });

const film = (showings: ScrapedShowing[], extra: Partial<EnrichedFilm> = {}): EnrichedFilm => ({
  title: "El mal padre",
  showings,
  ...extra,
});

const resolve = (films: EnrichedFilm[]) => resolveVersions(films, recordingLogger().log);
const versions = (films: EnrichedFilm[]) =>
  films.flatMap(({ showings }) => showings.map(({ version }) => version));

describe("resolveVersions", () => {
  it.each([
    ["es", "original"],
    ["en", "dubbed"],
    ["ca", "dubbed"],
  ])("settles a showing heard in Spanish of a film in %s as %s", (language, expected) => {
    const resolved = resolve([film([inSpanish("18:00")], { tmdb_id: 1, original_lang: language })]);
    expect(versions(resolved)).toEqual([expected]);
  });

  it("settles a showing heard in Catalan of a Catalan film as the original", () => {
    const showing = at("18:00", { audio_lang: "other", spoken: "ca" });
    expect(versions(resolve([film([showing], { tmdb_id: 1, original_lang: "ca" })]))).toEqual([
      "original",
    ]);
  });

  it.each([
    ["es", []],
    ["ca", []],
    ["en", ["dubbed"]],
  ])(
    "settles a showing heard in Catalan or Spanish, unsaid which, of a film in %s as %j",
    (language, expected) => {
      const either = at("18:00", {
        version: "dubbed",
        audio_lang: "other",
        spoken_either: ["ca", "es"],
      });
      const resolved = resolve([film([either], { tmdb_id: 1, original_lang: language })]);
      expect(versions(resolved)).toEqual(expected);
      expect(resolved.flatMap(({ showings }) => showings.map((s) => s.spoken_either))).toEqual(
        expected.map(() => undefined),
      );
    },
  );

  it("keeps the audio a dub is heard in, which is never the film's", () => {
    const [resolved] = resolve([film([inSpanish("18:00")], { tmdb_id: 1, original_lang: "en" })]);
    expect(resolved?.showings[0]).toMatchObject({ version: "dubbed", audio_lang: "other" });
  });

  it("drops them for an unmatched film, or one TMDb gives no language for, and keeps the rest", () => {
    const vo = at("20:00", { subtitle_lang: "es" });
    const resolved = resolve([
      film([inSpanish("18:00"), vo]),
      film([inSpanish("18:00"), vo], { title: "B", tmdb_id: 2 }),
      // A language without a match is no match.
      film([inSpanish("18:00"), vo], { title: "C", original_lang: "es" }),
    ]);
    expect(resolved.map(({ showings }) => showings)).toEqual([[vo], [vo], [vo]]);
  });

  it("drops a film left with no showings", () => {
    expect(resolve([film([inSpanish("18:00")])])).toEqual([]);
  });

  it("passes every other showing through, version and all", () => {
    const films = [
      film([at("18:00"), at("20:00", { version: "dubbed", audio_lang: "other" })], {
        tmdb_id: 1,
        original_lang: "es",
      }),
      film([at("22:00")], { title: "Unmatched" }),
    ];
    expect(resolve(films)).toEqual(films);
  });

  it("logs what it settled and what it dropped", () => {
    const { log, events } = recordingLogger();
    resolveVersions(
      [
        film([inSpanish("18:00"), inSpanish("20:00")], { tmdb_id: 1, original_lang: "es" }),
        film([inSpanish("18:00")], { title: "Unmatched" }),
      ],
      log,
    );
    expect(events).toEqual([
      {
        event: "versions_resolved",
        fields: {
          original_count: 2,
          dubbed_count: 0,
          dropped_count: 1,
          dropped_titles: ["Unmatched"],
        },
      },
    ]);
  });
});
