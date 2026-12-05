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
});
