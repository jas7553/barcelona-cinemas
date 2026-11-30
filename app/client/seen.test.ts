// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SEEN_KEY } from "../shared/seen.ts";
import { setUpSeenToggles } from "./seen.ts";

const PAGE = `
  <ul>
    <li data-film-card="900008" data-ids="900008,paper-moons"><button aria-pressed="false"></button></li>
    <li data-film-card="900010" data-ids="900010"><button aria-pressed="false"></button></li>
  </ul>`;

const toggle = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-film-card="${id}"] button`);
const stored = () => JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as unknown;

describe("a seen toggle", () => {
  const redraws = vi.fn();

  beforeAll(() => {
    setUpSeenToggles(document, () => localStorage);
    window.addEventListener(SEEN_KEY, redraws);
  });

  beforeEach(() => {
    document.body.innerHTML = PAGE;
    localStorage.clear();
    redraws.mockClear();
  });

  it("marks its film seen under its current id and asks the page to redraw", () => {
    toggle("900008")?.click();
    expect(stored()).toEqual(["900008"]);
    expect(redraws).toHaveBeenCalledOnce();
    expect(toggle("900008")?.hasAttribute("data-pop")).toBe(true);
  });

  it("keeps the films it doesn't list, in the old site's format", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["123", "900010"]));
    toggle("900008")?.click();
    expect(stored()).toEqual(["123", "900010", "900008"]);
  });

  it("unmarks its film under every id it has had", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["paper-moons", "123", "900008"]));
    toggle("900008")?.click();
    expect(stored()).toEqual(["123"]);
  });

  it("starts afresh from a value that isn't a list of ids", () => {
    localStorage.setItem(SEEN_KEY, '{"900010":true}');
    toggle("900010")?.click();
    expect(stored()).toEqual(["900010"]);
  });

  it("does nothing where storage is blocked", () => {
    document.body.innerHTML = PAGE;
    const blocked = document.implementation.createHTMLDocument();
    blocked.body.innerHTML = PAGE;
    setUpSeenToggles(blocked, () => {
      throw new DOMException("blocked", "SecurityError");
    });
    blocked.querySelector("button")?.click();
    expect(blocked.querySelector("button")?.hasAttribute("data-pop")).toBe(false);
  });
});
