/**
 * Verdi and Verdi Park, from the cinema site's JSON API: `/api/get-events` lists every event (a
 * film in one version) with its sessions, and `/api/get-event-by-imdbid/<id>` names each session's
 * sala, and so which of the two cinemas shows it. Salas are looked up only for a film with a
 * session the previous refresh's films don't place, one film at a time: the host has blocked this
 * client before.
 */
import { z } from "zod";
import { cinemaDay } from "../../shared/madrid.ts";
import type { Collection } from "../collect.ts";
import { reportPartialFailure } from "../errors.ts";
import { isEvent } from "../events.ts";
import { type FetchResponse, getOk } from "../http.ts";
import { normalizeSubtitleLang, scrapedFilm, showingStart } from "../normalize.ts";
import { reconcile } from "../reconcile.ts";
import type {
  PipelineContext,
  Provider,
  ScrapedFilm,
  ScrapedShowing,
  VersionAudio,
} from "../types.ts";
import {
  buildShowing,
  filmsOnly,
  mapPool,
  ProviderParseError,
  sourceCinemas,
  type LabelReading,
  type ListedFilm,
} from "./support.ts";

const VERDI = "verdi";

const VERDI_BASE = "https://barcelona.cines-verdi.com";
const ADMIT_ONE_BASE = "https://verdibcn.admit-one.eu";

const EVENTS_TIMEOUT_MS = 20_000;
const LOOKUP_TIMEOUT_MS = 10_000;

const VERDI_CINEMA_KEYS: ReadonlySet<string> = new Set(["Verdi", "VP"]);

const BOOKING_SESSION = /\/seats\/(\d+)\//;
/** "tt37304295-2" is a special session of tt37304295; an id as short as "tt44892" isn't a film's. */
const IMDB_ID = /^tt\d{7,}/;
const STAMP = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;
/** The sala of a session at Verdi Park: "Sala C V.Park". */
const VP_HALL = "V.Park";
const SOLD_OUT = "2";

const text = z.string().optional().catch(undefined);

const Event = z.looseObject({
  imdbid: text,
  title_locale_name: text,
  /** "V.O. SUB. CASTELLANO", "CATALÁN", "OPERA", or blank. */
  version: text,
  /** "movie", "opera". */
  subtype: text,
  /** "Castellano", "Sin subtítulos". */
  wlanguagesubtitles: text,
  /** "Original Catalán". */
  wfeatureversion: text,
  performances: z.array(z.unknown()).catch([]),
});
type Event = z.infer<typeof Event>;

const Performance = z.looseObject({
  code: z.string().min(1),
  /** Madrid `YYYYMMDDhhmm`. */
  time: z.string().regex(STAMP),
  data: z.looseObject({ available: z.unknown() }).optional().catch(undefined),
});

const Events = z.looseObject({ result: z.array(z.unknown()) });

const Halls = z.looseObject({
  result: z.looseObject({
    events: z
      .array(
        z.looseObject({
          performances: z
            .array(z.looseObject({ performance_code: text, hall_name: text }))
            .catch([]),
        }),
      )
      .catch([]),
  }),
});

