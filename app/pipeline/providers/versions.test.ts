/**
 * Each source's labels to a showing's version and audio, from labels in the live recording of
 * 2026-11-24. An unknown label gives nothing, so the showing is dropped rather than guessed at.
 */
import { describe, expect, it } from "vitest";
import { addDays } from "../../shared/madrid.ts";
import type { VersionAudio } from "../types.ts";
import { englishCinemaBcnProvider } from "./englishCinemaBcn.ts";
import { secondaryVersion } from "./secondary.ts";
import { sensacineProvider, sensacineVersion } from "./sensacine.ts";
import { context, stubFetcher } from "./testFetcher.ts";
import { verdiVersion } from "./verdi.ts";

/** Dubbed, and so never heard in English here, whatever the film's own language. */
function expectDubbed(result: VersionAudio | undefined): void {
  expect(result?.version).toBe("dubbed");
  expect(result?.audio_lang).not.toBe("en");
}

describe("verdiVersion", () => {
  it.each([
    "V.O. SUB. CASTELLÀ",
    "V.O. SUB. INGLÉS",
    "V.O. SUB. CATALÀ",
    "V.O.S.E.",
    " v.o. sub. castellà ",
  ])("reads %j as the original version, its language unsaid", (label) => {
    expect(verdiVersion(label)).toEqual({ version: "original" });
  });

  // Verdi labels Spanish films shown in Spanish this way ("El mal padre", "La bola negra").
  it.each(["CASTELLÀ", "CATALÀ"])("reads %j as heard in a language other than English", (label) => {
    expect(verdiVersion(label)?.audio_lang).toBe("other");
  });

  it.each(["", "3D", "ESTRENA"])("can't read %j", (label) => {
    expect(verdiVersion(label)).toBeUndefined();
  });
});

describe("sensacineVersion", () => {
  it.each<[string, string[], VersionAudio]>([
    ["original", ["ENGLISH"], { version: "original", audio_lang: "en" }],
    ["original_st", ["ENGLISH"], { version: "original", audio_lang: "en" }],
    ["original", ["FRENCH"], { version: "original", audio_lang: "other" }],
    ["original", ["ARABIC", "FRENCH"], { version: "original", audio_lang: "other" }],
    ["original_st", ["JAPANESE"], { version: "original", audio_lang: "other" }],
    ["original", [], { version: "original" }],
    // A Spanish film in Spanish.
    ["local", ["SPANISH"], { version: "original", audio_lang: "other" }],
  ])("reads %j for a film in %j", (key, languages, expected) => {
    expect(sensacineVersion(key, languages)).toEqual(expected);
  });

  it.each<[string, string[]]>([
    ["dubbed", ["ENGLISH"]],
    ["dubbed", ["ENGLISH", "FRENCH"]],
    ["dubbed", ["FRENCH"]],
    ["dubbed", []],
    // An English film in the local language: "Dune" is listed this way.
    ["local", ["ENGLISH"]],
  ])("reads %j for a film in %j as dubbed", (key, languages) => {
    expectDubbed(sensacineVersion(key, languages));
  });

  it("reads a Spanish film's dubbed key as heard in a language other than English", () => {
    expect(sensacineVersion("dubbed", ["SPANISH"])?.audio_lang).toBe("other");
  });

  it.each(["multiple", "", "imax"])("can't read the key %j", (key) => {
    expect(sensacineVersion(key, ["ENGLISH"])).toBeUndefined();
  });
});

