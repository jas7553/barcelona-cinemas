import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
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
} from "./reconcile.ts";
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
  movies: ScrapedFilm[];
}

describe("reconcile, replaying the recorded cases", () => {
  const cases = readdirSync(new URL("recorded/inline/reconcile/", FIXTURES)).sort();

  it.each(cases)("%s", async (name) => {
    const { movies } = readJson(`recorded/inline/reconcile/${name}/case.json`) as ReconcileCase;
    const { log, events } = captureLog();

    const films = reconcile(movies, log);

    await expect(`${JSON.stringify({ films, events }, null, 2)}\n`).toMatchFileSnapshot(
      fileURLToPath(new URL(`snapshots/reconcile/${name}.json`, FIXTURES)),
    );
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
  it("folds case beyond ASCII", () => {
    expect(normalizeTitle("Die Weiße Rose")).toBe(normalizeTitle("DIE WEISSE ROSE"));
    expect(normalizeTitle("ΟΔΥΣΣΕΑΣ")).toBe("οδυσσεασ");
  });

  it("collapses Unicode spaces between words", () => {
    expect(normalizeTitle("Perfect \u00a0 Days")).toBe("perfect days");
  });

  it("strips punctuation and symbols at the edges, not inside", () => {
    expect(normalizeTitle("«Perfect Days»")).toBe("perfect days");
    expect(normalizeTitle("¡Ay, Carmela!")).toBe(normalizeTitle("Ay, Carmela"));
    expect(normalizeTitle("Se7en™")).toBe("se7en");
    expect(normalizeTitle("M*A*S*H")).toBe("m*a*s*h");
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

  it("keeps a sold-out mark from any copy", () => {
    for (const copies of [
      [showing({ sold_out: true }), showing()],
      [showing(), showing({ sold_out: true })],
    ]) {
      expect(dedupShowings(copies, key).map(({ sold_out }) => sold_out)).toEqual([true]);
    }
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

  // Seat 223415 is in Verdi Park's Sala C; SensaCine and the English feed list it under Verdi.
  it("drops another source's copy of a booking link the own source lists at another cinema", () => {
    const seat = "https://verdibcn.admit-one.eu/seats/223415";
    const own = [at("VP", "11:30", [VERDI], { booking_url: `${seat}/` })];
    const others = [
      at("Verdi", "11:30", [SENSACINE], { booking_url: seat }),
      at("Verdi", "11:30", [SENSACINE, "english_cinema_bcn"], { booking_url: seat }),
    ];
    expect(preferOwnSource([...others, ...own], registry)).toEqual(own);
  });

  it("drops a copy of a booking link an own source lists for another film", () => {
    const seat = "https://verdibcn.admit-one.eu/seats/221675";
    const listed = [at("Verdi", "20:15", [SENSACINE], { booking_url: seat })];
    expect(preferOwnSource(listed, registry, new Set([seat]))).toEqual([]);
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
