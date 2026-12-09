import { describe, expect, it } from "vitest";
import { parseRefs, readPage, type Converse } from "./reader.ts";

const TODAY = "2026-11-28";

const PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@type": "Movie",
  name: "Obsession",
  sameAs: ["https://www.imdb.com/title/tt12345678/"],
})}</script></head><body><h1>Obsessió</h1>
<div>dissabte 28 de novembre</div>
<a href="https://tickets.test/seats/1/"><time>20:20</time> <small>V.O. SUB. CASTELLÀ</small></a>
<a href="https://tickets.test/seats/2/"><time>22:25</time></a>
</body></html>`;

/** A model that answers each call with the next of `replies`, recording what it was sent. */
function model(...replies: unknown[]): { converse: Converse; sent: string[]; system: string[] } {
  const sent: string[] = [];
  const system: string[] = [];
  let call = 0;
  const converse: Converse = (request) => {
    sent.push(JSON.stringify(request.messages.at(-1)));
    system.push(request.system);
    const input = replies[Math.min(call, replies.length - 1)];
    call += 1;
    return Promise.resolve({
      content: [{ toolUse: { toolUseId: `t${String(call)}`, name: "record_showings", input } }],
      usage: { inputTokens: 100, outputTokens: 10 },
    });
  };
  return { converse, sent, system };
}

const reply = (times: string, cinema = "") => ({ title: "Obsessió", groups: [{ cinema, times }] });

describe("parseRefs", () => {
  it("expands ranges and keeps what isn't a reference", () => {
    expect(parseRefs("T3-T5, T9,T10-11 X2 T4-T2 T12 – T13")).toEqual([
      3,
      4,
      5,
      9,
      10,
      11,
      "X2",
      "T4-T2",
      12,
      13,
    ]);
    expect(parseRefs("T0-T4294967296")).toEqual(["T0-T4294967296"]);
  });
});

describe("readPage", () => {
  it("sends the page with numbered showtimes and takes each one's date, time, label and link from it", async () => {
    const { converse, sent, system } = model(reply("T0-T1"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(reading).toMatchObject({
      title: "Obsession",
      imdbId: "tt12345678",
      problems: [],
      usage: { calls: 1, inputTokens: 100, outputTokens: 10 },
    });
    expect(reading.showings).toEqual([
      {
        cinema: "",
        date: "2026-11-28",
        time: "20:20",
        labels: ["V.O. SUB. CASTELLÀ"],
        booking_url: "https://tickets.test/seats/1/",
      },
      {
        cinema: "",
        date: "2026-11-28",
        time: "22:25",
        labels: [],
        booking_url: "https://tickets.test/seats/2/",
      },
    ]);
    expect(sent[0]).toContain('<a href=\\"L0\\" id=\\"T0\\">');
    expect(sent[0]).not.toContain("tickets.test");
    expect(system[0]).toContain("Each showtime element has an id T0, T1…");
    expect(system[0]).not.toContain(TODAY);
  });

  it("reads each showtime's cinema from the heading it names", async () => {
    const page = `<body><h1>Alien</h1>