function parseJson<T>(page: FetchResponse, schema: z.ZodType<T>, what: string): T {
  let json: unknown;
  try {
    json = JSON.parse(page.text);
  } catch (error) {
    throw new ProviderParseError(`${what} is not JSON`, { cause: error, page });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ProviderParseError(`${what} has an unexpected shape`, { page });
  return parsed.data;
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

const NO_SUBTITLES = "Sin subtítulos";
const ORIGINAL_LANGUAGE = /^Original\s+(.+)$/i;

/** A session's version and audio from its label ("V.O. SUB. CASTELLANO"); `undefined` for one it can't read. */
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

/**
 * The event's `version`, or when blank, the label the site shows in its place: the subtitles'
 * language ("V.O. SUB. CASTELLANO"), or without subtitles, the original language ("CATALÁN").
 */
function eventLabel({ version, wlanguagesubtitles, wfeatureversion }: Event): string {
  if (version?.trim()) return version.trim();
  const subtitles = wlanguagesubtitles?.trim();
  if (subtitles && subtitles !== NO_SUBTITLES) return `V.O. SUB. ${subtitles.toUpperCase()}`;
  return ORIGINAL_LANGUAGE.exec(wfeatureversion?.trim() ?? "")?.[1]?.toUpperCase() ?? "";
}

/** Session code to cinema key, read back from the previous refresh's booking URLs. */
export function salaMapFromFilms(films: readonly ScrapedFilm[]): Map<string, string> {
  const salas = new Map<string, string>();
  for (const { showings } of films) {
    for (const { cinema, booking_url } of showings) {
      if (!VERDI_CINEMA_KEYS.has(cinema) || !booking_url?.startsWith(ADMIT_ONE_BASE)) continue;
      const code = BOOKING_SESSION.exec(booking_url)?.[1];
      if (code !== undefined) salas.set(code, cinema);
    }
  }
  return salas;
}

const SENSACINE = "sensacine";
const SENSACINE_LINK = /^https:\/\/verdibcn\.admit-one\.eu\/seats\/(\d+)$/;
/** On a session's booking page: "Cines Verdi Barcelona | Sala C V.Park". */
const BOOKING_PAGE_SALA = /Cines Verdi Barcelona \| (Sala [^<]+)</;
/** At most 20 s however slow Admit One is: refreshes run this after collection, in TMDb's time. */
const MAX_BOOKING_PAGES = 24;
const BOOKING_PAGE_WORKERS = 6;
const BOOKING_PAGE_TIMEOUT_MS = 5_000;

/**
 * SensaCine files Verdi Park's sessions under Verdi. Without fresh verdi listings to tell them
 * apart (`preferOwnSource`), places SensaCine's sessions at Verdi by sala: as the previous refresh's
 * films place them, else as the session's booking page names it. A session placed gets the verdi
 * provider's booking URL, so the next refresh reads its sala back (`salaMapFromFilms`); one that
 * can't be placed stays at Verdi.
 */
export async function placeSensacineVerdiSessions(
  collection: Collection,
  {
    fetcher,
    now,
    registry,
    log,
    previousFilms,
  }: PipelineContext & { previousFilms: readonly ScrapedFilm[] },
): Promise<Collection> {
  const verdiFresh = collection.providers.some(
    ({ provider, source }) => provider === VERDI && source === "fresh",
  );
  if (verdiFresh || !registry.has("VP")) return collection;

  const codeOf = ({ cinema, booking_url }: ScrapedShowing) =>
    cinema === "Verdi" ? SENSACINE_LINK.exec(booking_url ?? "")?.[1] : undefined;
  const salas = salaMapFromFilms(previousFilms);
  const unknown = new Set<string>();
  for (const { showings } of collection.films) {
    for (const showing of showings) {
      const code = codeOf(showing);
      if (
        code !== undefined &&
        showing.sources?.includes(SENSACINE) === true &&
        !salas.has(code) &&
        Date.parse(showing.starts_at) > now.getTime()
      ) {
        unknown.add(code);
      }
    }
  }
  const asked = [...unknown].slice(0, MAX_BOOKING_PAGES);
  let failed = 0;
  await mapPool(asked, BOOKING_PAGE_WORKERS, async (code) => {
    try {
      const page = await getOk(fetcher, `${ADMIT_ONE_BASE}/seats/${code}/`, {
        timeoutMs: BOOKING_PAGE_TIMEOUT_MS,
      });
      // An expired session redirects to a page without one.
      const sala = BOOKING_PAGE_SALA.exec(page.text)?.[1];
      if (sala === undefined) failed += 1;
      else salas.set(code, sala.includes(VP_HALL) ? "VP" : "Verdi");
    } catch {
      failed += 1;
    }
  });

  const place = (showing: ScrapedShowing): ScrapedShowing => {
    const code = codeOf(showing);
    const cinema = code === undefined ? undefined : salas.get(code);
    if (code === undefined || cinema === undefined) return showing;
    return { ...showing, cinema, booking_url: `${ADMIT_ONE_BASE}/seats/${code}/` };
  };
  let moved = 0;
  const films = collection.films.map((film) => ({
    ...film,
    showings: film.showings.map((showing) => {
      if (showing.sources?.includes(SENSACINE) !== true) return showing;
      const placed = place(showing);
      if (placed.cinema !== showing.cinema) moved += 1;
      return placed;
    }),
  }));
  log.info("sensacine_verdi_sessions_placed", {
    moved_to_vp: moved,
    booking_pages: asked.length,
    booking_pages_failed: failed,
    booking_pages_left: unknown.size - asked.length,
  });
  const snapshot = collection.snapshots[SENSACINE];
  return {
    ...collection,
    films,
    snapshots: {
      ...collection.snapshots,
      ...(snapshot && {
        [SENSACINE]: {
          ...snapshot,
          films: snapshot.films.map((film) => ({ ...film, showings: film.showings.map(place) })),
        },
      }),
    },
  };
}

interface Session {
  code: string;
  /** Madrid `YYYY-MM-DD` and `HH:MM`. */
  date: string;
  time: string;
  soldOut: boolean;
}

/** The event's sessions, and how many performances couldn't be read. */
function sessionsOf(event: Event): { sessions: Session[]; unreadable: number } {
  let unreadable = 0;
  const sessions = event.performances.flatMap((raw) => {
    const performance = Performance.safeParse(raw);
    if (!performance.success) {
      unreadable += 1;
      return [];
    }
    const { code, time, data } = performance.data;
    const [, year, month, day, hour, minute] = STAMP.exec(time) ?? [];
    return [
      {
        code,
        date: `${year ?? ""}-${month ?? ""}-${day ?? ""}`,
        time: `${hour ?? ""}:${minute ?? ""}`,
        soldOut: String(data?.available) === SOLD_OUT,
      },
    ];
  });
  return { sessions, unreadable };
}

export function verdiProvider(): Provider {
  // Kept across fetches: a retried fetch repeats only the lookups that failed.
  const salas = new Map<string, string>();

  return {
    name: VERDI,
    fullProgramme: true,
    async fetch({ fetcher, now, registry, log, previousFilms }) {
      for (const [code, cinema] of salaMapFromFilms(previousFilms)) salas.set(code, cinema);
      log.info("verdi_sala_map_seeded", { provider: VERDI, session_count: salas.size });

      // The one failure that means "Verdi is unreachable" rather than "nothing listed": it
      // propagates. A failed sala lookup leaves only that event's sessions out, and counts them.
      const entry = await getOk(fetcher, `${VERDI_BASE}/api/get-events`, {
        timeoutMs: EVENTS_TIMEOUT_MS,
      });
      let unreadableEvents = 0;
      let unreadablePerformances = 0;
      const read = parseJson(entry, Events, "get-events").result.flatMap((raw) => {
        const event = Event.safeParse(raw);
        const title = event.success ? event.data.title_locale_name?.trim() : undefined;
        if (!event.success || !title) {
          unreadableEvents += 1;
          return [];
        }
        const label = eventLabel(event.data);
        const { sessions, unreadable } = sessionsOf(event.data);
        unreadablePerformances += unreadable;
        return [
          {
            title,
            imdbid: event.data.imdbid?.trim() ?? "",
            label,
            kinds: [foldLabel(label), event.data.subtype ?? ""],
            sessions,
          },
        ];
      });
      if (unreadableEvents + unreadablePerformances > 0) {
        log.warn("verdi_unreadable", {
          provider: VERDI,
          event_count: unreadableEvents,
          performance_count: unreadablePerformances,
        });
      }
      // A special session ("Sesión Teta: Fatherland", tt37304295-2) goes under its film's title, so
      // it merges with the film and with other sources' listings of it.
      const titles = new Map(read.map(({ imdbid, title }) => [imdbid, title]));
      const events = read.map((event) => {
        const base = IMDB_ID.exec(event.imdbid)?.[0];
        const title = base === undefined ? undefined : titles.get(base);
        return title === undefined ? event : { ...event, title };
      });
      const films = events.filter((event) => !isEvent(event));

      const lookedUp = new Set<string>();
      for (const { imdbid, sessions } of films) {
        if (!imdbid || lookedUp.has(imdbid) || sessions.every(({ code }) => salas.has(code))) {
          continue;
        }
        lookedUp.add(imdbid);
        try {
          const response = await getOk(
            fetcher,
            `${VERDI_BASE}/api/get-event-by-imdbid/${encodeURIComponent(imdbid)}`,
            { timeoutMs: LOOKUP_TIMEOUT_MS },
          );
          const halls = parseJson(response, Halls, "get-event-by-imdbid");
          for (const { performances } of halls.result.events) {
            for (const { performance_code: code, hall_name: hall } of performances) {
              if (code && hall) salas.set(code, hall.includes(VP_HALL) ? "VP" : "Verdi");
            }
          }
        } catch (error) {
          log.warn("verdi_sala_lookup_failed", {
            provider: VERDI,
            imdb_id: imdbid,
            error: String(error),
          });
        }
      }

      const out: ListedFilm[] = events
        .filter((event) => isEvent(event))
        .map(({ title, imdbid, kinds }) => ({
          film: scrapedFilm(title, IMDB_ID.exec(imdbid)?.[0], []),
          kinds,
        }));
      let unplaced = 0;
      // A session yet to start without a sala could be at either cinema on its day.
      let lostFrom: string | undefined;
      for (const { title, imdbid, label, kinds, sessions } of films) {
        const reading = readLabel(label);
        const showings: ScrapedShowing[] = [];
        for (const session of sessions) {
          const cinema = salas.get(session.code);
          if (cinema === undefined) {
            unplaced += 1;
            const start = showingStart(session.date, session.time);
            if (start !== undefined && Date.parse(start) > now.getTime()) {
              const day = cinemaDay(new Date(start));
              if (lostFrom === undefined || day < lostFrom) lostFrom = day;
            }
            continue;
          }
          if (!registry.has(cinema)) continue;
          const showing = buildShowing({
            cinema,
            date: session.date,
            time: session.time,
            reading,
            // A dub's label names the language heard, not the subtitles.
            subtitle_lang:
              reading?.version === "original" && reading.spoken === undefined
                ? normalizeSubtitleLang(label)
                : undefined,
            booking_url: `${ADMIT_ONE_BASE}/seats/${session.code}/`,
            labels: { version: label },
          });
          if (showing !== undefined) {
            showings.push(session.soldOut ? { ...showing, sold_out: true } : showing);
          }
        }
        if (showings.length > 0) {
          out.push({ film: scrapedFilm(title, IMDB_ID.exec(imdbid)?.[0], showings), kinds });
        }
      }
      reportPartialFailure(log, VERDI, "showtimes without a sala", {
        failed: unplaced,
        total: films.reduce((sum, { sessions }) => sum + sessions.length, 0),
      });

      const answered = [...VERDI_CINEMA_KEYS].filter((key) => registry.has(key));
      const lost = lostFrom;
      return {
        films: reconcile(filmsOnly(out, VERDI, log)),
        entry,
        cinemas: sourceCinemas(
          answered,
          out,
          now,
          new Map(lost === undefined ? [] : answered.map((key) => [key, lost])),
        ),
      };
    },
  };
}
