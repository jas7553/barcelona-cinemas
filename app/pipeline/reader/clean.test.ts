import { describe, expect, it } from "vitest";
import { cleanHtml } from "./clean.ts";

describe("cleanHtml", () => {
  it("keeps headings, text and date-bearing attributes, dropping chrome and bare ids", () => {
    const { text } = cleanHtml(
      `<html><head><script>x()</script></head><body><nav>Menu</nav>
      <h1 class="title">Film</h1>
      <div data-day="20261128" data-showtime-id="980362" data-label="Sat 28 Nov 21:30" class="chip">
        <span>21:30</span> <img src="a.png">
      </div><div> </div><footer>©</footer></body></html>`,
    );
    expect(text).toBe(
      '<h1 id="C0">Film</h1><div data-day="20261128" data-label="Sat 28 Nov 21:30" id="T0"> 21:30 </div>',
    );
  });

  it("replaces each distinct absolute link with a reference", () => {
    const { text, links } = cleanHtml(
      '<body><a href="https://t.test/1">20:20</a><a href="/relative">x</a><a href="https://t.test/1">again</a><a href="https://t.test/2">22:25</a></body>',
    );
    expect(text).toBe(
      '<a href="L0" id="T0">20:20</a><a>x</a><a href="L0">again</a><a href="L1" id="T1">22:25</a>',
    );
    expect(links).toEqual(["https://t.test/1", "https://t.test/2"]);
  });

  it("keeps the section around the showtimes, and the page's heading outside it", () => {
    const page = cleanHtml(
      `<body><h1>Film</h1><p>A long synopsis.</p><main><section><h2>Cinema</h2><div>Sun 29 Nov</div>
      <div><a href="https://t.test/1">18:15 VOSE</a></div></section>
      <section><a href="https://t.test/other">Another film</a></section></main></body>`,
    );
    expect(page.text).toBe(
      '<h1 id="C0">Film</h1><section><h2 id="C1">Cinema</h2><div>Sun 29 Nov</div><div><a href="L0" id="T0">18:15 VOSE</a></div></section>',
    );
    expect(page.links).toEqual(["https://t.test/1"]);
    expect(page.headings).toEqual(["Film", "Cinema"]);
  });

  it("keeps the whole page when no section holds every showtime, or there are none", () => {
    const split = "<body><section><p>12:00</p></section><section><p>18:00</p></section></body>";
    expect(cleanHtml(split).text).toBe(
      '<section><p id="T0">12:00</p></section><section><p id="T1">18:00</p></section>',
    );
    expect(cleanHtml("<body><section><p>Sold out</p></section></body>").text).toBe(
      "<section><p>Sold out</p></section>",
    );
  });

  it("finds the texts starting with a time, and those that are links, numbering each", () => {
    const page = cleanHtml(
      '<body><section><a href="https://t.test/1">20h20</a><a href="https://t.test/2">22:25</a><div>16:00<br>18:00</div><p>Runs 1h45</p></section></body>',
    );
    expect(page.showtimes.map(({ time, timed, linked }) => [time, timed, linked])).toEqual([
      ["20:20", false, true],
      ["22:25", true, true],
      ["16:00", true, false],
      ["18:00", true, false],
    ]);
    expect(page.text).toContain(
      '<div><span id="T2">16:00</span><br><span id="T3">18:00</span></div>',
    );
  });

  it("reads each showtime's time, label, link and date hints", () => {
    // Trimmed from Verdi: a date heading, a linked showtime, and two sold-out ones in one <div>.
    const { showtimes } = cleanHtml(`<body><h1>Idda</h1><section><p>Estrena 25 de novembre</p>
<div><time><span>diumenge</span><strong>13 DE DES</strong><small>2026</small></time></div>
<div><a href="https://seats.test/1/" x-show="!isPast(&#039;20261213113000&#039;)"><time>11:30</time><small>V.O. SUB. CASTELLÀ</small></a></div>
<div><span class="sold-out" x-show="!isPast(&#039;20261213191500&#039;)"><time>19:15</time><small>CASTELLÀ</small></span><span class="sold-out" x-show="!isPast(&#039;20261213210000&#039;)"><time>21:00</time></span></div>
</section></body>`);
    expect(showtimes).toEqual([
      {
        time: "11:30",
        label: "V.O. SUB. CASTELLÀ",
        link: "https://seats.test/1/",
        timed: true,
        linked: true,
        dateHints: [
          "!isPast('20261213113000')",
          "diumenge 13 DE DES 2026",
          "Estrena 25 de novembre",
          "Idda",
        ],
      },
      {
        time: "19:15",
        label: "CASTELLÀ",
        timed: true,
        linked: false,
        dateHints: [
          "!isPast('20261213191500')",
          "diumenge 13 DE DES 2026",
          "Estrena 25 de novembre",
          "Idda",
        ],
      },
      {
        time: "21:00",
        label: "",
        timed: true,
        linked: false,
        dateHints: [
          "!isPast('20261213210000')",
          "diumenge 13 DE DES 2026",
          "Estrena 25 de novembre",
          "Idda",
        ],
      },
    ]);
  });

  it("numbers the showtime chips and the cinema headings", () => {
    // Trimmed from the English feed.
    const { text, showtimes, headings } = cleanHtml(`<body><h1>Alien</h1>
<div class="cinema-block"><h3><a>Cinemes Verdi</a></h3>
<div><a data-showtime-label="Sat 28 Nov 18:00"><span>18:00</span></a><a data-showtime-label="Sat 28 Nov 21:00"><span>21:00</span><span class="showtime-tag">VOSE</span> <span>IMAX</span></a></div></div>
</body>`);
    expect(headings).toEqual(["Alien", "Cinemes Verdi"]);
    expect(showtimes.map(({ time, label, dateHints }) => [time, label, dateHints[0]])).toEqual([
      ["18:00", "", "Sat 28 Nov 18:00"],
      ["21:00", "VOSE IMAX", "Sat 28 Nov 21:00"],
    ]);
    expect(text).toContain(
      '<h3 id="C1"><a>Cinemes Verdi</a></h3><div><a data-showtime-label="Sat 28 Nov 18:00" id="T0">',
    );
  });

  it("reads the time from its own text when other text comes first in its element", () => {
    const { showtimes } = cleanHtml("<div>Sala 3<br>20:00</div>");
    expect(showtimes.map(({ time, label }) => [time, label])).toEqual([["20:00", ""]]);
  });
});
