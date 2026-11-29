import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Logger, LogFields } from "./log.ts";
import { secondaryProvider } from "./providers/secondary.ts";
import { sensacineProvider } from "./providers/sensacine.ts";
import { verdiProvider } from "./providers/verdi.ts";
import { loadRegistry } from "./registry.ts";
import {
  dedupShowings,
  normalizeTitle,
  preferOwnSource,
  reconcile,
  sameFilm,
  type ReconcileStage,
} from "./reconcile.ts";
import { canonicalPython, filmFromPython, toCanonicalPython } from "./testing/python.ts";
import type { ScrapedFilm, ScrapedShowing } from "./types.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));
}

function captureLog(): { log: Logger; events: LogFields[] } {
  const events: LogFields[] = [];
  const log: Logger = {
    info: (event, fields = {}) => events.push({ event, ...fields }),
    warn: vi.fn(),
    error: vi.fn(),
  };
  return { log, events };
}

interface ReconcileCase {
  movies: unknown[];
  stage?: ReconcileStage;
}

interface ReconcileGolden {
  result: unknown[];
  events: LogFields[];
}

describe("reconcile parity with Python", () => {
  const cases = readdirSync(new URL("recorded/inline/reconcile/", FIXTURES)).sort();

  it("has a golden for every recorded case, and a case for every golden", () => {
    const goldens = readdirSync(new URL("goldens/inline/reconcile/", FIXTURES))
      .map((file) => file.replace(/\.json$/, ""))
      .sort();
    expect(cases).toEqual(goldens);
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)("%s", (name) => {
    const { movies, stage } = readJson(
      `recorded/inline/reconcile/${name}/case.json`,
    ) as ReconcileCase;
    const golden = readJson(`goldens/inline/reconcile/${name}.json`) as ReconcileGolden;
    const { log, events } = captureLog();

    const result = reconcile(movies.map(filmFromPython), stage && { stage, log });

    expect(result.map(toCanonicalPython)).toEqual(golden.result.map(canonicalPython));
    expect(events).toEqual(golden.events);
  });

  it("matches the live recording's collection-stage reconcile", () => {
    const set = "goldens/live-2026-11-24";
    const provided = [
      ...(readJson(`${set}/verdi.json`) as unknown[]),
      ...(readJson(`${set}/sensacine.json`) as unknown[]),
    ];
    const golden = readJson(`${set}/reconciled.json`) as unknown[];
    expect(golden.length).toBeGreaterThan(0);

    const result = reconcile(provided.map(filmFromPython), {
      stage: "collection",
      log: captureLog().log,
    });

    expect(result.map(toCanonicalPython)).toEqual(golden.map(canonicalPython));
  });
});

const showing = (fields: Partial<ScrapedShowing> = {}): ScrapedShowing => ({
  cinema: "Verdi",
  starts_at: "2026-06-14T18:00+02:00",
  version: "original",
  ...fields,
});

const film = (title: string, fields: Partial<ScrapedFilm> = {}): ScrapedFilm => ({
  title,
  showings: [],
  ...fields,
});

describe("normalizeTitle", () => {
  it("folds case as Python's casefold does, beyond ASCII", () => {
    expect(normalizeTitle("Die Weiße Rose")).toBe(normalizeTitle("DIE WEISSE ROSE"));
    expect(normalizeTitle("ΟΔΥΣΣΕΑΣ")).toBe("οδυσσεασ");
  });

  it("collapses Unicode spaces between words but strips only ASCII ones at the edges", () => {
    expect(normalizeTitle("Perfect  Days")).toBe("perfect days");
    expect(normalizeTitle("«Perfect Days»")).toBe("«perfect days»");
  });
});

describe("sameFilm", () => {
  it("matches equal imdb ids whatever the titles", () => {
    expect(
      sameFilm(film("Dune", { imdb_id: "tt1" }), film("Dune: Part One", { imdb_id: "tt1" })),
    ).toBe(true);
  });

  it("never matches different imdb ids, even under one title", () => {
    expect(sameFilm(film("Dune", { imdb_id: "tt1" }), film("Dune", { imdb_id: "tt2" }))).toBe(
      false,
    );
  });

  it("falls back to the title when either lacks an imdb id", () => {
    expect(sameFilm(film("Dune", { imdb_id: "tt1" }), film("dune"))).toBe(true);
    expect(sameFilm(film("Dune"), film("Oppenheimer"))).toBe(false);
  });
});

describe("reconcile", () => {
  it("returns a lone film as it came, showings unsorted", () => {
    const late = showing({ starts_at: "2026-06-14T22:00+02:00" });
    const only = film("Dune", { showings: [late, showing()] });
    expect(reconcile([only])[0]).toBe(only);
  });

  it("keeps the base copy's labels and fills the ones it lacks", () => {
    const [merged] = reconcile([
      film("Dune", { showings: [showing({ labels: { version: "V.O.S.E." } })] }),
      film("Dune", { showings: [showing({ labels: { version: "original", format: "IMAX" } })] }),
    ]);
    expect(merged?.showings).toEqual([
      showing({ labels: { version: "V.O.S.E.", format: "IMAX" } }),
    ]);
  });
});

describe("dedupShowings", () => {
  const key = (s: ScrapedShowing): string => `${s.starts_at}|${s.cinema}`;

  it("leaves its inputs unmutated", () => {
    const premium = showing({ premium_format: "imax" });
    const linked = showing({ booking_url: "https://book" });
    dedupShowings([linked, premium], key);
    expect(linked).not.toHaveProperty("premium_format");
    expect(premium).not.toHaveProperty("booking_url");
  });

  it("keeps first-seen order", () => {
    const a = showing();
    const b = showing({ cinema: "Malda", starts_at: "2026-06-14T20:00+02:00" });
    expect(dedupShowings([a, b], key)).toEqual([a, b]);
  });

  it("names every copy's sources, once each", () => {
    const merged = dedupShowings(
      [
        showing({ sources: ["secondary"] }),
        showing({ sources: ["sensacine"] }),
        showing({ sources: ["secondary", "english_cinema_bcn"] }),
      ],
      key,
    );
    expect(merged.map(({ sources }) => sources)).toEqual([
      ["secondary", "sensacine", "english_cinema_bcn"],
    ]);
  });
});

describe("preferOwnSource", () => {
  const registry = loadRegistry();
  const MOOBY = secondaryProvider({ listingsUrl: undefined }).name;
  const SENSACINE = sensacineProvider().name;
  const VERDI = verdiProvider().name;
  const at = (
    cinema: string,
    time: string,
    sources: string[],
    fields: Partial<ScrapedShowing> = {},
  ) => showing({ cinema, starts_at: `2026-11-27T${time}+01:00`, sources, ...fields });
  const dub = { version: "dubbed", audio_lang: "other" } as const;

  // La La Land at Aribau: SensaCine files it under `dubbed`, Mooby lists it as VOSE.
  it("drops SensaCine's showing where a Mooby or Verdi cinema's own source lists the film then", () => {
    const own = [at("Aribau", "21:00", [MOOBY]), at("Verdi", "18:00", [VERDI])];
    const sensacine = [
      at("Aribau", "21:00", [SENSACINE], dub),
      at("Verdi", "18:00", [SENSACINE], dub),
    ];
    expect(preferOwnSource([...sensacine, ...own], registry)).toEqual(own);
  });

  it("keeps SensaCine's showings at a time the own source lists nothing", () => {
    const listed = [at("Aribau", "21:00", [MOOBY]), at("Aribau", "18:00", [SENSACINE], dub)];
    expect(preferOwnSource(listed, registry)).toEqual(listed);
  });

  it("keeps SensaCine's showings at a cinema without an own source", () => {
    const listed = [
      at("CinDiag", "21:00", [SENSACINE], dub),
      at("CinDiag", "21:00", ["english_cinema_bcn"]),
    ];
    expect(preferOwnSource(listed, registry)).toEqual(listed);
  });

  it("keeps a showing another source listed too, and the own source's every version", () => {
    const listed = [
      at("Glòries", "20:00", [MOOBY]),
      at("Glòries", "20:00", [MOOBY], dub),
      at("Glòries", "20:00", [SENSACINE, "english_cinema_bcn"]),
    ];
    expect(preferOwnSource(listed, registry)).toEqual(listed);
  });

  it("takes no other chain's source as a cinema's own", () => {
    const listed = [at("Aribau", "21:00", [VERDI]), at("Aribau", "21:00", [SENSACINE], dub)];
    expect(preferOwnSource(listed, registry)).toEqual(listed);
  });

  it("keeps every showing whose sources aren't named", () => {
    const listed = [at("Aribau", "21:00", [MOOBY]), at("Aribau", "21:00", [], dub), showing()];
    expect(preferOwnSource(listed, registry)).toEqual(listed);
  });
});
