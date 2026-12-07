import { describe, expect, it } from "vitest";
import { readPage, type Converse } from "./reader.ts";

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
function model(...replies: unknown[]): { converse: Converse; sent: string[] } {
  const sent: string[] = [];
  let call = 0;
  const converse: Converse = ({ messages }) => {
    sent.push(JSON.stringify(messages.at(-1)));
    const input = replies[Math.min(call, replies.length - 1)];
    call += 1;
    return Promise.resolve({
      content: [{ toolUse: { toolUseId: `t${String(call)}`, name: "record_showings", input } }],
      usage: { inputTokens: 100, outputTokens: 10 },
    });
  };
  return { converse, sent };
}

const reply = (...times: string[]) => ({
  title: "Obsessió",
  groups: [{ cinema: "", date: "dissabte 28 de novembre", times }],
});

describe("readPage", () => {
  it("reads showtimes, links and labels, taking the film from the page's structured data", async () => {
    const { converse, sent } = model(reply("20:20 L0 V.O. SUB. CASTELLÀ", "22:25 L1"));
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
    expect(sent[0]).toContain('href=\\"L0\\"');
    expect(sent[0]).not.toContain("tickets.test");
  });

  it("leaves out a showtime the page doesn't show and asks again, naming it", async () => {
    const { converse, sent } = model(
      reply("20:20 L0", "22:25 L1", "23:59 L1"),
      reply("20:20 L0", "22:25 L1"),
    );
    const reading = await readPage(converse, PAGE, TODAY);
    expect(sent[1]).toContain('\\"23:59\\" isn\'t on the page');
    expect(reading.showings.map((s) => s.time)).toEqual(["20:20", "22:25"]);
    expect(reading).toMatchObject({ problems: [], firstProblems: 1, usage: { calls: 2 } });
  });

  it("asks again when fewer showtimes come back than the page shows", async () => {
    const { converse, sent } = model(reply("20:20 L0"), reply("20:20 L0", "22:25 L1"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(sent[1]).toContain("the page shows 2 times but 1 were recorded");
    expect(reading.showings).toHaveLength(2);
  });

  it("keeps the better reading when asking again doesn't help", async () => {
    const { converse } = model(reply("20:20 L0", "22:25 L1", "23:59 L1"), reply("20:20 L0"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(reading.showings).toHaveLength(2);
    expect(reading.problems).toEqual([
      'dissabte 28 de novembre "23:59 L1": "23:59" isn\'t on the page',
    ]);
  });

  it("drops a link reference the page doesn't have, keeping the showing unless links are required", async () => {
    const answer = reply("20:20 L0", "22:25 L9");
    const loose = await readPage(model(answer).converse, PAGE, TODAY);
    expect(loose.showings.map((s) => s.booking_url)).toEqual([
      "https://tickets.test/seats/1/",
      undefined,
    ]);
    const strict = await readPage(model(answer).converse, PAGE, TODAY, { requireLink: true });
    expect(strict.showings.map((s) => s.time)).toEqual(["20:20"]);
  });

  it("rejects a cinema the site doesn't know", async () => {
    const answer = {
      title: "Obsessió",
      groups: [
        { cinema: "Obsessió", date: "dissabte 28 de novembre", times: ["20:20 L0", "22:25 L1"] },
      ],
    };
    const reading = await readPage(model(answer).converse, PAGE, TODAY, {
      knownCinema: (name) => name === "Verdi",
    });
    expect(reading.showings).toEqual([]);
  });

  it("decodes a doubly escaped title and doesn't ask again over a title alone", async () => {
    const page = "<body><h1>Night &amp; Day</h1><div>28 Nov</div><a>20:20</a></body>";
    const answer = {
      title: "Night &amp;amp; Day",
      groups: [{ cinema: "", date: "28 Nov", times: ["20:20"] }],
    };
    const reading = await readPage(model(answer).converse, page, TODAY);
    expect(reading).toMatchObject({ title: "Night & Day", problems: [], usage: { calls: 1 } });
  });

  it("reports a title the page doesn't show when there's no structured data", async () => {
    const page = "<body><h1>Night</h1><div>28 Nov</div><a>20:20</a></body>";
    const answer = { title: "Day", groups: [{ cinema: "", date: "28 Nov", times: ["20:20"] }] };
    const reading = await readPage(model(answer).converse, page, TODAY);
    expect(reading.problems).toEqual(['the title "Day" isn\'t on the page']);
    expect(reading.usage.calls).toBe(1);
  });

  describe("on a source whose showtimes are all links", () => {
    // Trimmed from Verdi's Kotodama page: a special session announced in the synopsis, and one
    // linked showtime.
    const KOTODAMA = `<body><h1>Kotodama, el camino del espejo</h1>
<p style="color:#EC623E;"><b>DIVENDRES 4 de DESEMBRE a les 20:15H</b></p>
<section class="performances-vert" x-data="PerformanceFilter">
<div><time><span>dilluns</span><strong>07 DE DES</strong><small>2026</small></time></div>
<div><a href="https://verdibcn.admit-one.eu/seats/223418/" x-show="!isPast(&#039;20261207113000&#039;)" x-cloak target="_blank"><time>11:30</time><small>V.O. SUB. CASTELLÀ</small></a></div>
</section></body>`;
    const MONDAY = "dilluns 07 DE DES 2026";
    const kotodama = (...groups: { date: string; times: string[] }[]) => ({
      title: "Kotodama, el camino del espejo",
      groups: groups.map((group) => ({ cinema: "", ...group })),
    });
    const strict = { requireLink: true };

    it("takes a missing link reference from the one link starting with that time", async () => {
      const answer = kotodama({ date: MONDAY, times: ["11:30 V.O. SUB. CASTELLÀ"] });
      const reading = await readPage(model(answer).converse, KOTODAMA, "2026-12-06", strict);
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
    });

    it("drops a time no link starts with, without a problem", async () => {
      const answer = kotodama(
        { date: "DIVENDRES 4 de DESEMBRE", times: ["20:15H"] },
        { date: MONDAY, times: ["11:30 L0 V.O. SUB. CASTELLÀ"] },
      );
      const reading = await readPage(model(answer).converse, KOTODAMA, "2026-12-03", strict);
      expect(reading).toMatchObject({ problems: [], usage: { calls: 1 } });
      expect(reading.showings.map((s) => s.time)).toEqual(["11:30"]);
    });

    it("doesn't let a dropped time stand in for a missed showtime", async () => {
      const answer = kotodama({ date: "DIVENDRES 4 de DESEMBRE", times: ["20:15H"] });
      const { converse, sent } = model(answer);
      const reading = await readPage(converse, KOTODAMA, "2026-12-03", strict);
      expect(sent[1]).toContain("the page shows 1 times but 0 were recorded");
      expect(reading.showings).toEqual([]);
    });

    it("doesn't count a sold-out showing, which has no link", async () => {
      // Trimmed from Verdi's Idda page.
      const idda = `<body><h1>Idda</h1>
<section class="performances-vert" x-data="PerformanceFilter">
<div><time><span>diumenge</span><strong>13 DE DES</strong><small>2026</small></time></div>
<div><span class="sold-out"><time>19:15</time><small>V.O. SUB. CASTELLÀ</small><strong>EXHAURIDES</strong></span></div>
</section></body>`;
      const reading = await readPage(
        model({ title: "Idda", groups: [] }).converse,
        idda,
        "2026-12-07",
        strict,
      );
      expect(reading).toMatchObject({ showings: [], problems: [], usage: { calls: 1 } });
    });

    it("still reports a missing reference when several links start with that time", async () => {
      const page = KOTODAMA.replace(
        "</section>",
        `<div><time><span>dimarts</span><strong>08 DE DES</strong><small>2026</small></time></div>
<div><a href="https://verdibcn.admit-one.eu/seats/223419/"><time>11:30</time></a></div></section>`,
      );
      const answer = kotodama(
        { date: MONDAY, times: ["11:30 V.O. SUB. CASTELLÀ"] },
        { date: "dimarts 08 DE DES 2026", times: ["11:30"] },
      );
      const reading = await readPage(model(answer).converse, page, "2026-12-06", strict);
      expect(reading.showings).toEqual([]);
      expect(reading.problems).toEqual([
        `${MONDAY} "11:30 V.O. SUB. CASTELLÀ": no link reference`,
        'dimarts 08 DE DES 2026 "11:30": no link reference',
      ]);
    });
  });
});
