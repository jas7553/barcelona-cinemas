/**
 * Collection: every provider fetched in parallel, each retried once on a transient failure or an
 * empty result and cut off at a deadline, and a provider that still has nothing standing in with
 * its last good snapshot.
 */
import { addDays } from "../shared/madrid.ts";
import type { CinemaStatus } from "./document.ts";
import { errorMessage, FetchError, HttpError, isRetryable, NotConfiguredError } from "./errors.ts";
import type { LogFields } from "./log.ts";
import { ProviderParseError } from "./providers/support.ts";
import { countShowings } from "./reconcile.ts";
import type { CinemaRegistry } from "./registry.ts";
import type {
  Provider,
  ProviderContext,
  ProviderResult,
  ScrapedFilm,
  SourceCinema,
  StoredReadings,
} from "./types.ts";
import { validateFilms } from "./validate.ts";

/** A provider's last good films, as the refresh that fetched them stored them. */
export interface ProviderSnapshot {
  /** ISO-8601 instant of that refresh. */
  fetched_at: string;
  films: ScrapedFilm[];
  cinemas?: Readonly<Record<string, SourceCinema>>;
  readings?: StoredReadings;
}

/** Keyed by provider name. */
export type ProviderSnapshots = Readonly<Record<string, ProviderSnapshot>>;

/** Covers two consecutive missed refreshes; older, the upstream schedule has likely moved on. */
const FALLBACK_MAX_AGE_MS = 24 * 3_600_000;

/**
 * A retry starts only in the first half of the collection deadline, so it has as long to run as
 * the first attempt had and a late one doesn't hold collection open to the cut-off.
 */
export interface RetryPolicy {
  delayMs: number;
}

/** Long enough for a dropped connection or a rate-limit window to clear. */
const PROVIDER_RETRY: RetryPolicy = { delayMs: 30_000 };

/** Longer than any provider's page timeout: one that stops asking then has its last answer in time. */
const WIND_DOWN_MS = 20_000;

/** A monotonic clock in ms, and a wait on it. */
export interface Timer {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realTimer: Timer = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Why a provider's fetch gave no films: the last attempt's failure and why it wasn't retried. */
interface Failure {
  outcome: "not_configured" | "not_retryable" | "over_budget" | "retry_failed" | "deadline";
  exception_type: string;
  error: string;
  http_status?: number;
  host?: string;
  /** The page it couldn't read was SiteGround's bot challenge. */
  challenge?: true;
}

type Fallback =
  | {
      used: true;
      snapshot_fetched_at: string;
      snapshot_age_hours: number;
      past_showings_dropped: number;
    }
  | { used: false; reason: "no_snapshot" | "stale"; snapshot_age_hours?: number };

/** One provider's part in a collection, for the refresh's report. */
export interface ProviderReport {
  provider: string;
  /** Where its films came from: this fetch, its snapshot, or nowhere. */
  source: "fresh" | "fallback" | "none";
  attempts: number;
  duration_ms: number;
  /** What it contributed. */
  film_count: number;
  showing_count: number;
  /** Set when every attempt threw. */
  failure?: Failure;
  /** Set when the fetch had no films, whether it threw or came back empty. */
  fallback?: Fallback;
}

export interface Collection {
  /**
   * Every provider's films in provider order, not yet reconciled across providers, each showing's
   * `sources` naming its provider.
   */
  films: ScrapedFilm[];
  /** For the next refresh: fresh films at `now`, a fallback's snapshot unchanged. */
  snapshots: Record<string, ProviderSnapshot>;
  providers: ProviderReport[];
  /**
   * Registry key to what its sources said, merged across providers: a fresh answer is checked at
   * `now`, a fallback's at its snapshot's `fetched_at`.
   */
  cinemaStatus: Map<string, CinemaStatus>;
}

/** No provider gave fresh films: the caller should keep the last published listings. */
export class CollectionError extends Error {
  override readonly name = "CollectionError";
  readonly providers: readonly ProviderReport[];

