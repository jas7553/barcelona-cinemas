/**
 * Test only: recorded responses as the legacy providers' English-only steps left them, so the
 * Python goldens stay a check on everything those steps didn't touch (parsing, booking URLs, Verdi's
 * sala lookups, merging) now that the providers keep every language.
 *
 * - SensaCine: only the `original` showtimes, of films listed in English or in no language.
 * - Verdi: only V.O. session buttons, so the sala lookups are the ones Python made.
 * - The shop feed: only events with English audio or subtitles by the legacy needles, which miss
 *   the accented "Inglés". Python ignored the `version` label and read every event it kept as the
 *   original version, so each reads as "VOSE".
 */
import { z } from "zod";
import type { Fetcher, FetchResponse } from "../http.ts";

const SENSACINE_PAGES = "https://www.sensacine.com/_/showtimes/";
const VERDI_FILM_PAGES = "https://barcelona.cines-verdi.com/";
const WINDOW_SHOPS = /window\.shops\s*=\s*(\{.*?\});/s;

const SensacineEntry = z.looseObject({
  movie: z.looseObject({ languages: z.array(z.unknown()).nullish() }).nullish(),
  showtimes: z.record(z.string(), z.unknown()).nullish(),
});
const SensacinePage = z.looseObject({ results: z.array(z.unknown()) });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function sensacine(text: string): string {
  const page = SensacinePage.safeParse(parseJson(text));
  if (!page.success) return text;
  const results = page.data.results.map((raw) => {
    const entry = SensacineEntry.safeParse(raw);
    if (!entry.success) return raw;
    const languages = entry.data.movie?.languages ?? [];
    const english = languages.length === 0 || languages.includes("ENGLISH");
    const original = entry.data.showtimes?.["original"];
    return { ...entry.data, showtimes: english && original ? { original } : {} };
  });
  return JSON.stringify({ ...page.data, results });
}

/** Hides a non-V.O. button from the provider's session pattern, which needs its `<small>` label. */
function verdi(text: string): string {
  return text.replace(/<small>([^<]+)<\/small>/g, (button, label: string) =>
    label.trim().toUpperCase().startsWith("V.O") ? button : `<span>${label}</span>`,
  );
}

const Shop = z.looseObject({ events: z.array(z.unknown()).optional() });
const Event = z.looseObject({
  language: z.unknown(),
  subtitles_lang: z.unknown(),
});

function legacyEnglish(value: unknown): boolean {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  return ["english", "ingles", "angl"].some((needle) => text.includes(needle));
}

function shops(text: string): string {
  const match = WINDOW_SHOPS.exec(text);
  if (match?.[1] === undefined) return text;
  const payload = z.record(z.string(), z.unknown()).safeParse(parseJson(match[1]));
  if (!payload.success) return text;
  const kept = Object.fromEntries(
    Object.entries(payload.data).map(([id, raw]) => {
      const shop = Shop.safeParse(raw);
      if (!shop.success || shop.data.events === undefined) return [id, raw];
      const events = shop.data.events.flatMap((rawEvent) => {
        const event = Event.safeParse(rawEvent);
        if (!event.success) return [rawEvent];
        const { language, subtitles_lang } = event.data;
        if (!legacyEnglish(language) && !legacyEnglish(subtitles_lang)) return [];
        return [{ ...event.data, version: "VOSE" }];
      });
      return [id, { ...shop.data, events }];
    }),
  );
  return text.replace(match[1], () => JSON.stringify(kept));
}

function legacyResponse(response: FetchResponse): FetchResponse {
  const { url, text } = response;
  if (url.startsWith(SENSACINE_PAGES)) return { ...response, text: sensacine(text) };
  if (url.startsWith(VERDI_FILM_PAGES)) return { ...response, text: verdi(text) };
  if (WINDOW_SHOPS.test(text)) return { ...response, text: shops(text) };
  return response;
}

/** `fetcher`, answering as the legacy English-only steps would have read its responses. */
export function legacyEnglishOnly(fetcher: Fetcher): Fetcher {
  return { get: async (url, options) => legacyResponse(await fetcher.get(url, options)) };
}
