// @vitest-environment jsdom
// Home's layout: the pre-paint script's part (shared/layout.ts) and the toggle (client/layout.ts).
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LAYOUT_KEY, LAYOUT_SCRIPT } from "../shared/layout.ts";
import { setUpLayoutToggle } from "./layout.ts";

const layout = () => document.documentElement.dataset["layout"];
const radio = (value: string) =>
  document.querySelector<HTMLInputElement>(`input[name=layout][value=${value}]`);

describe("the layout", () => {
  beforeAll(() => {
    // Once, as a page runs it: from here on it listens for pageshow.
    const script = document.createElement("script");
    script.textContent = LAYOUT_SCRIPT;
    document.head.append(script);
  });

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = `
      <input type="radio" name="layout" value="grid" checked>
      <input type="radio" name="layout" value="list">`;
  });

  it("is grid before anything is stored, and whatever isn't list", () => {
    window.dispatchEvent(new Event("pageshow"));
    expect(layout()).toBe("grid");
    localStorage.setItem(LAYOUT_KEY, "table");
    window.dispatchEvent(new Event("pageshow"));
    expect(layout()).toBe("grid");
  });

  it("is the stored list on pageshow, and the toggle checks its radio", () => {
    localStorage.setItem(LAYOUT_KEY, "list");
    window.dispatchEvent(new Event("pageshow"));
    expect(layout()).toBe("list");
    setUpLayoutToggle(document, () => localStorage);
    expect(radio("list")?.checked).toBe(true);
    expect(radio("grid")?.checked).toBe(false);
  });

  it("sets and stores the layout a radio picks", () => {
    window.dispatchEvent(new Event("pageshow"));
    setUpLayoutToggle(document, () => localStorage);
    radio("list")?.click();
    expect(layout()).toBe("list");
    expect(localStorage.getItem(LAYOUT_KEY)).toBe("list");
    radio("grid")?.click();
    expect(layout()).toBe("grid");
    expect(localStorage.getItem(LAYOUT_KEY)).toBe("grid");
  });

  it("still sets the layout where storage is blocked", () => {
    window.dispatchEvent(new Event("pageshow"));
    setUpLayoutToggle(document, () => {
      throw new Error("blocked");
    });
    radio("list")?.click();
    expect(layout()).toBe("list");
  });
});
