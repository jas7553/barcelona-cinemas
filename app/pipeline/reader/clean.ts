/** Shrinks a listing page to what a model needs to read its showings, knowing nothing of the site. */
import { load, type CheerioAPI } from "cheerio";

type AnyNode = Parameters<CheerioAPI["contains"]>[1];
type Element = Extract<AnyNode, { attribs: unknown }>;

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
  /** Texts starting with a time: on a listing page, nearly always its showtimes. */
  showtimes: number;
  /** Links whose text starts with a time (a sold-out showing shows its time unlinked). */
  linkedShowtimes: number;
}

interface Showtime {
  element: Element;
  /** Its text starts with `HH:MM` or `HH.MM`. */
  timed: boolean;
  /** It is a link whose text starts with a time, `20h20` included. */
  linked: boolean;
}

/** Each text starting with a time, as its element. */
function showtimeElements($: CheerioAPI): Showtime[] {
  const found: Showtime[] = [];
  $("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const child of element.children) {
      if (!("data" in child) || !/^\s*\d{1,2}[:.h]\d{2}\b/.test(child.data)) continue;
      const timed = /^\s*\d{1,2}[:.]\d{2}\b/.test(child.data);
      const linked =
        element.name === "a" &&
        element.attribs["href"] !== undefined &&
        element.firstChild === child;
      if (timed || linked) found.push({ element, timed, linked });
    }
  });
  return found;
}

function ancestors(node: AnyNode): AnyNode[] {
  const chain: AnyNode[] = [];
  for (let current: AnyNode | null = node; current; current = current.parent)
    chain.unshift(current);
  return chain;
}

/**
 * The part of the page holding its showtimes: the nearest section, article or main around them all
 * (a narrower part can lose a cinema or date heading), and the page's first heading if outside it.
 */
function showtimeSection($: CheerioAPI, showtimes: readonly Element[]): AnyNode[] | undefined {
  const [first, ...rest] = showtimes;
  if (first === undefined) return undefined;
  let common = ancestors(first);
  for (const element of rest) {
    const chain = ancestors(element);
    let depth = 0;
    while (depth < common.length && common[depth] === chain[depth]) depth += 1;
    common = common.slice(0, depth);
  }
  const section = common.findLast(
    (node): node is Element =>
      "attribs" in node && ["section", "article", "main"].includes(node.name),
  );
  if (section === undefined) return undefined;
  const heading = $("h1").get(0);
  return heading && !$.contains(section, heading) ? [heading, section] : [section];
}

export function cleanHtml(html: string): CleanPage {
  const raw = load(html);
  raw(DROPPED_ELEMENTS).remove();
  raw("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const [name, value] of Object.entries(element.attribs)) {
      if (!keeps(name, value)) raw(element).removeAttr(name);
    }
  });
  const squeezed = (raw("body").html() ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(span|strong|em|b|i|small|time|source)>/g, " ")
    .replace(/<(div|p|section|article|main|a|dl|ul|li)>\s*<\/\1>/g, "")
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .trim();
  const $ = load(squeezed, null, false);
  const showtimes = showtimeElements($);
  const kept =
    showtimeSection(
      $,
      showtimes.map(({ element }) => element),
    ) ?? $.root().contents().get();
  const links: string[] = [];
  $(kept)
    .find("a[href]")
    .addBack("a[href]")
    .each((_, anchor) => {
      if (!("attribs" in anchor)) return;
      const href = anchor.attribs["href"] ?? "";
      if (!links.includes(href)) links.push(href);
      $(anchor).attr("href", `L${String(links.indexOf(href))}`);
    });
  return {
    text: kept.map((node) => $.html(node)).join(""),
    links,
    showtimes: showtimes.filter(({ timed }) => timed).length,
    linkedShowtimes: showtimes.filter(({ linked }) => linked).length,
  };
}
