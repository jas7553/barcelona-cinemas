/**
 * Reconciliation: one film per identity. Runs on the providers' films before enrichment and on the
 * enriched films after it, when TMDb's imdb ids join copies listed under different titles. Where
 * sources disagree on a film's showing, `preferOwnSource` picks between them.
 */
import type { Cinema } from "../shared/listings.ts";
import type { Logger } from "./log.ts";
import type { ScrapedFilm, ScrapedShowing } from "./types.ts";

// Python's `string.whitespace` and `string.punctuation` (ASCII both), and curly quotes.
const EDGE_CHARS = /^[\t-\r !-/:-@[-`{-~“”‘’]+|[\t-\r !-/:-@[-`{-~“”‘’]+$/g;
// Python's `str.split()` whitespace (but the information separators): `\s` differs outside ASCII.
const WHITESPACE = /[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

/** Python's `str.casefold` closely enough for titles: "ß" folds to "ss", final sigma to sigma. */
function caseFold(value: string): string {
  return value.toUpperCase().toLowerCase().replaceAll("ς", "σ");
}

/** Case-folded and whitespace collapsed; unlike `normalizeTitle`, punctuation still counts. */
export function foldTitle(title: string): string {
  return caseFold(title)
    .split(WHITESPACE)
    .filter((word) => word !== "")
    .join(" ");
}

/** Case-folded, whitespace collapsed, edge punctuation and quotes stripped. */
export function normalizeTitle(title: string): string {
  return foldTitle(title.replace(EDGE_CHARS, ""));
}

/** The same film: equal imdb ids when both have one, otherwise equal normalized titles. */
export function sameFilm(left: ScrapedFilm, right: ScrapedFilm): boolean {
  if (left.imdb_id && right.imdb_id) return left.imdb_id === right.imdb_id;
  return normalizeTitle(left.title) === normalizeTitle(right.title);
}

export type ReconcileStage = "collection" | "post_enrichment";

// Caps one log line however badly a run over-merges.
const MAX_LOGGED_MERGES = 25;

/**
 * Collapses copies of the same film into one, in first-seen order: showings merged by
 * `dedupShowings` and sorted, the longest title kept, every other field the first copy's that has
 * it. A merged film answers to the title of every copy folded into it, so a copy without an imdb
 * id finds its film whatever order the copies arrive in.
 *
 * With `summary`, logs `reconcile_summary`, naming the merges across different titles: those are
 * an imdb id match doing its job or an over-merge hiding a film.
 */
export function reconcile<F extends ScrapedFilm>(
  films: readonly F[],
  summary?: { stage: ReconcileStage; log: Logger },
): F[] {
  const merged: F[] = [];
  const titles: Set<string>[] = [];
  const crossTitleMerges: string[] = [];
  for (const film of films) {
    const title = normalizeTitle(film.title);
    const index = merged.findIndex((existing, i) =>
      existing.imdb_id && film.imdb_id
        ? existing.imdb_id === film.imdb_id
        : titles[i]?.has(title) === true,
    );
    const existing = merged[index];
    if (existing === undefined) {
      merged.push(film);
      titles.push(new Set([title]));
      continue;
    }
    if (normalizeTitle(existing.title) !== title) {
      crossTitleMerges.push(`${existing.title} ← ${film.title}`);
    }
    merged[index] = mergePair(existing, film);
    titles[index]?.add(title);
  }
  if (summary) {
    const showingsIn = countShowings(films);
    const showingsOut = countShowings(merged);
    summary.log.info("reconcile_summary", {
      stage: summary.stage,
      movies_in: films.length,
      movies_out: merged.length,
      movies_merged: films.length - merged.length,
      showtimes_in: showingsIn,
      showtimes_out: showingsOut,
      showtimes_deduped: showingsIn - showingsOut,
      cross_title_merge_count: crossTitleMerges.length,
      cross_title_merges: crossTitleMerges.slice(0, MAX_LOGGED_MERGES),
    });
  }
  return merged;
}

export function countShowings(films: readonly ScrapedFilm[]): number {
  return films.reduce((sum, film) => sum + film.showings.length, 0);
}

function longerTitle(left: string, right: string): string {
  if (left.length !== right.length) return left.length > right.length ? left : right;
  return caseFold(right) < caseFold(left) ? right : left;
}

function mergePair<F extends ScrapedFilm>(left: F, right: F): F {
  const showings = dedupShowings([...left.showings, ...right.showings], showingKey).sort(
    compareShowings,
  );
  // Optional fields are absent rather than undefined, so the spread keeps the first present value.
  return { ...right, ...left, title: longerTitle(left.title, right.title), showings };
}

/** Every field a duplicate must share. */
function identity(showing: ScrapedShowing): string[] {
  return [
    showing.starts_at,
    showing.cinema,
    showing.version ?? "",
    showing.spoken ?? showing.spoken_either?.join("/") ?? "",
  ];
}

function showingKey(showing: ScrapedShowing): string {
  return identity(showing).join("|");
}

function compareShowings(a: ScrapedShowing, b: ScrapedShowing): number {
  const left = identity(a);
  const right = identity(b);
  for (const [i, value] of left.entries()) {
    const other = right[i] ?? "";
    if (value !== other) return value < other ? -1 : 1;
  }
  return 0;
}

// The fields a duplicate copy may or may not carry; each provider knows a different subset.
const INFO_FIELDS = ["booking_url", "audio_lang", "subtitle_lang", "premium_format"] as const;

function mergeShowingInfo(base: ScrapedShowing, other: ScrapedShowing): ScrapedShowing {
  let merged = base;
  for (const field of INFO_FIELDS) {
    const value = other[field];
    if (value && !merged[field]) merged = { ...merged, [field]: value };
  }
  if (other.labels) merged = { ...merged, labels: { ...other.labels, ...merged.labels } };
  if (other.sources) {
    merged = { ...merged, sources: [...new Set([...(merged.sources ?? []), ...other.sources])] };
  }
  return merged;
}

/**
 * Collapses showings with the same `key`, in first-seen order. The first copy supplies everything
 * but the info fields it lacks, which any later copy fills, so no booking link or format is lost
 * to provider order; `sources` names every copy's.
 */
export function dedupShowings(
  showings: readonly ScrapedShowing[],
  key: (showing: ScrapedShowing) => string,
): ScrapedShowing[] {
  const deduped = new Map<string, ScrapedShowing>();
  for (const showing of showings) {
    const k = key(showing);
    const existing = deduped.get(k);
    deduped.set(k, existing ? mergeShowingInfo(existing, showing) : showing);
  }
  return [...deduped.values()];
}

/** The provider listing a chain's cinemas from the chain's own programme. */
const OWN_SOURCE: Partial<Record<Cinema["chain"], string>> = { Mooby: "secondary", Verdi: "verdi" };
const SENSACINE = "sensacine";

/**
 * One film's showings, those only SensaCine listed dropped at a cinema and start the cinema's own
 * source lists the film at: the two can disagree on the version (SensaCine files some of Mooby's
 * VOSE showings under `dubbed`), and the cinema's own word wins. Where the own source lists nothing
 * at that time, or has no showings this run, SensaCine's stand.
 */
export function preferOwnSource<S extends Pick<ScrapedShowing, "cinema" | "starts_at" | "sources">>(
  showings: readonly S[],
  cinemas: ReadonlyMap<string, Pick<Cinema, "chain">>,
): S[] {
  const at = (showing: S) => `${showing.cinema} ${showing.starts_at}`;
  const ownListed = new Set(
    showings.flatMap((showing) => {
      const chain = cinemas.get(showing.cinema)?.chain;
      const own = chain === undefined ? undefined : OWN_SOURCE[chain];
      return own !== undefined && showing.sources?.includes(own) === true ? [at(showing)] : [];
    }),
  );
  const sensacineOnly = ({ sources = [] }: S) =>
    sources.length > 0 && sources.every((source) => source === SENSACINE);
  return showings.filter((showing) => !(sensacineOnly(showing) && ownListed.has(at(showing))));
}
