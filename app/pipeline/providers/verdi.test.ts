import { describe, expect, it } from "vitest";
import { HttpError, PartialFetchError } from "../errors.ts";
import type { Collection, ProviderReport } from "../collect.ts";
import type { ScrapedFilm, ScrapedShowing } from "../types.ts";
import { context, recordingLogger, stubFetcher, TIMEOUT, type Page } from "./testFetcher.ts";
import { ProviderParseError } from "./support.ts";
import { placeSensacineVerdiSessions, salaMapFromFilms, verdiProvider } from "./verdi.ts";

const API = "https://barcelona.cines-verdi.com/api";
const EVENTS = `${API}/get-events`;
const SEATS = "https://verdibcn.admit-one.eu/seats";
const byImdbId = (id: string) => `${API}/get-event-by-imdbid/${id}`;

const performance = (code: string, time: string, available: unknown = false) => ({
  code,
  time,
  data: { tickets: { prices: ["600"] }, available },
});

const event = (overrides: Record<string, unknown> = {}) => ({
  imdbid: "tt12345678",
  title_locale_name: "Obsession",
  version: "V.O. SUB. CASTELLANO",
  subtype: "movie",
  wlanguagesubtitles: "Castellano",
  wfeatureversion: "Original Otras Lenguas",
  performances: [performance("1", "202603281830")],
  ...overrides,
});

const events = (...list: unknown[]) => JSON.stringify({ id: null, ts: 1, result: list });

const halls = (...sessions: [code: string, hall: string][]) =>
  JSON.stringify({
    result: {
      imdbid: "tt12345678",
      events: [
        {
          performances: sessions.map(([performance_code, hall_name]) => ({
            performance_code,
            hall_name,
          })),
        },
      ],
    },
  });

const fetchWith = async (pages: Record<string, Page>, overrides = {}) => {
  const { fetcher, requests } = stubFetcher(pages);
  const { log, events: logged } = recordingLogger();
  const result = await verdiProvider().fetch(context(fetcher, { log, ...overrides }));
  return { result, requests: requests.map(({ url }) => url), logged };
};

