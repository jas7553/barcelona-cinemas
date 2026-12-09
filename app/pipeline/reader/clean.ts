/** Shrinks a listing page to what a model needs to read its showings, knowing nothing of the site. */
import { load, type CheerioAPI } from "cheerio";

type AnyNode = Parameters<CheerioAPI["contains"]>[1];
type Element = Extract<AnyNode, { attribs: unknown }>;
type Text = Extract<AnyNode, { data: string }>;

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

const STARTS_WITH_TIME = /^\s*(\d{1,2})[:.h](\d{2})\b(?:\s*h\b)?/i;

/** A text starting with a time: on a listing page, nearly always a showtime. */
export interface Showtime {
  /** `HH:MM`. */
  time: string;
  /** The rest of its text, whitespace-collapsed; empty if none. */
  label: string;
  link?: string;
  /** Its text starts with `HH:MM` or `HH.MM`. */
  timed: boolean;
  /** It is a link whose text starts with a time, `20h20` included (a sold-out one isn't). */
  linked: boolean;
  /** Text that may give its date, best first: its element's attribute values, then the text before it. */
  dateHints: string[];
}

/**
 * A cleaned page: links replaced by references (`L0`, `L1`…) into `links`, showtimes given ids
 * `T0`, `T1`… into `showtimes`, and headings ids `C0`, `C1`… into `headings`.
 */
export interface CleanPage {
  text: string;
  links: string[];
  showtimes: Showtime[];
  headings: string[];
}

interface Found {
  element: Element;
  text: Text;
  timed: boolean;
  linked: boolean;
}

/** Each text starting with a time, as its element. */
function showtimeElements($: CheerioAPI): Found[] {
  const found: Found[] = [];
  $("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const child of element.children) {
      if (!("data" in child) || !STARTS_WITH_TIME.test(child.data)) continue;
      const timed = /^\s*\d{1,2}[:.]\d{2}\b/.test(child.data);
      const linked =
        element.name === "a" &&
        element.attribs["href"] !== undefined &&
        element.firstChild === child;
      if (timed || linked) found.push({ element, text: child, timed, linked });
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

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

const HINTS_BEFORE = 10;

/** For each showtime id, the text runs before it, nearest first, skipping showtimes' own text. */
function textBefore(text: string): Map<number, string[]> {
  const runs: string[] = [];
  const before = new Map<number, string[]>();
  for (const [token] of text.matchAll(/<[^>]*>|[^<]+/g)) {
    if (token.startsWith("<")) {
      const id = / id="T(\d+)"/.exec(token)?.[1];
      if (id !== undefined) before.set(Number(id), runs.slice(-HINTS_BEFORE).reverse());
    } else {
      const run = collapse(token);
      if (run !== "" && !STARTS_WITH_TIME.test(run)) runs.push(run);
    }
  }
  return before;
}

/**
 * Gives each showtime its id: on its element, or, where an element holds several (`16:00<br>18:00`),
 * on a `<span>` around each text.
 */
function numberShowtimes($: CheerioAPI, found: readonly Found[], links: readonly string[]) {
  const perElement = new Map<Element, number>();
  for (const { element } of found) perElement.set(element, (perElement.get(element) ?? 0) + 1);
  return found.map(({ element, text, timed, linked }, index): Showtime => {
    const whole = collapse($(element).text());
    const own =
      perElement.get(element) === 1 && STARTS_WITH_TIME.test(whole) ? whole : collapse(text.data);
    const [match = "", hours = "", minutes = ""] = STARTS_WITH_TIME.exec(own) ?? [];
    const ref =
      $(element).closest("a[href]").attr("href") ?? $(element).find("a[href]").attr("href");
    const link = ref === undefined ? undefined : links[Number(ref.slice(1))];
    const dateHints = Object.entries(element.attribs)
      .filter(([name]) => name !== "href" && name !== "id")
      .map(([, value]) => value);
    const id = `T${String(index)}`;
    if (perElement.get(element) === 1) $(element).attr("id", id);
    else $(text).wrap(`<span id="${id}"></span>`);
    return {
      time: `${hours.padStart(2, "0")}:${minutes}`,
      label: own.slice(match.length).trim(),
      ...(link !== undefined && { link }),
      timed,
      linked,
      dateHints,
    };
  });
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
  // Unwrapped in the tree, not the markup: a regex can't tell which opening tag a closing one ends.
  raw("span, strong, em, b, i, small, time, source").each((_, element) => {
    if (Object.keys(element.attribs).length > 0) return;
    raw(element).before(" ").after(" ").replaceWith(raw(element).contents());
  });
  const squeezed = (raw("body").html() ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(div|p|section|article|main|a|dl|ul|li)>\s*<\/\1>/g, "")
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .trim();
  const $ = load(squeezed, null, false);
  const found = showtimeElements($);
  const kept =
    showtimeSection(
      $,
      found.map(({ element }) => element),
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
  const showtimes = numberShowtimes($, found, links);
  const headings = $(kept)
    .find("h1, h2, h3, h4, h5, h6")
    .addBack("h1, h2, h3, h4, h5, h6")
    .toArray()
    .map((heading, index) => {
      $(heading).attr("id", `C${String(index)}`);
      return collapse($(heading).text());
    });
  const text = kept.map((node) => $.html(node)).join("");
  const before = textBefore(text);
  for (const [index, showtime] of showtimes.entries()) {
    showtime.dateHints.push(...(before.get(index) ?? []));
  }
  return { text, links, showtimes, headings };
}
