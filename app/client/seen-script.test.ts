// @vitest-environment jsdom
// Home's pre-paint script (shared/seen.ts), run on hand-written markup in the shape the renderer
// gives it.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SEEN_KEY, SEEN_SCRIPT, SEEN_TIPS } from "../shared/seen.ts";

function card(ids: string): string {
  const [id] = ids.split(",");
  return `<li data-film-card="${id}" data-ids="${ids}"><button aria-pressed="false" hidden></button></li>`;
}

function page({ hide }: { hide: boolean }): string {
  const flag = hide ? " data-hide-seen" : "";
  return `
    <h1 data-films="1 2,old-2 3" data-one="1 film showing" data-many="3 films showing"
      data-none="You’ve seen everything showing."${flag}>3 films showing</h1>
    <p data-show-seen hidden><a href="/">Show films I’ve seen</a></p>
    <div${flag}>
      <section id="a" data-films="1 2,old-2">${card("1")}${card("2,old-2")}</section>
      <section id="b" data-films="3">${card("3")}</section>
    </div>`;
}

const lead = () => document.querySelector("h1")?.textContent;
const cardFor = (id: string) => document.querySelector<HTMLElement>(`[data-film-card="${id}"]`);
const section = (id: string) => document.getElementById(id);
const showSeen = () => document.querySelector<HTMLElement>("[data-show-seen]");

function markSeen(ids: string[]): void {
  localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  window.dispatchEvent(new Event(SEEN_KEY));
}

describe("the pre-paint script", () => {
  beforeAll(() => {
    localStorage.clear();
    // Once, as a page runs it: from here on it listens for SEEN_KEY and pageshow.
    const script = document.createElement("script");
    script.textContent = SEEN_SCRIPT;
    document.head.append(script);
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("shows the toggles and fades films marked seen, under any id they have had", () => {
    document.body.innerHTML = page({ hide: false });
    markSeen(["old-2", "elsewhere"]);
    expect(cardFor("1")?.hasAttribute("data-seen")).toBe(false);
    expect(cardFor("2")?.hasAttribute("data-seen")).toBe(true);
    expect(cardFor("2")?.querySelector("button")?.getAttribute("aria-pressed")).toBe("true");
    expect(cardFor("1")?.querySelector("button")?.getAttribute("aria-pressed")).toBe("false");
    expect(cardFor("2")?.querySelector("button")?.title).toBe(SEEN_TIPS.on);
    expect(cardFor("1")?.querySelector("button")?.title).toBe(SEEN_TIPS.off);
    expect([...document.querySelectorAll("button")].map((b) => b.hidden)).toEqual([
      false,
      false,
      false,
    ]);
    expect(cardFor("2")?.hidden).toBe(false);
    expect(lead()).toBe("3 films showing");
  });

  it("when hiding seen films, hides them, their emptied section and fixes the count", () => {
    document.body.innerHTML = page({ hide: true });
    markSeen(["3"]);
    expect(cardFor("3")?.hidden).toBe(true);
    expect(section("b")?.hidden).toBe(true);
    expect(section("a")?.hidden).toBe(false);
    expect(lead()).toBe("2 films showing");
    expect(showSeen()?.hidden).toBe(true);

    markSeen(["3", "1"]);
    expect(lead()).toBe("1 film showing");

    markSeen(["3", "1", "old-2"]);
    expect(lead()).toBe("You’ve seen everything showing.");
    expect(section("a")?.hidden).toBe(true);
    expect(showSeen()?.hidden).toBe(false);

    markSeen([]);
    expect(lead()).toBe("3 films showing");
    expect(section("a")?.hidden).toBe(false);
    expect(showSeen()?.hidden).toBe(true);
  });

  it("hides seen cards over any layout's display", () => {
    expect(SEEN_SCRIPT).toContain("[data-hide-seen] :is('+m+'){display:none!important}");
  });

  it("shows a control that needs JavaScript as it is added", async () => {
    document.body.innerHTML = "";
    document.body.insertAdjacentHTML("beforeend", "<div data-scripted hidden></div>");
    await Promise.resolve();
    expect(document.querySelector<HTMLElement>("[data-scripted]")?.hidden).toBe(false);
  });

  it("applies itself to cards as they are added", async () => {
    document.body.innerHTML = page({ hide: false });
    localStorage.setItem(SEEN_KEY, JSON.stringify(["4"]));
    section("b")?.insertAdjacentHTML("beforeend", card("4"));
    await Promise.resolve();
    expect(cardFor("4")?.hasAttribute("data-seen")).toBe(true);
  });

  it("applies the films marked since on a page shown again from the bfcache", () => {
    document.body.innerHTML = page({ hide: false });
    localStorage.setItem(SEEN_KEY, JSON.stringify(["1"]));
    window.dispatchEvent(new Event("pageshow"));
    expect(cardFor("1")?.hasAttribute("data-seen")).toBe(true);
  });

  it.each([
    ["isn't JSON", "[1"],
    ["isn't a list", '{"1":true}'],
  ])("marks nothing seen when what's kept %s", (_why, stored) => {
    document.body.innerHTML = page({ hide: true });
    localStorage.setItem(SEEN_KEY, stored);
    window.dispatchEvent(new Event(SEEN_KEY));
    expect(document.querySelectorAll("[data-seen]")).toHaveLength(0);
    expect(lead()).toBe("3 films showing");
  });
});
