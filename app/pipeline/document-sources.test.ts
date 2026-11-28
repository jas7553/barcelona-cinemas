import { describe, expect, it } from "vitest";
import { addDays, cinemaDay, madridIso } from "../shared/madrid.ts";
import { buildDocument, cinemaFacts, type CinemaStatus, type DocumentFilm } from "./document.ts";
import { sourceCinemas } from "./providers/support.ts";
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

  // Mooby Balmes, 2026-11-28: the full programme through Thursday, then presales after a gap.
  it("publishes a cinema through its full programme, its presales listed after it", () => {
    const now = new Date("2026-11-28T10:00:00+01:00");
    const full = Array.from({ length: 6 }, (_, i) => addDays("2026-11-28", i));
    const presales = ["2026-12-10", "2026-12-15", "2026-12-16", "2026-12-17"];
    const showings = [...full, ...presales].map((day) => ({
      cinema: "Balmes",
      starts_at: madridIso(day, "20:00"),
      version: "original" as const,
    }));
    const reported = sourceCinemas(
      ["Balmes"],
      [{ film: { title: "Avatar", showings }, kinds: [] }],
      now,
    );
    const { listings } = buildDocument({
      now,
      cinemas,
      cinemaStatus: new Map([
        ...status,
        ["Balmes", { checked_at: now.toISOString(), ...reported["Balmes"] }],
      ]),
      films: [{ title: "Avatar", tmdb_id: 19995, original_lang: "en", showings }],
    });
    expect(listings.cinemas.find((c) => c.id === "balmes")?.published_through).toBe("2026-12-03");
    const days = listings.films.flatMap((f) =>
      f.showings.map((s) => cinemaDay(new Date(s.starts_at))),
    );
    expect(days).toEqual([...full, ...presales]);
  });
});
