import { describe, expect, it } from "vitest";
import { NotConfiguredError } from "../errors.ts";
import { espaiTexasProvider, texasVersion } from "./espaiTexas.ts";
import { ProviderParseError } from "./support.ts";
import { context, fakeModel, recordingLogger, stubFetcher } from "./testFetcher.ts";

const PROGRAMME = "https://espaitexas.cat/cartellera-cinema/";
const FILM = "https://espaitexas.cat/pelicula/rose/";
const BOOKING = "https://espaitexas.koobin.cat/ca/rose-vosc-20260328-1830";

const card = (title: string, href: string, tag: string, dates = "28/03/26 - 29/03/26"): string =>
  `<div class="espectacle"><div class="info"><h2 class="h3 title"><a href="${href}"> ${title} </a></h2>` +
  `<div class="d font-oswald">${tag}</div><div class="dates"> ${dates} </div></div></div>`;

const session = (day: string, time: string, href = BOOKING): string =>
  `<a class="session" href="${href}"><div class="session-date"><div> Dissabte</div><div> ${day}</div></div>` +
  `<div class="session-time"> ${time}</div></a>`;

const filmPage = (sessions: string): string =>
  `<article><h1 class="h2 title">ROSE</h1><div>/ VOSC</div><div class="sessions">${sessions}</div>` +
  `<div> Any: 2026 </div></article>`;

const reply = (...groups: [string, string[]][]) =>
  fakeModel({
    title: "ROSE",
    groups: groups.map(([date, times]) => ({ cinema: "", date, times })),
  });

describe("espaiTexasProvider", () => {
  it("publishes each card's sessions at Espai Texas, in the card's version, with the page's year", async () => {
    const { fetcher } = stubFetcher({
      [PROGRAMME]: card("ROSE", FILM, "/ VOSC"),
      [FILM]: filmPage(session("28/03/26", "18:30")),
    });
    const result = await espaiTexasProvider({ converse: reply(["28/03/26", ["18:30 L0"]]) }).fetch(
      context(fetcher),
    );
    expect(result.films).toEqual([
      {
        title: "ROSE",
        year: 2026,
        showings: [
          {
            cinema: "EspaiTexas",
            starts_at: "2026-03-28T18:30+01:00",
            version: "original",
            subtitle_lang: "ca",
            booking_url: BOOKING,
            labels: { version: "VOSC" },
          },
        ],
      },
    ]);
    expect(result.cinemas).toEqual({ EspaiTexas: { published_through: "2026-03-28" } });
  });

  it("reads a session whose date the model writes before its time", async () => {
    const { fetcher } = stubFetcher({
      [PROGRAMME]: card("ROSE", FILM, "/ VOSC"),
      [FILM]: filmPage(session("28/03/26", "18:30")),
    });
    const { films } = await espaiTexasProvider({
      converse: reply(["28/03/26 - 29/03/26", ["Dissabte 28/03/26 18:30 L0"]]),
    }).fetch(context(fetcher));
    expect(films[0]?.showings.map(({ starts_at }) => starts_at)).toEqual([
      "2026-03-28T18:30+01:00",
    ]);
  });

  it("skips a card with no dates without fetching its page or asking the model", async () => {
    const converse = reply();
    const { fetcher, requests } = stubFetcher({
      [PROGRAMME]: card("CONAN", "https://espaitexas.cat/pelicula/conan/", "/ VOSC", ""),
    });
    const { films, cinemas } = await espaiTexasProvider({ converse }).fetch(context(fetcher));
    expect(films).toEqual([]);
    expect(cinemas).toEqual({ EspaiTexas: {} });
    expect(requests.map(({ url }) => url)).toEqual([PROGRAMME]);
    expect(converse.calls).toBe(0);
  });

  it("leaves out showings of a version it can't read, and says so", async () => {
    const { log, events } = recordingLogger();
    const { fetcher } = stubFetcher({
      [PROGRAMME]: card("ROSE", FILM, "/ ESTRENA"),
      [FILM]: filmPage(session("28/03/26", "18:30")),
    });
    const { films } = await espaiTexasProvider({
      converse: reply(["28/03/26", ["18:30 L0"]]),
    }).fetch(context(fetcher, { log }));
    expect(films).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ event: "version_unknown" }));
  });

  it("fails when the programme page has no cards", async () => {
    const { fetcher } = stubFetcher({ [PROGRAMME]: "<main>Manteniment</main>" });
    await expect(espaiTexasProvider({ converse: reply() }).fetch(context(fetcher))).rejects.toThrow(
      ProviderParseError,
    );
  });

  it("needs the page reader's model", async () => {
    const { fetcher } = stubFetcher({});
    await expect(
      espaiTexasProvider({ converse: undefined }).fetch(context(fetcher)),
    ).rejects.toThrow(NotConfiguredError);
  });
});

describe("texasVersion", () => {
  it.each([
    ["/ VO", { version: "original" }],
    ["/ VOSC", { version: "original", subtitle_lang: "ca" }],
    ["/ VOSE", { version: "original", subtitle_lang: "es" }],
    ["/ V.O.S.I.", { version: "original", subtitle_lang: "en" }],
    ["/ DOB. CAT", { version: "dubbed", audio_lang: "other" }],
    ["/ DOB. CAST", { version: "dubbed", audio_lang: "other" }],
    ["/ FES-TE SOCI DEL CINEMA!", undefined],
    ["", undefined],
  ])("reads %j", (tag, expected) => {
    expect(texasVersion(tag)).toEqual(expected);
  });
});
