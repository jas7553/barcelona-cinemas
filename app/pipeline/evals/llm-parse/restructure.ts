import { load } from "cheerio";

/**
 * A stand-in for a redesign: renames every data attribute, rewrites "Sun 29 Nov 12:00"-style
 * values as "29 Nov (Sun) 12:00" and swaps container and heading elements, so nothing a prompt
 * was tuned on stays put.
 */
export function restructure(html: string): string {
  const $ = load(html);
  let renamed = 0;
  $("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const [name, value] of Object.entries(element.attribs)) {
      if (!/^(data-|x-)/.test(name)) continue;
      $(element).removeAttr(name);
      $(element).attr(
        `data-v${String((renamed += 1))}`,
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
