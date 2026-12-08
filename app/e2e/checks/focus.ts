import type { Page } from "@playwright/test";
import { tokenColor } from "./tokens.ts";

interface Stop {
  /** Position in document order, or -1 when focus is on the body or nowhere. */
  readonly order: number;
  readonly html: string;
  readonly ring: boolean;
  readonly color: string;
  /** Why the ring isn't whole: cut off by the page's edge, or over another control. */
  readonly clipped: readonly string[];
}

/**
 * A keyboard-only walk (brief: a visible outline on every interactive element;
 * WCAG 2.4.3 and 2.4.7):
 * - no element has a positive `tabindex`;
 * - Tab reaches every visible, enabled focusable element, in DOM order, and
 *   each radio group once;
 * - each, focused by Tab, shows an outline at least 2px wide in Ink (brief,
 *   Controls: "a clearly visible Ink outline"), or keeps a transparent outline
 *   (which forced colors paints) and shows an Ink underline or bottom border
 *   at least 3px thick instead;
 * - the whole ring lies on the page, not past its edge, and off the text and
 *   graphics of any focusable element beside it. A ring may reach into the
 *   leading of a line above or below.
 */
export async function checkFocus(page: Page): Promise<void> {
  const ink = await tokenColor(page, "--ink");
  const { positive, focusable } = await page.evaluate(() => {
    const all = [...document.querySelectorAll("*")];
    // Tab stops once in a radio group: on the checked radio, or the first when none is.
    const isRadioGroupStop = (el: HTMLElement) => {
      if (!(el instanceof HTMLInputElement) || el.type !== "radio" || el.name === "") return true;
      const group = [
        ...(el.form ?? document).querySelectorAll<HTMLInputElement>("input[type=radio]"),
      ].filter((r) => r.name === el.name);
      return el.checked || (!group.some((r) => r.checked) && group[0] === el);
    };
    const html = (el: Element) => el.outerHTML.slice(0, 80);
    const candidates = document.querySelectorAll<HTMLElement>(
      "a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, iframe, [contenteditable], [tabindex]",
    );
    return {
      positive: [...document.querySelectorAll<HTMLElement>("[tabindex]")]
        .filter((el) => el.tabIndex > 0)
        .map(html),
      focusable: [...candidates]
        .filter(
          (el) =>
            el.tabIndex >= 0 &&
            isRadioGroupStop(el) &&
            !el.matches(":disabled") &&
            !el.closest("[inert]") &&
            el.checkVisibility({ visibilityProperty: true }),
        )
        .map((el) => ({ order: all.indexOf(el), html: html(el) })),
    };
  });

  // Safari's Tab skips links unless a setting is on; Option-Tab always reaches them.
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  const tab = webkit ? "Alt+Tab" : "Tab";
  const stops: Stop[] = [];
  for (let i = 0; i <= focusable.length; i++) {
    await page.keyboard.press(tab);
    const stop = await page.evaluate((): Stop => {
      const el = document.activeElement;
      if (!el || el === document.body) {
        return { order: -1, html: "", ring: false, color: "", clipped: [] };
      }
      const style = getComputedStyle(el);
      const isTransparent = (color: string) => /^transparent$|[,/]\s*0(?:\.0*)?\)$/.test(color);
      const transparent = isTransparent(style.outlineColor);
      const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
      // A transparent outline stands in for a heavier underline or bottom border.
      const line = [
        {
          width: style.textDecorationThickness,
          color: style.textDecorationColor,
          on: style.textDecorationLine.includes("underline"),
        },
        {
          width: style.borderBottomWidth,
          color: style.borderBottomColor,
          on: style.borderBottomStyle !== "none",
        },
      ].find((l) => l.on && parseFloat(l.width) >= 3 && !isTransparent(l.color));
      // The ring's outer edge, in page coordinates.
      const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const box = el.getBoundingClientRect();
      const ring = {
        top: box.top + scrollY - reach,
        left: box.left + scrollX - reach,
        bottom: box.bottom + scrollY + reach,
        right: box.right + scrollX + reach,
      };
      const page = document.documentElement;
      const clipped: string[] = [];
      if (ring.top < 0 || ring.left < 0) clipped.push("past the page's top or left edge");
      if (ring.right > page.clientWidth || ring.bottom > page.scrollHeight) {
        clipped.push("past the page's right or bottom edge");
      }
      const others = document.querySelectorAll(
        "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]",
      );
      for (const other of others) {
        if (other === el || other.contains(el) || el.contains(other)) continue;
        if (!other.checkVisibility({ visibilityProperty: true })) continue;
        const beside = other.getBoundingClientRect();
        if (beside.bottom <= box.top || beside.top >= box.bottom) continue;
        const contents = document.createRange();
        contents.selectNodeContents(other);
        const over = [...contents.getClientRects()].some(
          (b) =>
            Math.min(ring.right, b.right + scrollX) - Math.max(ring.left, b.left + scrollX) > 0.5 &&
            Math.min(ring.bottom, b.bottom + scrollY) - Math.max(ring.top, b.top + scrollY) > 0.5,
        );
        if (over) clipped.push(`over ${other.outerHTML.slice(0, 80)}`);
      }
      return {
        order: [...document.querySelectorAll("*")].indexOf(el),
        html: el.outerHTML.slice(0, 80),
        ring: outline && (!transparent || line !== undefined),
        color: transparent && line ? line.color : style.outlineColor,
        clipped,
      };
    });
    if (stop.order === -1 || stops.some((s) => s.order === stop.order)) break;
    stops.push(stop);
  }

  const problems = positive.map((html) => `a positive tabindex: ${html}`);
  if (ink === undefined) problems.push("no --ink token on :root to compare the focus ring with");
  for (const [i, stop] of stops.entries()) {
    const before = stops[i - 1];
    if (before && stop.order < before.order) {
      problems.push(`Tab went back up the page, from ${before.html} to ${stop.html}`);
    }
    if (!stop.ring) problems.push(`no visible outline on focus: ${stop.html}`);
    else if (ink !== undefined && stop.color !== ink) {
      problems.push(`focus ring isn't Ink (${ink}) but ${stop.color}: ${stop.html}`);
    }
    for (const why of stop.clipped) problems.push(`focus ring ${why}: ${stop.html}`);
  }
  const reached = new Set(stops.map((s) => s.order));
  for (const el of focusable) {
    if (!reached.has(el.order)) problems.push(`Tab never reached ${el.html}`);
  }
  if (problems.length > 0) {
    throw new Error(`keyboard focus:\n  ${problems.slice(0, 15).join("\n  ")}`);
  }
}
