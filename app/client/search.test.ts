// @vitest-environment jsdom
// Home's search, on hand-written markup in the shape the renderer gives it, with the pre-paint
// script running before it as on the page.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SEEN_KEY, SEEN_SCRIPT } from "../shared/seen.ts";
import { setUpSearch } from "./search.ts";

function card(id: string, own: string, cast = ""): string {
  const castLine = cast === "" ? "" : `<p data-card-cast hidden>Starring ${cast}</p>`;
  return `<li data-film-card="${id}" data-ids="${id}" data-search="${own}" data-search-cast="${cast}">${castLine}</li>`;
}

function page({ hide = false, genre = "" } = {}): string {
  const flag = hide ? " data-hide-seen" : "";
  return `
    <div data-home-status aria-live="polite">
      <h1 data-films="1 2 3" data-one="1 film showing" data-many="3 films showing"
        data-none="You’ve seen everything showing."${flag}>3 films showing</h1>
      <p class="home-fix" data-show-seen hidden><a href="/">Show films I’ve seen</a></p>
    </div>
    <form data-filters>
      <select name="lang"><option value="">in English</option><option value="all">in any language</option></select>
      <select name="genre"><option value="">in all genres</option><option value="Drama"${genre === "Drama" ? " selected" : ""}>in Drama</option></select>
    </form>
    <div role="search"><input type="search" data-search-field></div>
    <div data-home-results${flag}>
      <section id="a" data-films="1 2">
        ${card("1", "project hail mary phil lord", "ryan gosling")}
        ${card("2", "dolor y gloria pedro almodovar", "antonio banderas penelope cruz")}
      </section>
      <section id="b" data-films="3">${card("3", "volver pedro almodovar", "penelope cruz")}</section>
    </div>`;
}

function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>("[data-search-field]");
  if (!input) throw new Error("no search field");
  return input;
}
const lead = () => document.querySelector("h1")?.textContent;
const shown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-film-card]")]
    .filter((c) => !c.hidden)
    .map((c) => c.dataset["filmCard"]);
const castShown = (id: string) =>
  document.querySelector<HTMLElement>(`[data-film-card="${id}"] [data-card-cast]`)?.hidden ===
  false;
const section = (id: string) => document.getElementById(id);
const fix = () => document.querySelector<HTMLAnchorElement>("[data-search-fix] a");

function type(text: string): void {
  field().value = text;
  field().dispatchEvent(new Event("input"));
}

function markSeen(ids: string[]): void {
  localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  window.dispatchEvent(new Event(SEEN_KEY));
}

/** A fresh page. Earlier pages' listeners stay, idle once their search was cleared. */
function load(html: string): void {
  document.body.innerHTML = html;
  window.dispatchEvent(new Event(SEEN_KEY));
  setUpSearch(document);
}

describe("searching Home", () => {
  beforeAll(() => {
    const script = document.createElement("script");
    script.textContent = SEEN_SCRIPT;
    document.head.append(script);
  });

  beforeEach(() => {
    localStorage.clear();
    history.replaceState(null, "", "/");
  });

  afterEach(() => {
    type("");
  });

  it("narrows the cards as you type, ignoring case and accents, and says how many match", () => {
    load(page());
    type("Almodóvar");
    expect(shown()).toEqual(["2", "3"]);
    expect(lead()).toBe("2 films match “Almodóvar”");
    type("almodovar vol");
    expect(shown()).toEqual(["3"]);
    expect(lead()).toBe("1 film matches “almodovar vol”");
    expect(section("a")?.hidden).toBe(true);
    expect(section("b")?.hidden).toBe(false);
  });

  it("names the cast of a film found by its cast alone", () => {
    load(page());
    type("cruz");
    expect(shown()).toEqual(["2", "3"]);
    expect(castShown("2")).toBe(true);
    type("pedro cruz");
    expect(castShown("2")).toBe(true);
    type("pedro");
    expect(castShown("2")).toBe(false);
  });

  it("clearing gives the page back as the pre-paint script draws it", () => {
    load(page());
    type("volver");
    type("");
    expect(shown()).toEqual(["1", "2", "3"]);
    expect(lead()).toBe("3 films showing");
    expect(section("a")?.hidden).toBe(false);
    expect(castShown("3")).toBe(false);
  });

  it("clears on Escape", () => {
    load(page());
    type("volver");
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(field().value).toBe("");
    expect(shown()).toEqual(["1", "2", "3"]);
  });

  it("keeps films hidden as seen hidden, and still applies after a seen toggle", () => {
    load(page({ hide: true }));
    type("almodovar");
    markSeen(["3"]);
    expect(shown()).toEqual(["2"]);
    expect(lead()).toBe("1 film matches “almodovar”");
    expect(section("b")?.hidden).toBe(true);
    type("");
    expect(shown()).toEqual(["1", "2"]);
    expect(lead()).toBe("2 films showing");
  });

  it("says when nothing matches, without the seen fix", () => {
    load(page({ hide: true }));
    markSeen(["1", "2", "3"]);
    expect(document.querySelector<HTMLElement>("[data-show-seen]")?.hidden).toBe(false);
    type("zzz");
    expect(lead()).toBe("Nothing matches “zzz”.");
    expect(document.querySelector<HTMLElement>("[data-show-seen]")?.hidden).toBe(true);
    type("");
    expect(lead()).toBe("You’ve seen everything showing.");
    expect(document.querySelector<HTMLElement>("[data-show-seen]")?.hidden).toBe(false);
  });

  it("offers every film when the filters narrow what there is, and widens them on a click", () => {
    history.replaceState(null, "", "/?genre=Drama&sort=popular");
    load(page({ genre: "Drama" }));
    type("zzz");
    expect(fix()?.textContent).toBe("Search every film?");
    expect(fix()?.getAttribute("href")).toBe("/?lang=all&sort=popular");

    let changed = false;
    document.querySelector("form")?.addEventListener("change", () => (changed = true));
    fix()?.click();
    expect(changed).toBe(true);
    expect(document.querySelector<HTMLSelectElement>('[name="lang"]')?.value).toBe("all");
    expect(document.querySelector<HTMLSelectElement>('[name="genre"]')?.value).toBe("");
    expect(document.activeElement).toBe(field());

    type("volver");
    expect(fix()).toBeNull();
  });

  it("offers nothing more when every film is already searched", () => {
    load(page());
    const lang = document.querySelector<HTMLSelectElement>('[name="lang"]');
    if (lang) lang.value = "all";
    type("zzz");
    expect(fix()).toBeNull();
  });
});