  constructor(message: string, providers: readonly ProviderReport[]) {
    super(message);
    this.providers = providers;
  }
}

export interface CollectOptions {
  previousSnapshots?: ProviderSnapshots;
  retry?: RetryPolicy;
  timer?: Timer;
  /**
   * How long collection may take, from its start: a provider still running then is cut off and
   * counts as failed. Its `windDown` aborts `WIND_DOWN_MS` before.
   */
  deadlineMs: number;
}

function errorFields(error: unknown, { secretUrls = false }: Provider): Omit<Failure, "outcome"> {
  const fields = {
    exception_type: error instanceof Error ? error.name : typeof error,
    error: errorMessage(error, secretUrls),
  };
  const host = (url: string) => (secretUrls ? {} : { host: new URL(url).hostname });
  if (error instanceof HttpError) {
    return { ...fields, http_status: error.status, ...host(error.url) };
  }
  if (error instanceof FetchError) return { ...fields, ...host(error.url) };
  if (error instanceof ProviderParseError && error.page !== undefined) {
    const { url, text } = error.page;
    return { ...fields, ...host(url), ...(text.includes("sgcaptcha") && { challenge: true }) };
  }
  return fields;
}

const BODY_HEAD_CHARS = 300;

/**
 * What tells a blocked host (a bot-challenge page) from an honestly empty programme. A secret
 * source's body can name its URL, so it goes by its size alone.
 */
function entryFields({ entry }: ProviderResult, { secretUrls = false }: Provider): LogFields {
  if (entry === undefined) return {};
  return {
    http_status: entry.status,
    content_type: entry.contentType,
    body_bytes: new TextEncoder().encode(entry.text).length,
    ...(!secretUrls && {
      host: new URL(entry.url).hostname,
      body_head: entry.text
        .slice(0, BODY_HEAD_CHARS * 2)
        .split(/\s+/)
        .filter(Boolean)
        .join(" ")
        .slice(0, BODY_HEAD_CHARS),
    }),
  };
}

type Fetched =
  | { ok: true; result: ProviderResult; attempts: number }
  | { ok: false; failure: Failure; attempts: number };

/**
 * `provider.fetch`, retried once on a transient error or zero films if the retry fits `RetryPolicy`;
 * `attempts` counts the attempts started.
 */
async function fetchWithRetry(
  provider: Provider,
  ctx: ProviderContext,
  retry: RetryPolicy,
  timer: Timer,
  attempts: { started: number },
  deadlineMs: number,
): Promise<Fetched> {
  const firstStarted = timer.now();
  const retryFits = (): boolean => timer.now() - firstStarted + retry.delayMs <= deadlineMs / 2;
  for (let attempt = 1; ; attempt++) {
    attempts.started = attempt;
    const attemptStarted = timer.now();
    const attemptFields = (): LogFields => ({
      provider: provider.name,
      attempt,
      elapsed_ms: Math.round(timer.now() - attemptStarted),
      total_elapsed_ms: Math.round(timer.now() - firstStarted),
    });
    let result: ProviderResult;
    try {
      result = await provider.fetch(ctx);
    } catch (error) {
      const details = errorFields(error, provider);
      const fields = { ...attemptFields(), ...details };
      let outcome: Failure["outcome"] | undefined;
      if (error instanceof NotConfiguredError) outcome = "not_configured";
      else if (attempt > 1) outcome = "retry_failed";
      else if (!isRetryable(error)) outcome = "not_retryable";
      else if (!retryFits()) outcome = "over_budget";
      if (outcome === undefined) {
        ctx.log.warn("provider_retry", { ...fields, retry_delay_ms: retry.delayMs });
        await timer.sleep(retry.delayMs);
        continue;
      }
      ctx.log.warn("collection_failure", { ...fields, outcome });
      return { ok: false, failure: { outcome, ...details }, attempts: attempt };
    }
    if (result.films.length > 0 || attempt > 1 || !retryFits()) {
      return { ok: true, result, attempts: attempt };
    }
    ctx.log.warn("provider_retry", {
      ...attemptFields(),
      reason: "zero_result",
      retry_delay_ms: retry.delayMs,
      ...entryFields(result, provider),
    });
    await timer.sleep(retry.delayMs);
  }
}

/**
 * A snapshot's films minus the showings that have started, or why it can't stand in: there's
 * none, or it's older than `FALLBACK_MAX_AGE_MS`. A showing starting this minute is kept.
 */
function fallbackFilms(
  snapshot: ProviderSnapshot | undefined,
  now: Date,
): { films: ScrapedFilm[]; fallback: Fallback } {
  if (snapshot === undefined)
    return { films: [], fallback: { used: false, reason: "no_snapshot" } };
  const ageMs = now.getTime() - Date.parse(snapshot.fetched_at);
  const snapshot_age_hours = Math.round(ageMs / 360_000) / 10;
  // An unreadable `fetched_at` makes the age NaN, which fails this test too.
  if (!(ageMs <= FALLBACK_MAX_AGE_MS)) {
    return {
      films: [],
      fallback: {
        used: false,
        reason: "stale",
        ...(!Number.isNaN(snapshot_age_hours) && { snapshot_age_hours }),
      },
    };
  }
  const cutoff = Math.floor(now.getTime() / 60_000) * 60_000;
  let dropped = 0;
  const films = snapshot.films.flatMap((film) => {
    const showings = film.showings.filter((showing) => Date.parse(showing.starts_at) >= cutoff);
    dropped += film.showings.length - showings.length;
    return showings.length > 0 ? [{ ...film, showings }] : [];
  });
  return {
    films,
    fallback: {
      used: true,
      snapshot_fetched_at: snapshot.fetched_at,
      snapshot_age_hours,
      past_showings_dropped: dropped,
    },
  };
}

interface ProviderOutcome {
  films: ScrapedFilm[];
  /** What its films came from: `undefined` when they came from nowhere. */
  snapshot: ProviderSnapshot | undefined;
  report: ProviderReport;
}

function listedBy(films: readonly ScrapedFilm[], provider: string): ScrapedFilm[] {
  return films.map((film) => ({
    ...film,
    showings: film.showings.map((showing) => ({ ...showing, sources: [provider] })),
  }));
}

/**
 * Each cinema's latest `checked_at` across its sources, and its `published_through`: at an
 * `english_only` cinema the latest any source reports; at a full one only its full-programme
 * sources count, their latest capped at the day before the first day any of them lost.
 */
function mergeStatus(
  outcomes: readonly (ProviderOutcome & { fullProgramme: boolean })[],
  registry: CinemaRegistry,
): Map<string, CinemaStatus> {
  const checked = new Map<string, string>();
  const through = new Map<string, string>();
  const lost = new Map<string, string>();
  const earliest = (a: string | undefined, b: string) => (a !== undefined && a < b ? a : b);
  for (const { snapshot, fullProgramme } of outcomes) {
    if (snapshot === undefined) continue;
    for (const [cinema, reported] of Object.entries(snapshot.cinemas ?? {})) {
      const known = checked.get(cinema);
      if (known === undefined || !(Date.parse(known) > Date.parse(snapshot.fetched_at))) {
        checked.set(cinema, snapshot.fetched_at);
      }
      if (!fullProgramme && registry.get(cinema)?.coverage !== "english_only") continue;
      const { published_through, lost_from } = reported;
      const latest = through.get(cinema);
      if (published_through !== undefined && (latest === undefined || published_through > latest)) {
        through.set(cinema, published_through);
      }
      if (lost_from !== undefined) lost.set(cinema, earliest(lost.get(cinema), lost_from));
    }
  }
  return new Map(
    [...checked].map(([cinema, checked_at]): [string, CinemaStatus] => {
      const latest = through.get(cinema);
      const lostFrom = lost.get(cinema);
      const day =
        latest === undefined || lostFrom === undefined || latest < lostFrom
          ? latest
          : addDays(lostFrom, -1);
      return [cinema, day === undefined ? { checked_at } : { checked_at, published_through: day }];
    }),
  );
}

interface Deadline {
  ms: number;
  windDown: AbortSignal;
  cutOff: AbortSignal;
}

/**
 * `fetchWithRetry`, or a `deadline` failure if the deadline cuts it off first. A provider cut off
 * may still be running; its requests from then on fail at once.
 */
async function fetchByDeadline(
  provider: Provider,
  ctx: ProviderContext,
  { retry, timer, deadline }: { retry: RetryPolicy; timer: Timer; deadline: Deadline },
): Promise<Fetched> {
  const { cutOff, windDown } = deadline;
  const attempts = { started: 0 };
  const fetcher: ProviderContext["fetcher"] = {
    get: (url, options) =>
      cutOff.aborted
        ? Promise.reject(new Error("the collection deadline has passed"))
        : ctx.fetcher.get(url, options),
  };
  const started = timer.now();
  let onCutOff = (): void => undefined;
  const cut = new Promise<Fetched>((resolve) => {
    onCutOff = () => {
      const failure: Failure = {
        outcome: "deadline",
        exception_type: "Deadline",
        error: `still running ${deadline.ms} ms after collection started`,
      };
      ctx.log.warn("collection_failure", {
        provider: provider.name,
        attempt: attempts.started,
        total_elapsed_ms: Math.round(timer.now() - started),
        ...failure,
      });
      resolve({ ok: false, failure, attempts: attempts.started });
    };
  });
  if (cutOff.aborted) onCutOff();
  else cutOff.addEventListener("abort", onCutOff, { once: true });
  try {
    return await Promise.race([
      fetchWithRetry(provider, { ...ctx, fetcher, windDown }, retry, timer, attempts, deadline.ms),
      cut,
    ]);
  } finally {
    cutOff.removeEventListener("abort", onCutOff);
  }
}

async function collectOne(
  provider: Provider,
  ctx: ProviderContext,
  previous: ProviderSnapshot | undefined,
  options: { retry: RetryPolicy; timer: Timer; deadline: Deadline },
): Promise<ProviderOutcome> {
  const { timer } = options;
  const started = timer.now();
  const fetched = await fetchByDeadline(provider, ctx, options);
  const duration_ms = Math.round(timer.now() - started);
  const base = { provider: provider.name, attempts: fetched.attempts, duration_ms };

  if (fetched.ok) {
    const films = validateFilms(fetched.result.films, provider.name, ctx.log);
    if (films.length === 0) {
      ctx.log.warn("provider_zero_result", {
        provider: provider.name,
        ...entryFields(fetched.result, provider),
      });
    }
    ctx.log.info("provider_collection_summary", {
      provider: provider.name,
      duration_ms,
      movie_count: films.length,
      showtime_count: countShowings(films),
    });
    if (films.length > 0) {
      const { cinemas, readings } = fetched.result;
      return {
        films,
        snapshot: {
          fetched_at: ctx.now.toISOString(),
          films,
          ...(cinemas && { cinemas }),
          ...(readings && { readings }),
        },
        report: {
          ...base,
          source: "fresh",
          film_count: films.length,
          showing_count: countShowings(films),
        },
      };
    }
  }

  // Zero films counts as a failure here too: a bot-challenge page parses to nothing.
  const trigger = fetched.ok ? "zero_result" : "failure";
  const failure = fetched.ok ? {} : { failure: fetched.failure };
  const { films, fallback } = fallbackFilms(previous, ctx.now);
  if (!fallback.used) {
    ctx.log.warn("provider_fallback_unavailable", {
      provider: provider.name,
      trigger,
      reason: fallback.reason,
      snapshot_age_hours: fallback.snapshot_age_hours,
    });
    return {
      films: [],
      snapshot: undefined,
      report: { ...base, source: "none", film_count: 0, showing_count: 0, ...failure, fallback },
    };
  }
  const showing_count = countShowings(films);
  ctx.log.warn("provider_fallback", {
    provider: provider.name,
    trigger,
    snapshot_fetched_at: fallback.snapshot_fetched_at,
    snapshot_age_hours: fallback.snapshot_age_hours,
    movie_count: films.length,
    showtime_count: showing_count,
    past_showtime_dropped_count: fallback.past_showings_dropped,
  });
  return {
    films,
    // Unchanged, original `fetched_at` included, so repeated failures age it out.
    snapshot: previous,
    report: {
      ...base,
      source: "fallback",
      film_count: films.length,
      showing_count,
      ...failure,
      fallback,
    },
  };
}

/**
 * Results keep provider order whichever provider answers first. Throws
 * `CollectionError` when every provider failed, or when those that answered had no films, whatever
 * the snapshots hold.
 */
export async function collect(
  providers: readonly Provider[],
  ctx: ProviderContext,
  { previousSnapshots = {}, retry = PROVIDER_RETRY, timer = realTimer, deadlineMs }: CollectOptions,
): Promise<Collection> {
  const windDown = new AbortController();
  const cutOff = new AbortController();
  const timeouts = [
    setTimeout(
      () => {
        windDown.abort();
      },
      Math.max(0, deadlineMs - WIND_DOWN_MS),
    ),
    setTimeout(() => {
      cutOff.abort();
    }, deadlineMs),
  ];
  const deadline = { ms: deadlineMs, windDown: windDown.signal, cutOff: cutOff.signal };
  const outcomes = await Promise.all(
    providers.map((provider) => {
      const previous = previousSnapshots[provider.name];
      const previousReadings = previous?.readings ?? {};
      return collectOne(provider, { ...ctx, previousReadings }, previous, {
        retry,
        timer,
        deadline,
      });
    }),
  ).finally(() => {
    timeouts.forEach(clearTimeout);
  });
  const reports = outcomes.map(({ report }) => report);
  if (reports.every(({ failure }) => failure !== undefined)) {
    throw new CollectionError("All providers failed to return listings", reports);
  }
  if (!reports.some(({ source }) => source === "fresh")) {
    throw new CollectionError("Providers answered but none returned films", reports);
  }
  const snapshots: Record<string, ProviderSnapshot> = {};
  for (const { report, snapshot } of outcomes) {
    if (snapshot !== undefined) snapshots[report.provider] = snapshot;
  }
  return {
    films: outcomes.flatMap(({ films, report }) => listedBy(films, report.provider)),
    snapshots,
    providers: reports,
    cinemaStatus: mergeStatus(
      outcomes.map((outcome, i) => ({
        ...outcome,
        fullProgramme: providers[i]?.fullProgramme === true,
      })),
      ctx.registry,
    ),
  };
}