describe("verdiProvider", () => {
  it("places each session at the cinema its sala names, with its booking link", async () => {
    const { result } = await fetchWith({
      [EVENTS]: events(
        event({
          performances: [performance("1", "202603281830"), performance("2", "202603291130")],
        }),
      ),
      [byImdbId("tt12345678")]: halls(["1", "Sala 3"], ["2", "Sala C V.Park"]),
    });
    expect(result.films).toEqual([
      {
        title: "Obsession",
        imdb_id: "tt12345678",
        showings: [
          {
            cinema: "Verdi",
            starts_at: "2026-03-28T18:30+01:00",
            version: "original",
            subtitle_lang: "es",
            booking_url: `${SEATS}/1/`,
            labels: { version: "V.O. SUB. CASTELLANO" },
          },
          {
            cinema: "VP",
            starts_at: "2026-03-29T11:30+02:00",
            version: "original",
            subtitle_lang: "es",
            booking_url: `${SEATS}/2/`,
            labels: { version: "V.O. SUB. CASTELLANO" },
          },
        ],
      },
    ]);
  });

  it("marks a sold-out session and keeps it", async () => {
    const { result } = await fetchWith({
      [EVENTS]: events(
        event({
          performances: [performance("1", "202603281830"), performance("2", "202603282030", "2")],
        }),
      ),
      [byImdbId("tt12345678")]: halls(["1", "Sala 3"], ["2", "Sala 3"]),
    });
    expect(result.films[0]?.showings.map(({ sold_out }) => sold_out)).toEqual([undefined, true]);
  });

  it("reads a blank version from the subtitles, or without them from the original language", async () => {
    const { result, logged } = await fetchWith({
      [EVENTS]: events(
        event({ version: "" }),
        event({
          imdbid: "tt23456789",
          title_locale_name: "Burundanga",
          version: "",
          wlanguagesubtitles: "Sin subtítulos",
          wfeatureversion: "Original Catalán",
          performances: [performance("2", "202603282030")],
        }),
        event({
          imdbid: "tt34567890",
          title_locale_name: "Unsaid",
          version: "",
          wlanguagesubtitles: "Sin subtítulos",
          wfeatureversion: "Doblada Castellano",
          performances: [performance("3", "202603282130")],
        }),
      ),
      [byImdbId("tt12345678")]: halls(["1", "Sala 3"]),
      [byImdbId("tt23456789")]: halls(["2", "Sala 3"]),
      [byImdbId("tt34567890")]: halls(["3", "Sala 3"]),
    });
    expect(
      result.films.map(({ title, showings: [s] }) => [title, s?.labels?.version, s?.spoken]),
    ).toEqual([
      ["Obsession", "V.O. SUB. CASTELLANO", undefined],
      ["Burundanga", "CATALÁN", "ca"],
    ]);
    expect(logged.find(({ event }) => event === "version_unknown")?.fields).toMatchObject({
      showing_count: 1,
    });
  });

  it("takes the IMDb id's prefix, and none from an id too short to be a film's", async () => {
    const { result } = await fetchWith({
      [EVENTS]: events(
        event({ imdbid: "tt37304295-2", title_locale_name: "Sesión Teta: Fatherland" }),
        event({
          imdbid: "tt44892",
          title_locale_name: "MCIB: Cortometrajes",
          performances: [performance("2", "202603282030")],
        }),
      ),
      [byImdbId("tt37304295-2")]: halls(["1", "Sala 4"]),
      [byImdbId("tt44892")]: halls(["2", "Sala 1"]),
    });
    expect(result.films.map(({ title, imdb_id }) => [title, imdb_id])).toEqual([
      ["Sesión Teta: Fatherland", "tt37304295"],
      ["MCIB: Cortometrajes", undefined],
    ]);
  });

  it("lists a special session under its film's title when get-events has the film", async () => {
    const { result } = await fetchWith({
      [EVENTS]: events(
        event({ imdbid: "tt37304295-2", title_locale_name: "Sesión Teta: Fatherland" }),
        event({
          imdbid: "tt37304295",
          title_locale_name: "Fatherland",
          performances: [performance("2", "202603282030")],
        }),
      ),
      [byImdbId("tt37304295-2")]: halls(["1", "Sala 4"]),
      [byImdbId("tt37304295")]: halls(["2", "Sala 1"]),
    });
    expect(
      result.films.map(({ title, imdb_id, showings }) => [title, imdb_id, showings.length]),
    ).toEqual([["Fatherland", "tt37304295", 2]]);
  });

  it("counts the events and performances it can't read", async () => {
    const { result, logged } = await fetchWith({
      [EVENTS]: events(
        event({ performances: [performance("1", "202603281830"), { code: "2", time: "soon" }] }),
        event({ title_locale_name: " " }),
      ),
      [byImdbId("tt12345678")]: halls(["1", "Sala 3"]),
    });
    expect(result.films[0]?.showings).toHaveLength(1);
    expect(logged.find(({ event }) => event === "verdi_unreadable")?.fields).toEqual({
      provider: "verdi",
      event_count: 1,
      performance_count: 1,
    });
    expect(logged.map(({ event }) => event)).not.toContain("provider_partial_failure");
  });

  it("merges a title's versions, looking its salas up once", async () => {
    const { result, requests } = await fetchWith({
      [EVENTS]: events(
        event({ version: "CASTELLANO" }),
        event({ performances: [performance("2", "202603282030")] }),
      ),
      [byImdbId("tt12345678")]: halls(["1", "Sala B V.Park"], ["2", "Sala 2"]),
    });
    expect(result.films).toHaveLength(1);
    expect(result.films[0]?.showings.map(({ cinema, spoken }) => [cinema, spoken])).toEqual([
      ["VP", "es"],
      ["Verdi", undefined],
    ]);
    expect(requests).toEqual([EVENTS, byImdbId("tt12345678")]);
  });

  it("leaves an opera out, says so, and looks up no sala for it", async () => {
    const { result, requests, logged } = await fetchWith({
      [EVENTS]: events(
        event({ title_locale_name: "Andrea Chénier", version: "OPERA", subtype: "opera" }),
      ),
    });
    expect(result.films).toEqual([]);
    expect(requests).toEqual([EVENTS]);
    expect(logged.find(({ event }) => event === "events_excluded")?.fields).toMatchObject({
      titles: ["Andrea Chénier"],
    });
  });

  it("takes salas from the previous films and looks up only events with a session they lack", async () => {
    const previousFilms: ScrapedFilm[] = [
      {
        title: "T",
        showings: [
          {
            cinema: "VP",
            starts_at: "2026-03-27T18:30+01:00",
            version: "original",
            booking_url: `${SEATS}/1/`,
          },
        ],
      },
    ];
    const { result, requests } = await fetchWith(
      {
        [EVENTS]: events(
          event(),
          event({
            imdbid: "tt23456789",
            title_locale_name: "Other",
            performances: [performance("2", "202603282030")],
          }),
        ),
        [byImdbId("tt23456789")]: halls(["2", "Sala 1"]),
      },
      { previousFilms },
    );
    expect(result.films.map(({ showings: [s] }) => s?.cinema)).toEqual(["VP", "Verdi"]);
    expect(requests).toEqual([EVENTS, byImdbId("tt23456789")]);
  });

  const fiveFilms = (lookup: Page): Record<string, Page> => ({
    [EVENTS]: events(
      ...["1", "2", "3", "4", "5"].map((n) =>
        event({
          imdbid: `tt1000000${n}`,
          title_locale_name: `Film ${n}`,
          performances: [performance(n, "202603282030")],
        }),
      ),
    ),
    ...Object.fromEntries(
      ["1", "2", "3", "4"].map((n) => [byImdbId(`tt1000000${n}`), halls([n, "Sala 1"])]),
    ),
    [byImdbId("tt10000005")]: lookup,
  });

  it("leaves out an event whose lookup fails, or names no sala, and counts its sessions", async () => {
    for (const lookup of [TIMEOUT, halls(["9", "Sala 1"])] as Page[]) {
      const { result, logged } = await fetchWith(fiveFilms(lookup));
      expect(result.films).toHaveLength(4);
      expect(
        logged.find(({ event }) => event === "provider_partial_failure")?.fields,
      ).toMatchObject({ kind: "showtimes without a sala", failed_count: 1, total_count: 5 });
    }
  });

  it("repeats only the failed lookups when the same provider fetches again", async () => {
    const stub = stubFetcher(fiveFilms(TIMEOUT));
    const provider = verdiProvider();
    await provider.fetch(context(stub.fetcher));
    stub.requests.length = 0;
    await provider.fetch(context(stub.fetcher));
    expect(stub.requests.map(({ url }) => url)).toEqual([EVENTS, byImdbId("tt10000005")]);
  });

  it("fails when most sessions have no sala", async () => {
    const { fetcher } = stubFetcher({
      [EVENTS]: events(
        event({
          performances: [performance("1", "202603281830"), performance("2", "202603282030")],
        }),
      ),
      [byImdbId("tt12345678")]: { status: 500 },
    });
    await expect(verdiProvider().fetch(context(fetcher))).rejects.toBeInstanceOf(PartialFetchError);
  });

  it("fails when get-events does, or isn't the events", async () => {
    const down = stubFetcher({ [EVENTS]: { status: 503 } });
    await expect(verdiProvider().fetch(context(down.fetcher))).rejects.toBeInstanceOf(HttpError);
    for (const body of ["<html></html>", JSON.stringify({ result: "none" })]) {
      const { fetcher } = stubFetcher({ [EVENTS]: body });
      await expect(verdiProvider().fetch(context(fetcher))).rejects.toBeInstanceOf(
        ProviderParseError,
      );
    }
  });

  it("keeps get-events as the entry page for diagnostics", async () => {
    const { result } = await fetchWith({ [EVENTS]: events() });
    expect(result).toMatchObject({ films: [], entry: { url: EVENTS, status: 200 } });
  });

  describe("published through", () => {
    const now = new Date("2026-03-28T10:00:00+01:00");
    const pages = (otherStart: string) => ({
      [EVENTS]: events(
        event({
          performances: ["28", "29", "30", "31"].map((day, i) =>
            performance(String(i + 1), `202603${day}1830`),
          ),
        }),
        event({
          imdbid: "tt23456789",
          title_locale_name: "Other",
          performances: [performance("9", otherStart)],
        }),
      ),
      [byImdbId("tt12345678")]: halls(
        ["1", "Sala 1"],
        ["2", "Sala 1"],
        ["3", "Sala 1"],
        ["4", "Sala 1"],
      ),
      [byImdbId("tt23456789")]: { status: 500 },
    });

    it("stops both cinemas the day before a session yet to start whose sala is unknown", async () => {
      const { result } = await fetchWith(pages("202603301600"), { now });
      expect(result.cinemas).toEqual({
        Verdi: { published_through: "2026-03-29", lost_from: "2026-03-30" },
        VP: { lost_from: "2026-03-30" },
      });
    });

    it("isn't cut by a started session without a sala", async () => {
      const { result } = await fetchWith(pages("202603280900"), { now });
      expect(result.cinemas).toEqual({ Verdi: { published_through: "2026-03-31" }, VP: {} });
    });
  });
});

