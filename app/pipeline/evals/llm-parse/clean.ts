/** Shrinks a listing page to what a model needs to read its showings, knowing nothing of the site. */
import { load } from "cheerio";

const DROPPED_ELEMENTS =
  "script, style, svg, noscript, link, meta, img, picture, video, iframe, header, nav, aside, footer, form, button, dialog";

/**
 * Attributes worth keeping wherever they appear: links, and data a page hides in attributes, except
 * bare numeric ids (a date stamp, 8 to 14 digits, stays).
 */
function keeps(name: string, value: string): boolean {
  if (name === "href") return /^https?:/.test(value);
  if (/^\d+$/.test(value)) return /^\d{8}(\d{4}|\d{6})?$/.test(value);
  return /^(data-|x-|datetime$)/.test(name) && /\d/.test(value);
}

/** A cleaned page, its links replaced by references (`L0`, `L1`…) into `links`. */
export interface CleanPage {
  text: string;
  links: string[];
}

export function cleanHtml(html: string): CleanPage {
  const $ = load(html);
  $(DROPPED_ELEMENTS).remove();
  const links: string[] = [];
  $("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const [name, value] of Object.entries(element.attribs)) {
      if (!keeps(name, value)) $(element).removeAttr(name);
      else if (name === "href") {
        if (!links.includes(value)) links.push(value);
        $(element).attr("href", `L${String(links.indexOf(value))}`);
      }
    }
  });
  const text = ($("body").html() ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(span|strong|em|b|i|small|time|source)>/g, " ")
    .replace(/<(div|p|section|article|main|a|dl|ul|li)>\s*<\/\1>/g, "")
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .trim();
  return { text, links };
}

/**
 * A stand-in for a redesign: renames every data attribute, rewrites "Sun 29 Nov 12:00"-style
 * values as "29 Nov (Sun) 12:00" and swaps container and heading elements, so nothing a prompt
 * was tuned on stays put.
 */
export function restructure(html: string): string {
  const $ = load(html);
  $("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const [name, value] of Object.entries(element.attribs)) {
      if (!/^(data-|x-)/.test(name)) continue;
      $(element).removeAttr(name);
      $(element).attr(
        `data-v${String(name.length)}`,
        value.replace(/^(\w{3}) (\d{1,2}) (\w{3})/, "$2 $3 ($1)"),
      );
    }
  });
  for (const [from, to] of [
    ["h2", "h4"],
    ["h3", "h5"],
    ["div", "section"],
  ] as const) {
    $(from).each((_, element) => {
      if ("tagName" in element) element.tagName = to;
    });
  }
  return $.html();
}
