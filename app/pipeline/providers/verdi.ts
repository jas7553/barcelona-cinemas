/**
 * Verdi and Verdi Park, from the cinema's own site: a cartellera page, a page per film with
 * JSON-LD and one booking button per session, and the Admit One seat page behind each button,
 * which names the sala and so which of the two cinemas shows it.
 *
 * Admit One is the slowest and least reliable dependency: a bad spell there once ate a whole
 * refresh's budget. So the seat lookups time out fast, run a few at a time after every film page
 * is in, cover one session per time slot, and skip any session already resolved in the previous
 * refresh's films. The film pages stay one at a time: their host has blocked this client before.
 */
import { z } from "zod";
import { cinemaDay } from "../../shared/madrid.ts";
import { getOk } from "../http.ts";
import { normalizeSubtitleLang, scrapedFilm, showingStart } from "../normalize.ts";
import { reportPartialFailure } from "../errors.ts";
import { reconcile } from "../reconcile.ts";
import type { Logger } from "../log.ts";
import { readDaily } from "../reader/daily.ts";
import type { Converse, PageShowing } from "../reader/reader.ts";
import { logShadow } from "../reader/shadow.ts";
import type {
  Provider,
  ProviderContext,
  ScrapedFilm,
  ScrapedShowing,
  VersionAudio,
} from "../types.ts";
import { isEvent } from "../events.ts";
import {
  buildShowing,
  filmsOnly,
  mapPool,
  sourceCinemas,
  type LabelReading,
  type ListedFilm,
} from "./support.ts";

const VERDI = "verdi";

const VERDI_BASE = "https://barcelona.cines-verdi.com";
const ADMIT_ONE_BASE = "https://verdibcn.admit-one.eu";

const PAGE_TIMEOUT_MS = 15_000;
/** Seat pages answer in well under a second when healthy; the ceiling bounds a hung host. */
const SALA_TIMEOUT_MS = 3_000;
const SALA_WORKERS = 4;

const VERDI_CINEMA_KEYS: ReadonlySet<string> = new Set(["Verdi", "VP"]);

const BOOKING_SESSION = /\/seats\/(\d+)\//;
/** `href="/some-slug" class="group"`: a film card on the cartellera. */
const FILM_LINK = /href="(\/[a-z][a-z0-9-]+)"\s+class="group"/g;
/**
 * A session button on a film page:
 * `<a href=".../seats/217082/" x-show="!isPast(&#039;20260628180000&#039;)" ...>
 *  <time>18:00</time><small>CASTELLÀ</small></a>`
 */
const SESSION =
  /href="https:\/\/verdibcn\.admit-one\.eu\/seats\/(\d+)\/"[^>]*x-show="!isPast\(&#039;(\d{14})&#039;\)"[^>]*>\s*<time>(\d{2}:\d{2})<\/time>\s*<small>([^<]+)<\/small>/g;
const LD_JSON = /<script[^>]+type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs;
const IMDB = /imdb\.com\/title\/(tt\d+)/;
/** The seat page's sala line: a numeric sala is Verdi, a letter plus "V.Park" is Verdi Park. */
const VP_SALA = /Sala [A-Z] V\.Park/;
const VERDI_SALA = /Cines Verdi Barcelona \| Sala \d/;

export interface VerdiSession {
  /** Madrid `YYYY-MM-DD`. */
  date: string;
  /** Madrid `HH:MM`. */
  time: string;
  id: string;
  bookingUrl: string;
  /** The button's own label: "V.O. SUB. CASTELLÀ", "CASTELLÀ". */
  label: string;
}

export interface VerdiFilm {
  title: string;
  imdbId: string | undefined;
  sessions: VerdiSession[];
}

const LdItem = z.looseObject({
  "@type": z.literal("Movie"),
  name: z.string().optional().catch(undefined),
  sameAs: z
    .union([z.string(), z.array(z.unknown())])
    .optional()
    .catch(undefined),
});
const LdRoot = z.looseObject({ "@graph": z.array(z.unknown()).catch([]) });

