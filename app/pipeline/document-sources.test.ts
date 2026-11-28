import { describe, expect, it } from "vitest";
import { madridIso } from "../shared/madrid.ts";
import { buildDocument, cinemaFacts, type CinemaStatus, type DocumentFilm } from "./document.ts";
import { loadRegistry } from "./registry.ts";

const NOW = new Date("2026-11-27T10:00:00+01:00");
const START = madridIso("2026-11-27", "21:00");
const cinemas = cinemaFacts(loadRegistry());
const status = new Map<string, CinemaStatus>(
  [...cinemas.keys()].map((key) => [key, { checked_at: NOW.toISOString() }]),
);

const film = (title: string, showing: DocumentFilm["showings"][number]): DocumentFilm => ({
  title,
  tmdb_id: 313369,
  original_lang: "en",
  showings: [showing],
});

describe("buildDocument across sources", () => {
  // Mooby lists it as "La La Land", SensaCine as "La ciudad de las estrellas. La La Land": one
  // TMDb match, two films until the document groups them.
  it("lists a showing the cinema's own source and SensaCine disagree on as the own source has it", () => {
    const { listings } = buildDocument({
      now: NOW,
      cinemas,
      cinemaStatus: status,
      films: [
        film("La ciudad de las estrellas. La La Land", {
          cinema: "Aribau",
          starts_at: START,
          version: "dubbed",
          audio_lang: "other",
          sources: ["sensacine"],
        }),
        film("La La Land", {
          cinema: "Aribau",
          starts_at: START,
          version: "original",
          sources: ["secondary"],
        }),
      ],
    });
    expect(listings.films.flatMap(({ showings }) => showings)).toEqual([
      { cinema_id: "aribau", starts_at: START, version: "original", audio: "en" },
    ]);
  });
});
