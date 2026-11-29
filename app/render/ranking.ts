/**
 * Prints Home's default order for a document, with the parts of each film's score, for tuning the
 * most relevant blend against real listings. The time defaults to the document's `generated_at`.
 *
 *   npm run ranking -- <listings.json> [--now <ISO instant>]
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULT_QUERY } from "../domain/home/query.ts";
import { relevance, TYPICAL_RATING, weightedRating } from "../domain/home/sort.ts";
import { homeView } from "../domain/home/view.ts";
import { Listings } from "../shared/listings.ts";

const { values, positionals } = parseArgs({
  options: { now: { type: "string" } },
  allowPositionals: true,
});
const [file] = positionals;
if (file === undefined) {
  process.stderr.write("usage: npm run ranking -- <listings.json> [--now <ISO instant>]\n");
  process.exit(2);
}
const doc = Listings.parse(JSON.parse(readFileSync(file, "utf8")));
const now = new Date(values.now ?? doc.generated_at);
const view = homeView(doc, now, DEFAULT_QUERY);

const fixed = (n: number | undefined, digits: number) =>
  n === undefined ? "-" : n.toFixed(digits);
const header = [
  "#",
  "section",
  "title",
  "rating",
  "votes",
  "weighted",
  "popularity",
  "showings",
  "score",
];
const rows = view.sections.flatMap((section) =>
  section.cards.map(({ film, showings }) => [
    section.id,
    film.title,
    fixed(film.rating?.average, 2),
    String(film.rating?.votes ?? "-"),
    fixed(film.rating && weightedRating(film.rating, TYPICAL_RATING), 2),
    fixed(film.popularity, 1),
    String(showings.length),
    fixed(relevance(film), 3),
  ]),
);
const table = [header, ...rows.map((row, i) => [String(i + 1), ...row])];
const widths = table[0]?.map((_, i) => Math.max(...table.map((row) => row[i]?.length ?? 0))) ?? [];
process.stdout.write(
  `${view.count} films at ${now.toISOString()}, in English, most relevant first\n` +
    table.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join("  ")).join("\n") +
    "\n",
);
