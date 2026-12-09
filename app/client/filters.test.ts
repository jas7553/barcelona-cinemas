// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setUpFilters } from "./filters.ts";
import { SEEN_KEY } from "../shared/seen.ts";

function home(lead: string, href: string, sort = "", symbols = ["icon-search"]): string {
  const selected = (value: string) => (value === sort ? " selected" : "");
  const sprite = symbols.map((id) => `<symbol id="${id}" viewBox="0 0 24 24"></symbol>`).join("");
  return `
    <svg class="icon-sprite" aria-hidden="true">${sprite}</svg>
    <div data-home-status aria-live="polite"><h1>${lead}</h1></div>
    <form data-filters>
      <select name="lang"><option value="" selected>in English</option><option value="all">in any language</option></select>
      <select name="sort"><option value=""${selected("")}>most relevant first</option><option value="popular"${selected("popular")}>most popular first</option></select>
    </form>
    <div data-home-results data-href="${href}"><p>${lead} results</p></div>`;
}

function pick(name: string, value: string): void {
  const select = document.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  if (!select) throw new Error(`no ${name} picker`);
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

const answer = (html: string) => Promise.resolve(new Response(html, { status: 200 }));

describe("a picker change", () => {
  beforeEach(() => {
    document.body.innerHTML = home("12 films showing in English", "/");
    history.replaceState(null, "", "/");
  });

  it("fetches the choices without their defaults and swaps the results in", async () => {
    const load = vi.fn(() =>
      answer(home("5 films showing in English", "/?sort=popular", "popular")),
    );
    const redraws = vi.fn();
    window.addEventListener(SEEN_KEY, redraws, { once: true });
    setUpFilters(document, load);
    const status = document.querySelector("[data-home-status]");

    pick("sort", "popular");
    await vi.waitFor(() => {
      expect(location.search).toBe("?sort=popular");
    });

    expect(load).toHaveBeenCalledWith("/?sort=popular", expect.anything());
    expect(document.querySelector("[data-home-status]")).toBe(status);
    expect(status?.textContent).toBe("5 films showing in English");
    expect(document.querySelector("[data-home-results]")?.textContent).toBe(
      "5 films showing in English results",
    );
    expect(redraws).toHaveBeenCalledOnce();
  });

  it("adds the symbols the new results use that the page lacks, once each", async () => {
    const load = vi.fn(() =>
      answer(home("5 films showing", "/?lang=all", "", ["icon-search", "icon-star", "icon-clock"])),
    );
    setUpFilters(document, load);
    const search = document.getElementById("icon-search");

    pick("lang", "all");
    await vi.waitFor(() => {
      expect(location.search).toBe("?lang=all");
    });

    const ids = [...document.querySelectorAll(".icon-sprite symbol")].map((symbol) => symbol.id);
    expect(ids).toEqual(["icon-search", "icon-star", "icon-clock"]);
    expect(document.getElementById("icon-search")).toBe(search);
  });

  it("drops a change overtaken by the next", async () => {
    let first: (html: string) => void = () => undefined;
    const load = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            first = (html) => {
              resolve(new Response(html));
            };
          }),
      )
      .mockImplementationOnce(() =>
        answer(home("4 films showing", "/?lang=all&sort=popular", "popular")),
      );
    setUpFilters(document, load);

    pick("sort", "popular");
    pick("lang", "all");
    await vi.waitFor(() => {
      expect(location.search).toBe("?lang=all&sort=popular");
    });
    first(home("5 films showing in English", "/?sort=popular", "popular"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(location.search).toBe("?lang=all&sort=popular");
    expect(document.querySelector("h1")?.textContent).toBe("4 films showing");
  });
});