describe("secondaryVersion", () => {
  const labels = (version: string, language: string, subtitles: string) => ({
    version,
    language,
    subtitles,
  });

  it.each<[string, string, string, VersionAudio]>([
    ["VOSE", "Anglès", "Español", { version: "original", audio_lang: "en" }],
    ["VOSE ATMOS", "Anglès", "Español", { version: "original", audio_lang: "en" }],
    [
      "VOSE - INFINITY VISION - ATMOS",
      "Anglès",
      "Español",
      { version: "original", audio_lang: "en" },
    ],
    ["VOSE", "Inglés", "Español", { version: "original", audio_lang: "en" }],
    ["VOSE", "Alemán,", "Español", { version: "original", audio_lang: "other" }],
    ["VOSE", "Italiano,", "Español", { version: "original", audio_lang: "other" }],
    // English subtitles don't make a Korean film English.
    ["VOSI", "Coreano,", "Inglés", { version: "original", audio_lang: "other" }],
    ["VOSE", "", "Español", { version: "original" }],
  ])("reads version %j, language %j, subtitles %j", (version, language, subtitles, expected) => {
    expect(secondaryVersion(labels(version, language, subtitles))).toEqual(expected);
  });

  it.each([
    ["DOBLADA ESP", "Espanyol,"],
    ["DOBLADA ESP ATMOS", "Espanyol,"],
    ["DOBLADA ESP - INFINITY VISION - ATMOS", "Espanyol,"],
    ["DOBLADA CAT", "Català\t"],
    // The language label can be the film's own: a dub's audio never comes from it.
    ["DOBLADA ESP", "Italiano,"],
    ["DOBLADA ESP", "Anglès"],
  ])("reads version %j, language %j as dubbed", (version, language) => {
    expectDubbed(secondaryVersion(labels(version, language, "")));
  });

  it("reads a Spanish film's plain ESP version as heard in a language other than English", () => {
    expect(secondaryVersion(labels("ESP", "Espanyol,", ""))?.audio_lang).toBe("other");
  });

  it("can't read an event with no version or language", () => {
    expect(secondaryVersion(labels("", "", ""))).toBeUndefined();
  });
});

describe("englishCinemaBcnProvider", () => {
  it("lists every showing as the original version", async () => {
    const feed = "https://listings.example.test/films";
    const { fetcher } = stubFetcher({
      [feed]: '<div><a class="film-card" data-title="Alien" href="/m/alien"></a></div>',
      "https://listings.example.test/m/alien":
        '<div class="cinema-block"><h3 class="cinema-block-name">Verdi</h3>' +
        '<a class="showtime-chip" data-showtime-label="Sun 29 Mar 18:00"></a>' +
        '<a class="showtime-chip" data-showtime-label="Mon 30 Mar 21:15"></a></div>',
    });
    const { films } = await englishCinemaBcnProvider({ feedUrl: feed }).fetch(context(fetcher));
    const versions = films.flatMap((film) => film.showings.map((showing) => showing.version));
    expect(versions).toEqual(["original", "original"]);
  });
});

describe("sensacineProvider's window", () => {
  // `context`'s now is 2026-03-28 10:00 Madrid: the 21 days run to 2026-04-17.
  const TODAY = "2026-03-28";
  const LAST_DAY = addDays(TODAY, 20);
  const pageUrl = (date: string) =>
    `https://www.sensacine.com/_/showtimes/theater-E0608/d-${date}/`;
  const page = (date: string) =>
    JSON.stringify({
      results: [
        {
          movie: { title: "Alien", languages: ["ENGLISH"] },
          showtimes: { original: [{ startsAt: `${date}T20:00:00`, tags: [] }] },
        },
      ],
    });
  const fetchWith = async (listedDays: number) => {
    const pages: Record<string, string> = {};
    for (let i = -1; i < 30; i++) {
      const date = addDays(TODAY, i);
      pages[pageUrl(date)] =
        i >= 0 && i < listedDays ? page(date) : JSON.stringify({ results: [] });
    }
    const { fetcher, requests } = stubFetcher(pages);
    const { films } = await sensacineProvider({ ids: { Verdi: "E0608" } }).fetch(context(fetcher));
    const asked = requests.map(({ url }) => /\/d-(\d{4}-\d{2}-\d{2})\//.exec(url)?.[1] ?? url);
    return { films, asked };
  };

  it("asks for today through the 20th day after it, and lists the last of them", async () => {
    const { films, asked } = await fetchWith(30);
    expect(asked.every((date) => date >= TODAY && date <= LAST_DAY)).toBe(true);
    expect(asked).toContain(LAST_DAY);
    const days = films.flatMap((film) => film.showings.map((s) => s.starts_at.slice(0, 10)));
    expect(days).toContain(LAST_DAY);
  });

  it("stops asking once the cinema's listings run out", async () => {
    const { asked } = await fetchWith(3);
    expect(asked.length).toBeLessThan(21);
  });
});
