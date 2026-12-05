import { describe, expect, it } from "vitest";
import { recordingLogger } from "./providers/testFetcher.ts";
import { readDocument, readState, serializeState, type RefreshState } from "./state.ts";
import type { PreviousEnrichment } from "./tmdb.ts";

/** Every field: a field the state schema forgot would fail the round trip. */
const ENRICHED: Required<PreviousEnrichment> = {
  title: "Alien",
  imdb_id: "tt0078748",
  year: 1979,
  tmdb_id: 348,
  poster_url: "https://image.tmdb.org/t/p/w342/alien.jpg",
  backdrop_url: "https://image.tmdb.org/t/p/w1280/alien.jpg",
  trailer_url: "https://www.youtube.com/watch?v=LjLamj-b0I8",
  synopsis: "In space no one can hear you scream.",
  tagline: "In space no one can hear you scream.",
  rating: 8.2,
  vote_count: 15000,
  popularity: 40.5,
  runtime_mins: 117,
  genres: ["Horror", "Science Fiction"],
  director: "Ridley Scott",
  cast: ["Sigourney Weaver"],
  english_title: "Alien",
  original_lang: "en",
  enriched_at: "2026-11-24T05:00:00.000Z",
  tmdb_match_version: 4,
  details_at: "2026-11-25T05:00:00.000Z",
};

const STATE: RefreshState = {
  snapshots: {
    verdi: {
      fetched_at: "2026-11-24T05:00:00.000Z",
      films: [
        {
          title: "Alien",
          showings: [
            {
              cinema: "Verdi",
              starts_at: "2026-11-25T20:00+01:00",
              version: "original",
              audio_lang: "en",
              labels: { version: "V.O.S.E." },
            },
          ],
        },
      ],
      cinemas: { Verdi: { published_through: "2026-12-14" }, VP: {} },
      readings: {
        "0123abcd": {
          day: "2026-11-24",
          title: "Alien",
          imdb_id: "tt0078748",
          showings: [
            {
              cinema: "",
              date: "2026-11-25",
              time: "20:00",
              labels: ["V.O.S.E."],
              booking_url: "https://tickets.test/seats/1/",
            },
          ],
        },
      },
    },
  },
  enrichment: [ENRICHED, { title: "Unknown film", enriched_at: "2026-11-24T05:00:00.000Z" }],
  document: {
    last_showing: { "348": "2026-11-25T20:00+01:00" },
    listed_titles: { "348": ["Alien"] },
  },
};

describe("readState", () => {
  it("reads back the state a run wrote", () => {
    expect(readState(serializeState(STATE), recordingLogger().log)).toEqual(STATE);
  });

  it.each([
    ["missing", undefined, "missing"],
    ["not JSON", "{", "invalid"],
    ["another schema version", JSON.stringify({ ...STATE, schema_version: 2 }), "invalid"],
    [
      "a snapshot without films",
      serializeState({ ...STATE, snapshots: { verdi: {} } } as never),
      "invalid",
    ],
  ])("is a logged cold start when %s", (_, text, reason) => {
    const { log, events } = recordingLogger();
    expect(readState(text, log)).toBeUndefined();
    expect(events.map(({ event }) => event)).toEqual(["state_cold_start"]);
    expect(events[0]?.fields).toMatchObject({ reason });
  });

  it("drops unreadable readings, which only means the pages are read again", () => {
    const text = serializeState({
      ...STATE,
      snapshots: { verdi: { ...STATE.snapshots["verdi"], readings: { k: { day: "x" } } } },
    } as never);
    const state = readState(text, recordingLogger().log);
    expect(state?.snapshots["verdi"]?.readings).toEqual({});
    expect(state?.snapshots["verdi"]?.films).toEqual(STATE.snapshots["verdi"]?.films);
  });

  it("drops a malformed enrichment entry, which is then looked up again", () => {
    const text = serializeState({ ...STATE, enrichment: [ENRICHED, { title: "" }] });
    expect(readState(text, recordingLogger().log)?.enrichment).toEqual([ENRICHED]);
  });
});

describe("readDocument", () => {
  it("is undefined, logged, when the document is missing or isn't valid", () => {
    const { log, events } = recordingLogger();
    expect(readDocument(undefined, log)).toBeUndefined();
    expect(readDocument(JSON.stringify({ schema_version: 2 }), log)).toBeUndefined();
    expect(events.map(({ event }) => event)).toEqual([
      "previous_document_missing",
      "previous_document_invalid",
    ]);
  });
});
