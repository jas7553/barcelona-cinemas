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
      '<h1>Film</h1><div data-day="20261128" data-label="Sat 28 Nov 21:30"> 21:30 </div>',
    );
  });

  it("replaces each distinct absolute link with a reference", () => {
    const { text, links } = cleanHtml(
      '<body><a href="https://t.test/1">20:20</a><a href="/relative">x</a><a href="https://t.test/1">again</a><a href="https://t.test/2">22:25</a></body>',
    );
    expect(text).toBe('<a href="L0">20:20</a><a>x</a><a href="L0">again</a><a href="L1">22:25</a>');
    expect(links).toEqual(["https://t.test/1", "https://t.test/2"]);
  });

  it("keeps the section around the showtimes, and the page's heading outside it", () => {
    const page = cleanHtml(
      `<body><h1>Film</h1><p>A long synopsis.</p><main><section><h2>Cinema</h2><div>Sun 29 Nov</div>
      <div><a href="https://t.test/1">18:15 VOSE</a></div></section>
      <section><a href="https://t.test/other">Another film</a></section></main></body>`,
    );
    expect(page.text).toBe(
      '<h1>Film</h1><section><h2>Cinema</h2><div>Sun 29 Nov</div><div><a href="L0">18:15 VOSE</a></div></section>',
    );
    expect(page.links).toEqual(["https://t.test/1"]);
  });

  it("keeps the whole page when no section holds every showtime, or there are none", () => {
    const split = "<body><section><p>12:00</p></section><section><p>18:00</p></section></body>";
    expect(cleanHtml(split).text).toBe(
      "<section><p>12:00</p></section><section><p>18:00</p></section>",
    );
    expect(cleanHtml("<body><section><p>Sold out</p></section></body>").text).toBe(
      "<section><p>Sold out</p></section>",
    );
  });

  it("counts the texts starting with a time, and those that are links", () => {
    const page = cleanHtml(
      '<body><section><a href="https://t.test/1">20h20</a><a href="https://t.test/2">22:25</a><div>16:00<br>18:00</div><p>Runs 1h45</p></section></body>',
    );
    expect([page.showtimes, page.linkedShowtimes]).toEqual([3, 2]);
  });
});
