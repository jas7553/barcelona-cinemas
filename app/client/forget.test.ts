// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { setUpForget } from "./forget.ts";
import { SEEN_KEY } from "./seen.ts";

const PAGE = `
  <button type="button" data-forget-seen disabled>Forget films I've seen</button>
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

  it("stays disabled when nothing is kept", () => {
    setUpForget(document, () => localStorage);
    expect(parts().button.disabled).toBe(true);
  });

  it("clears the films marked seen, says so, and keeps focus", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900001"]));
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    expect(button.disabled).toBe(false);
    expect(status.textContent).toBe("");

    button.focus();
    button.click();
    expect(localStorage.getItem(SEEN_KEY)).toBeNull();
    expect(status.textContent).toMatch(/nothing is marked seen/i);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
  });

  it("wakes again on Back when a film was marked seen since", () => {
    localStorage.setItem(SEEN_KEY, "[]");
    setUpForget(document, () => localStorage);
    const { button, status } = parts();
    button.click();
    localStorage.setItem(SEEN_KEY, JSON.stringify(["900002"]));
    window.dispatchEvent(new Event("pageshow"));
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(status.textContent).toBe("");
  });

  it("does nothing where storage is blocked", () => {
    setUpForget(document, () => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(parts().button.disabled).toBe(true);
  });
});
