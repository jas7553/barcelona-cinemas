/** Compares the films a model read with the films the provider read from the same pages. */
import { foldTitle } from "../../reconcile.ts";
import type { ScrapedFilm } from "../../types.ts";

export interface Showing {
  cinema: string;
  starts_at: string;
  version: string;
  booking_url?: string;
}
export type Films = Map<string, { title: string; imdbId?: string; showings: Showing[] }>;

export function fromProvider(films: readonly ScrapedFilm[]): Films {
  return new Map(
    films.map((film) => [
      foldTitle(film.title),
      {
        title: film.title,
        ...(film.imdb_id !== undefined && { imdbId: film.imdb_id }),
        showings: film.showings.map((s) => ({
          cinema: s.cinema,
          starts_at: s.starts_at,
          version: s.version ?? "unknown",
          ...(s.booking_url !== undefined && { booking_url: s.booking_url }),
        })),
      },
    ]),
  );
}

const showingKey = (s: Showing): string => `${s.cinema} ${String(Date.parse(s.starts_at))}`;

export interface Score {
  matched: number;
  missed: number;
  invented: number;
  versionWrong: number;
  urlWrong: number;
  imdbWrong: number;
  /** Films matched by their showings because the titles differ. */
  retitled: number;
}

/** The provider's film a model film is: by title, else the one sharing most of its showings. */
function counterpart(
  key: string,
  showings: readonly Showing[],
  expected: Films,
): string | undefined {
  if (expected.has(key)) return key;
  const keys = new Set(showings.map(showingKey));
  let best: [string, number] | undefined;
  for (const [candidate, film] of expected) {
    const shared = film.showings.filter((s) => keys.has(showingKey(s))).length;
    if (shared > (best?.[1] ?? 0)) best = [candidate, shared];
  }
  return best?.[0];
}

/** Prints, per film, the showings the model missed, invented or read differently. */
export function compare(expected: Films, actual: Films, print: (line: string) => void): Score {
  const score: Score = {
    matched: 0,
    missed: 0,
    invented: 0,
    versionWrong: 0,
    urlWrong: 0,
    imdbWrong: 0,
    retitled: 0,
  };
  const seen = new Set<string>();
  for (const [key, film] of actual) {
    const match = counterpart(key, film.showings, expected);
    const truth = match === undefined ? undefined : expected.get(match);
    if (match === undefined || truth === undefined || seen.has(match)) {
      print(
        `\n${film.title}: not in the provider's output (${String(film.showings.length)} showings)`,
      );
      score.invented += film.showings.length;
      continue;
    }
    seen.add(match);
    const lines: string[] = [];
    if (match !== key) {
      score.retitled += 1;
      lines.push(`  title    model "${film.title}", provider "${truth.title}"`);
    }
    if (truth.imdbId !== undefined && film.imdbId !== truth.imdbId) {
      score.imdbWrong += 1;
      lines.push(`  imdb     model ${film.imdbId ?? "none"}, provider ${truth.imdbId}`);
    }
    const want = new Map(truth.showings.map((s) => [showingKey(s), s]));
    const got = new Map(film.showings.map((s) => [showingKey(s), s]));
    for (const [k, s] of want) {
      const g = got.get(k);
      if (!g) {
        score.missed += 1;
        lines.push(`  missed   ${s.cinema} ${s.starts_at} ${s.version}`);
        continue;
      }
      score.matched += 1;
      if (g.version !== s.version) {
        score.versionWrong += 1;
        lines.push(
          `  version  ${s.cinema} ${s.starts_at}: model ${g.version}, provider ${s.version}`,
        );
      }
      if (s.booking_url !== undefined && g.booking_url !== s.booking_url) {
        score.urlWrong += 1;
        lines.push(`  url      ${s.cinema} ${s.starts_at}: model ${g.booking_url ?? "none"}`);
      }
    }
    for (const [k, g] of got) {
      if (!want.has(k)) {
        score.invented += 1;
        lines.push(`  invented ${g.cinema} ${g.starts_at} ${g.version}`);
      }
    }
    if (lines.length > 0) {
      print(`\n${film.title}: provider ${String(want.size)}, model ${String(got.size)}`);
      for (const line of lines) print(line);
    }
  }
  for (const [key, film] of expected) {
    if (seen.has(key)) continue;
    print(
      `\n${film.title}: missing from the model's output (${String(film.showings.length)} showings)`,
    );
    score.missed += film.showings.length;
  }
  return score;
}
