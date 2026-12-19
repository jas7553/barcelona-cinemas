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

  it("takes a date written before the time over the group's", async () => {
    const page = `<h1>Rose</h1><div>18/12/26 - 23/12/26</div>
<a href="https://tickets.test/1"><div>Dissabte</div><div>19/12/26</div><div>21:00</div></a>
<a href="https://tickets.test/2"><div>Diumenge</div><div>20/12/26</div><div>18:30</div></a>`;
    const { converse } = model({
      title: "Rose",
      groups: [
        {
          cinema: "",
          date: "18/12/26 - 23/12/26",
          times: ["Dissabte 19/12/26 21:00 L0", "20/12/26 18:30 L1"],
        },
      ],
    });
    const reading = await readPage(converse, page, "2026-12-19");
    expect(reading.problems).toEqual([]);
    expect(reading.showings.map(({ date, time }) => [date, time])).toEqual([
      ["2026-12-19", "21:00"],
      ["2026-12-20", "18:30"],
    ]);
  });

  it.each([
    ["words that aren't a date", "Sala 3 20:20 L0", "can't read the time"],
    ["a date the page doesn't show", "dilluns 30 de novembre 20:20 L0", "isn't on the page"],
  ])("leaves out a showtime with %s before it", async (_, entry, problem) => {
    const { converse } = model(reply(entry, "22:25 L1"));
    const reading = await readPage(converse, PAGE, TODAY);
    expect(reading.showings.map(({ time }) => time)).toEqual(["22:25"]);
    expect(reading.problems.join("; ")).toContain(problem);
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

  it("drops a link reference the page doesn't have, keeping the showing", async () => {
    const answer = reply("20:20 L0", "22:25 L9");
    const loose = await readPage(model(answer).converse, PAGE, TODAY);
    expect(loose.showings.map((s) => s.booking_url)).toEqual([
      "https://tickets.test/seats/1/",
      undefined,
    ]);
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
});
