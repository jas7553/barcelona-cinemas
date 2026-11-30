// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { setUpForget } from "./forget.ts";
import { SEEN_KEY } from "../shared/seen.ts";

const PAGE = `
  <button type="button" data-forget-seen disabled>Forget films I’ve seen</button>
  <p role="status" data-forget-status></p>`;

function parts() {
  const button = document.querySelector<HTMLButtonElement>("[data-forget-seen]");
  const status = document.querySelector("[data-forget-status]");
  if (!button || !status) throw new Error("no button or status");
  return { button, status };
}

describe("the forget button", () => {
  beforeEach(() => {
    document.body.innerHTML = PAGE;
    localStorage.clear();
  });

  it.each([
    ["nothing is kept", null],
    ["an empty list is kept", "[]"],
    ["something other than a list is kept", '{"900001":true}'],
    ["what's kept isn't JSON", "[900001"],
  ])("stays disabled and says nothing is marked seen when %s", (_when, stored) => {
    if (stored !== null) localStorage.setItem(SEEN_KEY, stored);
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    expect(button.disabled).toBe(true);
    expect(status.textContent).toBe("Nothing is marked seen.");
  });

  it("clears the films marked seen and says so", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900001"]));
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    expect(button.disabled).toBe(false);
    expect(status.textContent).toBe("");

    button.click();
    expect(localStorage.getItem(SEEN_KEY)).toBeNull();
    expect(status.textContent).toBe("Done. Nothing is marked seen now.");
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("wakes again on Back when a film was marked seen since", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900001"]));
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    button.click();
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900002"]));
    window.dispatchEvent(new Event("pageshow"));
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.disabled).toBe(false);
    expect(status.textContent).toBe("");
  });

  it("keeps saying it's done on Back when nothing was marked since", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900001"]));
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    button.click();
    window.dispatchEvent(new Event("pageshow"));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(status.textContent).toBe("Done. Nothing is marked seen now.");
  });

  it("does nothing where storage is blocked", () => {
    setUpForget(document, () => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(parts().button.disabled).toBe(true);
  });
});
