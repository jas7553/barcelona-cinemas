import { describe, expect, it } from "vitest";
import {
  extractShops,
  fillTemplate,
  parseShops,
  secondaryProvider,
  secondaryVersion,
} from "./secondary.ts";
import { ProviderParseError } from "./support.ts";
import { context, recordingLogger, stubFetcher, testRegistry } from "./testFetcher.ts";

const LISTINGS = "https://secondary.example.test/";

const page = (shops: unknown): string =>
  `<script>window.shops = ${JSON.stringify(shops)};</script>`;
const listing = (text: string) => ({ url: LISTINGS, text });

const performance = {
  schedule_date: "20260329",
  time: "20260329183000",
  performance_code: "187518",
};
const event = (language: string, subtitles: string, name = "Film", version = "VOSE") => ({
  name,
  imdbid: "tt1",
  version,
  language,
  subtitles_lang: subtitles,
  performances: [performance],
});
const aribau = (events: unknown[], extra: object = {}) => ({
  label: "ARIBAU",
  code: "BAL-ARIBAU",
  shop_url: "https://t.test/?perfCode=%s&language=%s&theatre=%s",
  events,
  ...extra,
});

describe("extractShops", () => {
  it("fails on a page without the blob, or with one that is not JSON", () => {
    expect(() => extractShops(listing("<html></html>"))).toThrow(ProviderParseError);
    expect(() => extractShops(listing("window.shops = {nope};"))).toThrow(
      "Could not decode shops payload",
    );
  });
});

describe("fillTemplate", () => {
  it("fills the three slots in order by replacement, so a pre-encoded %20 is harmless", () => {
    expect(fillTemplate("https://t.test/a%20b?p=%s&l=%s&t=%s", ["1", "ENG", "BAL"])).toBe(
      "https://t.test/a%20b?p=1&l=ENG&t=BAL",
    );
  });

  it("inserts a value literally, even one with replacement patterns in it", () => {
    expect(fillTemplate("%s-%s-%s", ["$&", "$1", "x"])).toBe("$&-$1-x");
  });
});

describe("parseShops", () => {
  const parse = (shops: object) =>
    parseShops(extractShops(listing(page(shops))), testRegistry, recordingLogger().log).films.map(
      ({ film }) => film,
    );

  it("keeps events in every language with their raw labels", () => {
    const films = parse({
      1: aribau([
        event("Anglès", "Español"),
        event("Japonès", "English"),
        event("Español", "", "Film", "DOBLADA ESP"),
      ]),
    });
    expect(films.map(({ title, showings }) => [title, showings[0]?.labels])).toEqual([
      ["Film", { version: "VOSE", audio: "Anglès", subtitles: "Español" }],
      ["Film", { version: "VOSE", audio: "Japonès", subtitles: "English" }],
      ["Film", { version: "DOBLADA ESP", audio: "Español" }],
    ]);
    expect(films.map(({ showings }) => showings[0]?.version)).toEqual([
      "original",
      "original",
      "dubbed",
    ]);
  });

  it("takes the version from an original-version tag closing the title when the label is blank", () => {
    const films = parse({
      1: aribau([
        {
          ...event("", "", "Call Me by Your Name", ""),
          locale_title: "Call Me by Your Name (VOSE)",
        },
        { ...event("", "", "Talk", ""), locale_title: "Talk (in English)" },
      ]),
    });
    expect(films.map(({ title, showings }) => [title, showings[0]?.version])).toEqual([
      ["Call Me by Your Name", "original"],
      ["Talk", undefined],
    ]);
  });

  it("reads a language given as null as one that isn't English", () => {
    const [film] = parse({ 1: aribau([{ ...event("", ""), language: null }]) });
    expect(film?.showings[0]?.audio_lang).toBe("other");
  });

  it("names the language heard for a plain ESP or CAT version, and no other", () => {
    const films = parse({
      1: aribau([
        event("Espanyol,", "", "El mal padre", "ESP"),
        event("Català\t", "", "Film", "CAT"),
        event("Espanyol,", "", "Dune", "DOBLADA ESP"),
      ]),
    });
    expect(films.map(({ showings }) => showings[0]?.spoken)).toEqual(["es", "ca", undefined]);
  });

  it("keeps each event's categories as its kinds", () => {
    const { films } = parseShops(
      extractShops(
        listing(
          page({
            1: aribau([{ ...event("", ""), keywords: "Eventos,Opera y Ballet" }, event("", "")]),
          }),
        ),
      ),
      testRegistry,
      recordingLogger().log,
    );
    expect(films.map(({ kinds }) => kinds)).toEqual([["Eventos", "Opera y Ballet"], []]);
  });

  it("books by the template only when it has three slots and the shop has a code", () => {
    const url = (shop: object) =>
      parse({ 1: aribau([event("English", "")], shop) })[0]?.showings[0]?.booking_url;
    expect(url({})).toBe("https://t.test/?perfCode=187518&language=ENG&theatre=BAL-ARIBAU");
    expect(url({ shop_url: "https://t.test/?perfCode=%s&language=%s" })).toBeUndefined();
    expect(url({ code: "" })).toBeUndefined();
  });

  it("skips a shop it can't name, and logs the labels it was given", () => {
    const { log, events } = recordingLogger();
    const films = parseShops(
      extractShops(
        listing(page({ 1: { label: "NOWHERE", slug: "/x", events: [event("English", "")] } })),
      ),
      testRegistry,
      log,
    );
    expect(films).toEqual({ films: [], cinemas: [] });
    expect(events[0]).toEqual({
      event: "unrecognized_cinema_labels",
      fields: { provider: "secondary", labels: ["/x", "NOWHERE"] },
    });
  });

  it("ignores events without a title or performances, and unreadable performances", () => {
    const bare = { ...event("English", ""), performances: [] };
    const bad = { ...event("English", ""), performances: [{ schedule_date: "2026", time: "x" }] };
    expect(
      parse({ 1: aribau([bare, { ...event("English", ""), name: " " }, bad, "text"]) }),
    ).toEqual([]);
  });
});

