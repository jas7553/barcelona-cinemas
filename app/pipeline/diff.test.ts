import { describe, expect, it } from "vitest";
import type { Cinema, Film, Listings } from "../shared/listings.ts";
import { diffDocuments } from "./diff.ts";

const cinema = (id: string, published_through?: string): Cinema => ({
  id,
  name: id,
  short_name: id,
  chain: "Independent",
  code: "Xx",
  neighborhood: "Gràcia",
  description: "Test cinema",
  lat: 41.4,
  lng: 2.15,
  place_id: "ChIJ_test_place_id_0000",
  website_url: "https://example.test/",
  coverage: "full",
  ...(published_through !== undefined && { published_through }),
});

const at = (cinema_id: string): Film["showings"][number] => ({
  cinema_id,
  starts_at: "2026-11-25T20:00+01:00",
  version: "original",
  audio: "en",
});

const film = (id: string, cinemas: string[], extra: Partial<Film> = {}): Film => ({
  id,
  title: `Film ${id}`,
  ...(/^\d+$/.test(id) && { tmdb_id: Number(id) }),
  showings: cinemas.map(at),
  ...extra,
});

const doc = (cinemas: Cinema[], films: Film[]): Listings => ({
  schema_version: 2,
  generated_at: "2026-11-24T05:00:00.000Z",
  cinemas,
  films,
});

const none = { answered: new Set<string>(), eventsExcluded: [] };

describe("diffDocuments", () => {
  it("lists films added and removed, following a film whose id changed", () => {
    const before = doc([cinema("verdi")], [film("1", ["verdi"]), film("alien", ["verdi"])]);
    const after = doc(
      [cinema("verdi")],
      [film("348", ["verdi"], { previous_ids: ["alien"] }), film("2", ["verdi"]), film("1", [])],
    );
    const diff = diffDocuments(before, after, none);
    expect(diff.films_added).toEqual(["2"]);
    expect(diff.films_removed).toEqual(["1"]);
    expect(diff.baseline).toBe(true);
  });

  it("counts showings per cinema before and now, and finds published-through going back", () => {
    const before = doc(
      [cinema("verdi", "2026-12-14"), cinema("malda", "2026-12-01")],
      [film("1", ["verdi", "verdi", "malda"])],
    );
    const after = doc(
      [cinema("verdi", "2026-12-10"), cinema("malda", "2026-12-02")],
      [film("1", ["verdi", "malda", "malda"])],
    );
    const diff = diffDocuments(before, after, none);
    expect(diff.showings_by_cinema).toEqual({ verdi: [2, 1], malda: [1, 2] });
    expect(diff.published_through_backwards).toEqual([
      { cinema: "verdi", before: "2026-12-14", after: "2026-12-10" },
    ]);
  });

  it("flags a cinema emptied only when its sources answered this run", () => {
    const before = doc([cinema("verdi"), cinema("malda")], [film("1", ["verdi", "malda"])]);
    const after = doc([cinema("verdi"), cinema("malda")], [film("1", [])]);
    const diff = diffDocuments(before, after, { answered: new Set(["verdi"]), eventsExcluded: [] });
    expect(diff.cinemas_emptied).toEqual(["verdi"]);
  });

  it("finds a matched film whose TMDb id changed this run, not one that changed before", () => {
    const before = doc([cinema("verdi")], [film("111", ["verdi"], { previous_ids: ["mirall"] })]);
    const after = doc(
      [cinema("verdi")],
      [film("222", ["verdi"], { title: "Mirall", previous_ids: ["111", "mirall"] })],
    );
    expect(diffDocuments(before, after, none).tmdb_id_changed).toEqual([
      { title: "Mirall", from: "111", to: "222" },
    ]);
  });

  it("lists unmatched titles now showing and the events left out", () => {
    const after = doc(
      [cinema("verdi")],
      [film("mirall", ["verdi"]), film("old", []), film("1", ["verdi"])],
    );
    const diff = diffDocuments(undefined, after, {
      answered: new Set(),
      eventsExcluded: ["The Royal Opera: Tosca"],
    });
    expect(diff.unmatched_titles).toEqual(["Film mirall"]);
    expect(diff.events_excluded).toEqual(["The Royal Opera: Tosca"]);
    expect(diff.baseline).toBe(false);
    expect(diff.films_added).toEqual(["mirall", "1"]);
  });
});