<div><h3><a>Verdi</a></h3><a data-showtime-label="Sat 28 Nov 18:00">18:00</a></div>
<div><h3><a>Mooby Balmes</a></h3><a data-showtime-label="Sun 29 Nov 21:00">21:00 Atmos</a></div></body>`;
    const answer = {
      title: "Alien",
      groups: [
        { cinema: "C1", times: "T0" },
        { cinema: "C2", times: "T1" },
      ],
    };
    const reading = await readPage(model(answer).converse, page, TODAY);
    expect(reading.showings).toEqual([
      { cinema: "Verdi", date: "2026-11-28", time: "18:00", labels: [] },
      { cinema: "Mooby Balmes", date: "2026-11-29", time: "21:00", labels: ["Atmos"] },
    ]);
  });

  it("accepts a cinema named verbatim when the page shows it", async () => {
    const page = `<body><h1>Alien</h1><p>Cinemes Verdi</p><a data-showtime-label="Sat 28 Nov 18:00">18:00</a></body>`;
    const ok = await readPage(model(reply("T0", "Cinemes Verdi")).converse, page, TODAY);
    expect(ok.showings.map((s) => s.cinema)).toEqual(["Cinemes Verdi"]);
    const made = await readPage(model(reply("T0", "Renoir")).converse, page, TODAY);
    expect(made.problems).toContain('Renoir: T0: "Renoir" isn\'t on the page');
  });

  it("asks again, naming them, about references the page doesn't have and showtimes listed twice", async () => {
    const { converse, sent } = model(reply("T0-T2,T1, X"), reply("T0-T1"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(JSON.parse(sent[1] ?? "")).toMatchObject({
      content: [
        {
          toolResult: {
            content: [
              {
                text: expect.stringContaining(
                  'no showtime T2\nT1 is listed more than once\n"X" isn\'t a showtime id',
                ) as string,
              },
            ],
          },
        },
      ],
    });
    expect(reading.showings.map((s) => s.time)).toEqual(["20:20", "22:25"]);
    expect(reading).toMatchObject({ problems: [], firstProblems: 3, usage: { calls: 2 } });
  });

  it("asks again, naming them, when showtimes the page shows are left out", async () => {
    const { converse, sent } = model(reply("T0"), reply("T0-T1"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(sent[1]).toContain("not recorded: T1;");
    expect(reading.showings).toHaveLength(2);
  });

  it("keeps the better reading when asking again doesn't help", async () => {
    const { converse } = model(reply("T0-T1,T7"), reply("T0"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(reading.showings).toHaveLength(2);
    expect(reading.problems).toEqual(["no showtime T7"]);
  });

  it("rejects a cinema the site doesn't know, or a heading the page doesn't have", async () => {
    const known = { knownCinema: (name: string) => name === "Verdi" };
    const unknown = await readPage(model(reply("T0-T1", "C0")).converse, PAGE, TODAY, known);
    expect(unknown.showings).toEqual([]);
    expect(unknown.problems[0]).toBe('C0: T0: unknown cinema "Obsessió"');
    const missing = await readPage(model(reply("T0-T1", "C4")).converse, PAGE, TODAY);
    expect(missing.problems[0]).toBe("C4: T0: no heading C4");
  });

  it("falls back to the nearest date before a showtime with none of its own", async () => {
    const page = `<body><h1>Alien</h1><div>Sun 29 Nov</div><a>18:00</a><a>20:00</a><div>Mon 30 Nov</div><a>18:00</a></body>`;
    const reading = await readPage(model(reply("T0-T2")).converse, page, TODAY);
    expect(reading.showings.map((s) => `${s.date} ${s.time}`)).toEqual([
      "2026-11-29 18:00",
      "2026-11-29 20:00",
      "2026-11-30 18:00",
    ]);
  });

  it("reports a showtime with no date it can read", async () => {
    const page = "<body><h1>Obsessió</h1><a>18:00</a></body>";
    const reading = await readPage(model(reply("T0")).converse, page, TODAY);
    expect(reading).toMatchObject({ showings: [], problems: ["T0: no date for it"] });
  });

  it("decodes a doubly escaped title and doesn't ask again over a title alone", async () => {
    const page = "<body><h1>Night &amp; Day</h1><div>28 Nov</div><a>20:20</a></body>";
    const answer = { title: "Night &amp;amp; Day", groups: [{ cinema: "", times: "T0" }] };
    const reading = await readPage(model(answer).converse, page, TODAY);
    expect(reading).toMatchObject({ title: "Night & Day", problems: [], usage: { calls: 1 } });
  });

  it("reports a title the page doesn't show when there's no structured data", async () => {
    const page = "<body><h1>Night</h1><div>28 Nov</div><a>20:20</a></body>";
    const answer = { title: "Day", groups: [{ cinema: "", times: "T0" }] };
    const reading = await readPage(model(answer).converse, page, TODAY);
    expect(reading.problems).toEqual(['the title "Day" isn\'t on the page']);
    expect(reading.usage.calls).toBe(1);
  });

  describe("on a source whose showtimes are all links", () => {
    // Trimmed from Verdi's Kotodama page: a special session announced in the synopsis, a linked
    // showtime, and a sold-out one, which has no link.
    const KOTODAMA = `<body><h1>Kotodama, el camino del espejo</h1>
<p style="color:#EC623E;"><b>DIVENDRES 4 de DESEMBRE a les 20:15H</b></p>
<section class="performances-vert" x-data="PerformanceFilter">
<div><time><span>dilluns</span><strong>07 DE DES</strong><small>2026</small></time></div>
<div><a href="https://verdibcn.admit-one.eu/seats/223418/" x-show="!isPast(&#039;20261207113000&#039;)" x-cloak target="_blank"><time>11:30</time><small>V.O. SUB. CASTELLÀ</small></a></div>
<div><span class="sold-out"><time>19:15</time><small>V.O. SUB. CASTELLÀ</small><strong>EXHAURIDES</strong></span></div>
</section></body>`;
    const strict = { requireLink: true };
    const kotodama = (times: string) => ({
      title: "Kotodama, el camino del espejo",
      groups: [{ cinema: "", times }],
    });

    it("leaves out an unlinked showtime, without a problem, and doesn't require it", async () => {
      for (const times of ["T0-T1", "T0"]) {
        const reading = await readPage(
          model(kotodama(times)).converse,
          KOTODAMA,
          "2026-12-06",
          strict,
        );
        expect(reading).toMatchObject({ problems: [], usage: { calls: 1 } });
        expect(reading.showings).toEqual([
          {
            cinema: "",
            date: "2026-12-07",
            time: "11:30",
            labels: ["V.O. SUB. CASTELLÀ"],
            booking_url: "https://verdibcn.admit-one.eu/seats/223418/",
          },
        ]);
      }
    });

    it("asks again when a linked showtime is left out", async () => {
      const { converse, sent } = model(kotodama("T1"));
      const reading = await readPage(converse, KOTODAMA, "2026-12-03", strict);
      expect(sent[1]).toContain("not recorded: T0;");
      expect(reading.showings).toEqual([]);
    });
  });
});