/** The film's title and IMDb id from its page's JSON-LD. */
export function extractFilmMeta(
  html: string,
): { title: string; imdbId: string | undefined } | undefined {
  for (const [, body = ""] of html.matchAll(LD_JSON)) {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      continue;
    }
    const root = LdRoot.safeParse(json);
    if (!root.success) continue;
    for (const raw of root.data["@graph"]) {
      const item = LdItem.safeParse(raw);
      const title = item.success ? item.data.name?.trim() : undefined;
      if (!item.success || !title) continue;
      const { sameAs = "" } = item.data;
      const urls =
        typeof sameAs === "string" ? sameAs : sameAs.filter((s) => typeof s === "string").join(" ");
      return { title, imdbId: IMDB.exec(urls)?.[1] };
    }
  }
  return undefined;
}

/** Every session button on a film page, whatever its language. */
export function parseSessions(html: string): VerdiSession[] {
  return [...html.matchAll(SESSION)].flatMap(([, id, stamp, time, label]) =>
    id === undefined || stamp === undefined || time === undefined || label === undefined
      ? []
      : [
          {
            date: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`,
            time,
            id,
            bookingUrl: `${ADMIT_ONE_BASE}/seats/${id}/`,
            label: label.trim(),
          },
        ],
  );
}

/** A label uppercased with accents removed, so CATALÁN and CATALÀ read alike. */
function foldLabel(label: string): string {
  return label.trim().normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
}

/** Labels naming only the language heard: Verdi shows Spanish films in Spanish this way. */
const SPOKEN: Readonly<Record<string, string>> = {
  CASTELLA: "es",
  CASTELLANO: "es",
  CATALA: "ca",
  CATALAN: "ca",
};

/** The label for a screening with no dialogue: the original, with no language heard. */
const NO_DIALOGUE = "SENSE DIALEGS";

/** The label of an opera relay, which the site doesn't list (see `isEvent`). */
const EVENT_LABEL = "OPERA";

/** A session button's version and audio ("V.O. SUB. CASTELLÀ"); `undefined` for a label it can't read. */
export function verdiVersion(label: string): VersionAudio | undefined {
  const normalized = foldLabel(label);
  if (normalized === NO_DIALOGUE) return { version: "original", audio_lang: "none" };
  if (normalized.startsWith("V.O")) return { version: "original" };
  return SPOKEN[normalized] === undefined
    ? undefined
    : { version: "original", audio_lang: "other" };
}

/** `verdiVersion`, naming the language heard where the version waits on the film's language. */
function readLabel(label: string): LabelReading | undefined {
  const reading = verdiVersion(label);
  const spoken = SPOKEN[foldLabel(label)];
  return reading && spoken !== undefined ? { ...reading, spoken } : reading;
}

/** Session ids by time slot, each slot's latest date first: a slot's sessions share a sala. */
export function slots(film: VerdiFilm): string[][] {
  const byTime = new Map<string, VerdiSession[]>();
  for (const session of film.sessions) {
    byTime.set(session.time, [...(byTime.get(session.time) ?? []), session]);
  }
  return [...byTime.values()].map((slot) =>
    [...slot].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).map(({ id }) => id),
  );
}

/** Session id to cinema key, read back from the previous refresh's booking URLs. */
export function salaMapFromFilms(films: readonly ScrapedFilm[]): Map<string, string> {
  const salas = new Map<string, string>();
  for (const { showings } of films) {
    for (const { cinema, booking_url } of showings) {
      if (!VERDI_CINEMA_KEYS.has(cinema) || !booking_url?.startsWith(ADMIT_ONE_BASE)) continue;
      const id = BOOKING_SESSION.exec(booking_url)?.[1];
      if (id !== undefined) salas.set(id, cinema);
    }
  }
  return salas;
}

/** A session as the model copied it: its id and booking URL from its link, its label verbatim. */
function modelSession({ date, time, labels, booking_url }: PageShowing): VerdiSession[] {
  const id = booking_url === undefined ? undefined : BOOKING_SESSION.exec(booking_url)?.[1];
  return id === undefined || booking_url === undefined
    ? []
    : [{ date, time, id, bookingUrl: booking_url, label: labels.join(" ") }];
}

/** The shadow's own logs would repeat the parser's (events excluded, unknown versions). */
const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export interface VerdiOptions {
  /** Narrows the cartellera to these film paths ("/obsession"); recordings hold only a few. */
  slugs?: readonly string[];
  /** The page reader's model, in shadow: its films are compared with the parser's, not returned. */
  converse?: Converse;
}

export function verdiProvider({ slugs: onlySlugs, converse }: VerdiOptions = {}): Provider {
  // Kept across fetches: a retried fetch repeats only the lookups that failed.
  const salas = new Map<string, string>();

  return {
    name: VERDI,
    fullProgramme: true,
    async fetch(ctx) {
      const { fetcher, now, registry, log, previousFilms } = ctx;
      for (const [id, cinema] of salaMapFromFilms(previousFilms)) salas.set(id, cinema);

      const lookup = async (id: string): Promise<string | undefined> => {
        try {
          const page = await getOk(fetcher, `${ADMIT_ONE_BASE}/seats/${id}/`, {
            timeoutMs: SALA_TIMEOUT_MS,
          });
          if (VP_SALA.test(page.text)) return "VP";
          if (VERDI_SALA.test(page.text)) return "Verdi";
          log.warn("verdi_sala_unrecognized", { provider: VERDI, session: id });
        } catch (error) {
          log.warn("verdi_sala_lookup_failed", {
            provider: VERDI,
            session: id,
            error: String(error),
          });
        }
        return undefined;
      };

      const resolveSalas = async (films: readonly VerdiFilm[]): Promise<void> => {
        // A slot's latest session is the one to ask about: film pages still list today's sessions
        // that have started, and Admit One answers those with an "expired" page naming no sala.
        const filmSlots = films.flatMap(slots);
        const unknown = filmSlots.flatMap(([latest, ...rest]) =>
          latest !== undefined && ![latest, ...rest].some((id) => salas.has(id)) ? [latest] : [],
        );
        const resolved = await mapPool(unknown, SALA_WORKERS, lookup);
        unknown.forEach((id, i) => {
          const cinema = resolved[i];
          if (cinema !== undefined) salas.set(id, cinema);
        });
        for (const ids of filmSlots) {
          const cinema = ids.map((id) => salas.get(id)).find((key) => key !== undefined);
          if (cinema !== undefined) for (const id of ids) salas.set(id, cinema);
        }
      };

      /** The films' showings at the sala each session resolved to, and what couldn't be placed. */
      const listed = (films: readonly VerdiFilm[], pagesLost: boolean) => {
        const out: ListedFilm[] = [];
        let unresolved = 0;
        // A lost film page could list sessions at either cinema on any day, and a session yet to start
        // without a sala could be at either cinema on its day.
        let lostFrom = pagesLost ? cinemaDay(now) : undefined;
        for (const film of films) {
          const showings: ScrapedShowing[] = [];
          // A film with only opera sessions goes on as an event, so the exclusion is logged; with
          // other sessions too, only the opera ones are left out.
          const isOpera = (label: string) =>
            isEvent({ title: film.title, kinds: [foldLabel(label)] });
          const allEvents =
            film.sessions.length > 0 && film.sessions.every((s) => isOpera(s.label));
          for (const session of film.sessions) {
            if (!allEvents && isOpera(session.label)) continue;
            const cinema = salas.get(session.id);
            if (cinema === undefined) {
              unresolved += 1;
              const start = showingStart(session.date, session.time);
              if (start !== undefined && Date.parse(start) > now.getTime()) {
                const day = cinemaDay(new Date(start));
                if (lostFrom === undefined || day < lostFrom) lostFrom = day;
              }
            } else if (registry.has(cinema)) {
              const reading = allEvents ? undefined : readLabel(session.label);
              const showing = buildShowing({
                cinema,
                date: session.date,
                time: session.time,
                reading,
                // A dub's label names the language heard, not the subtitles.
                subtitle_lang:
                  reading?.version === "original" && reading.spoken === undefined
                    ? normalizeSubtitleLang(session.label)
                    : undefined,
                booking_url: session.bookingUrl,
                labels: { version: session.label },
              });
              if (showing !== undefined) showings.push(showing);
            }
          }
          if (showings.length > 0) {
            out.push({
              film: scrapedFilm(film.title, film.imdbId, showings),
              kinds: allEvents ? [EVENT_LABEL] : [],
            });
          }
        }
        return { out, unresolved, lostFrom };
      };

      const shadowRead = async (
        pages: readonly { url: string; html: string }[],
        parsed: readonly ScrapedFilm[],
        converse: Converse,
        { previousReadings = {}, windDown, archive }: ProviderContext,
      ) => {
        const readings = await readDaily(pages, {
          converse,
          now,
          previous: previousReadings,
          checks: { requireLink: true },
          log,
          provider: VERDI,
          windDown,
          archive,
        });
        const read = readings.pages.flatMap((reading): VerdiFilm[] =>
          reading === undefined
            ? []
            : [
                {
                  title: reading.title,
                  imdbId: reading.imdbId,
                  sessions: reading.showings.flatMap(modelSession),
                },
              ],
        );
        await resolveSalas(read);
        const model = reconcile(filmsOnly(listed(read, false).out, VERDI, quiet));
        logShadow(log, now, VERDI, parsed, model, readings);
        return readings.stored;
      };

      // The one failure that means "Verdi is unreachable" rather than "nothing listed": it
      // propagates. One bad film page is skipped and counted.
      const cartellera = await getOk(fetcher, `${VERDI_BASE}/cartellera`, {
        timeoutMs: PAGE_TIMEOUT_MS,
      });
      const found = [...new Set([...cartellera.text.matchAll(FILM_LINK)].map(([, slug]) => slug))];
      const slugs = found.filter(
        (slug): slug is string => slug !== undefined && (onlySlugs?.includes(slug) ?? true),
      );
      log.info("verdi_sala_map_seeded", { provider: VERDI, session_count: salas.size });

      const films: VerdiFilm[] = [];
      const pages: { url: string; html: string }[] = [];
      let failedPages = 0;
      for (const slug of slugs) {
        try {
          const page = await getOk(fetcher, `${VERDI_BASE}${slug}`, { timeoutMs: PAGE_TIMEOUT_MS });
          pages.push({ url: page.url, html: page.text });
          const meta = extractFilmMeta(page.text);
          if (meta) films.push({ ...meta, sessions: parseSessions(page.text) });
        } catch (error) {
          log.warn("verdi_film_page_failed", { provider: VERDI, slug, error: String(error) });
          failedPages += 1;
        }
      }
      reportPartialFailure(log, VERDI, "film pages", { failed: failedPages, total: slugs.length });

      await resolveSalas(films);
      const { out, unresolved, lostFrom } = listed(films, failedPages > 0);
      reportPartialFailure(log, VERDI, "showtimes without a sala", {
        failed: unresolved,
        total: films.reduce((sum, film) => sum + film.sessions.length, 0),
      });
      const answered = [...VERDI_CINEMA_KEYS].filter((key) => registry.has(key));
      const parsed = reconcile(filmsOnly(out, VERDI, log));
      const readings = converse && (await shadowRead(pages, parsed, converse, ctx));
      return {
        films: parsed,
        ...(readings && { readings }),
        entry: cartellera,
        cinemas: sourceCinemas(
          answered,
          out,
          now,
          new Map(lostFrom === undefined ? [] : answered.map((key) => [key, lostFrom])),
        ),
      };
    },
  };
}