// Labels from the live feed with no version: its own title calls them VOSE ("Los inmortales (VOSE)").
describe("secondaryVersion without a version label", () => {
  it.each<[string, string, ReturnType<typeof secondaryVersion>]>([
    ["Anglès", "Español", { version: "original", audio_lang: "en" }],
    ["Coreano,", "Inglés", { version: "original", audio_lang: "other" }],
  ])("reads language %j with subtitles %j as the original version", (language, subtitles, want) => {
    expect(secondaryVersion({ version: "", language, subtitles })).toEqual(want);
  });

  it("can't read a language without subtitles: the label may be a dub's", () => {
    expect(secondaryVersion({ version: "", language: "Anglès", subtitles: "" })).toBeUndefined();
  });
});

describe("secondaryProvider", () => {
  it("asks with the 20 s timeout and keeps the entry page", async () => {
    const { fetcher, requests } = stubFetcher({
      [LISTINGS]: page({ 1: aribau([event("Anglès", "")]) }),
    });
    const result = await secondaryProvider({ listingsUrl: LISTINGS }).fetch(context(fetcher));
    expect(requests).toEqual([{ url: LISTINGS, timeoutMs: 20_000 }]);
    expect(result.entry?.status).toBe(200);
  });

  it("keeps every language, leaves out events and unread versions, and reports each cinema's films", async () => {
    const later = { ...performance, schedule_date: "20260330", time: "20260330203000" };
    const opera = {
      ...event("Italiano,", "Español", "The Royal Opera: Tosca"),
      keywords: "Eventos,Opera y Ballet",
      performances: [later],
    };
    const { fetcher } = stubFetcher({
      [LISTINGS]: page({
        1: aribau([
          event("Anglès", "Español", "English"),
          { ...event("Espanyol,", "", "Dubbed", "DOBLADA ESP"), imdbid: "tt2" },
          event("", "", "Unlabelled", ""),
          opera,
        ]),
        2: { label: "BALMES", code: "BAL-BALMES", events: [] },
      }),
    });
    const { log, events } = recordingLogger();
    const result = await secondaryProvider({ listingsUrl: LISTINGS }).fetch(
      context(fetcher, { log }),
    );
    expect(result.films.map(({ title }) => title)).toEqual(["English", "Dubbed"]);
    // The opera on the 30th doesn't count.
    expect(result.cinemas).toEqual({ Aribau: { published_through: "2026-03-29" }, Balmes: {} });
    expect(events.find(({ event: name }) => name === "events_excluded")?.fields).toEqual({
      provider: "secondary",
      titles: ["The Royal Opera: Tosca"],
    });
  });

  it("fails without a listings URL", async () => {
    await expect(
      secondaryProvider({ listingsUrl: undefined }).fetch(context(stubFetcher({}).fetcher)),
    ).rejects.toThrow("SECONDARY_LISTINGS_URL");
  });
});