describe("salaMapFromFilms", () => {
  const film = (showings: { cinema: string; booking_url?: string }[]): ScrapedFilm => ({
    title: "T",
    showings: showings.map((s) => ({
      starts_at: "2026-07-28T20:00+02:00",
      version: "original",
      ...s,
    })),
  });

  it("reads session codes from Verdi and Verdi Park booking URLs", () => {
    expect(
      salaMapFromFilms([
        film([
          { cinema: "Verdi", booking_url: `${SEATS}/500001/` },
          { cinema: "VP", booking_url: `${SEATS}/500002/` },
        ]),
      ]),
    ).toEqual(
      new Map([
        ["500001", "Verdi"],
        ["500002", "VP"],
      ]),
    );
  });

  it("ignores other cinemas, foreign URLs and showings without one", () => {
    expect(
      salaMapFromFilms([
        film([
          { cinema: "Renoir", booking_url: `${SEATS}/600001/` },
          { cinema: "Verdi", booking_url: "https://example.com/seats/600002/" },
          { cinema: "Verdi" },
        ]),
      ]).size,
    ).toBe(0);
  });
});

describe("placeSensacineVerdiSessions", () => {
  const LATER = "2026-03-28T20:00+01:00";
  const bookingPage = (sala: string) =>
    `<p class="font-display text-sm">Cines Verdi Barcelona | ${sala}</p>`;
  const listed = (code: string, starts_at = LATER, sources = ["sensacine"]): ScrapedShowing => ({
    cinema: "Verdi",
    starts_at,
    version: "original",
    booking_url: `${SEATS}/${code}`,
    sources,
  });
  const report = (provider: string, source: ProviderReport["source"]): ProviderReport => ({
    provider,
    source,
    attempts: 1,
    duration_ms: 0,
    film_count: 0,
    showing_count: 0,
  });
  const collection = (showings: ScrapedShowing[], verdi: ProviderReport["source"]): Collection => ({
    films: [{ title: "Film", showings }],
    snapshots: {
      sensacine: {
        fetched_at: "2026-03-28T09:00:00.000Z",
        films: [{ title: "Film", showings }],
      },
    },
    providers: [report("verdi", verdi), report("sensacine", "fresh")],
    cinemaStatus: new Map(),
  });
  const place = async (
    input: Collection,
    pages: Record<string, Page>,
    previousFilms: ScrapedFilm[] = [],
  ) => {
    const { fetcher, requests } = stubFetcher(pages);
    const placed = await placeSensacineVerdiSessions(input, context(fetcher, { previousFilms }));
    const at = (films: readonly ScrapedFilm[]) =>
      films.flatMap(({ showings }) =>
        showings.map(({ cinema, booking_url }) => [cinema, booking_url]),
      );
    return {
      films: at(placed.films),
      snapshot: at(placed.snapshots["sensacine"]?.films ?? []),
      requests: requests.map(({ url }) => url),
    };
  };

  it("leaves SensaCine's sessions to the verdi provider's fresh listings", async () => {
    const input = collection([listed("100")], "fresh");
    const { fetcher, requests } = stubFetcher({});
    expect(await placeSensacineVerdiSessions(input, context(fetcher))).toBe(input);
    expect(requests).toEqual([]);
  });

  it("without them, places each session by the sala its booking page names", async () => {
    const { films, snapshot, requests } = await place(
      collection([listed("100"), listed("101")], "none"),
      {
        [`${SEATS}/100/`]: bookingPage("Sala C V.Park"),
        [`${SEATS}/101/`]: bookingPage("Sala 3"),
      },
    );
    const placed = [
      ["VP", `${SEATS}/100/`],
      ["Verdi", `${SEATS}/101/`],
    ];
    expect(films).toEqual(placed);
    expect(snapshot).toEqual(placed);
    expect(requests.sort()).toEqual([`${SEATS}/100/`, `${SEATS}/101/`]);
  });

  it("asks for no page of a session the previous refresh's films place", async () => {
    const previous: ScrapedFilm = {
      title: "Film",
      showings: [{ ...listed("100"), cinema: "VP", booking_url: `${SEATS}/100/` }],
    };
    const { films, requests } = await place(collection([listed("100")], "fallback"), {}, [
      previous,
    ]);
    expect(films).toEqual([["VP", `${SEATS}/100/`]]);
    expect(requests).toEqual([]);
  });

  it("keeps at Verdi, to ask again next time, a session whose page names no sala or fails", async () => {
    const { films, snapshot } = await place(collection([listed("100"), listed("101")], "none"), {
      [`${SEATS}/100/`]: "<p>Sessió no seleccionada o expirada.</p>",
    });
    const unplaced = [
      ["Verdi", `${SEATS}/100`],
      ["Verdi", `${SEATS}/101`],
    ];
    expect(films).toEqual(unplaced);
    expect(snapshot).toEqual(unplaced);
  });

  it("asks for no started session, nor another source's", async () => {
    const { requests } = await place(
      collection(
        [listed("100", "2026-03-28T09:00+01:00"), listed("101", LATER, ["english_cinema_bcn"])],
        "none",
      ),
      {},
    );
    expect(requests).toEqual([]);
  });

  it("asks for at most 24 pages a refresh", async () => {
    const showings = Array.from({ length: 30 }, (_, i) => listed(String(100 + i)));
    const { requests } = await place(collection(showings, "none"), {});
    expect(requests).toHaveLength(24);
  });
});
