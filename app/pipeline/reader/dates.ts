/** Reads a date as a listing page writes it, in English, Spanish or Catalan, into `YYYY-MM-DD`. */
import { addDays, isCalendarDay } from "../../shared/madrid.ts";

/** Month names in English, Spanish and Catalan, accent-folded. */
const MONTH_NAMES: readonly (readonly string[])[] = [
  ["january", "enero", "gener"],
  ["february", "febrero", "febrer"],
  ["march", "marzo", "marc"],
  ["april", "abril"],
  ["may", "mayo", "maig"],
  ["june", "junio", "juny"],
  ["july", "julio", "juliol"],
  ["august", "agosto", "agost"],
  ["september", "septiembre", "setiembre", "setembre"],
  ["october", "octubre"],
  ["november", "noviembre", "novembre"],
  ["december", "diciembre", "desembre"],
];

/** A month's name or an abbreviation of at least three letters ("ag" for agost), so "martes" and "mayores" aren't months. */
function monthOf(word: string): number | undefined {
  if (word === "ag") return 8;
  if (word.length < 3) return undefined;
  const index = MONTH_NAMES.findIndex((names) => names.some((name) => name.startsWith(word)));
  return index === -1 ? undefined : index + 1;
}

const RELATIVE: Readonly<Record<string, number>> = {
  today: 0,
  hoy: 0,
  avui: 0,
  tomorrow: 1,
  manana: 1,
  dema: 1,
};

const iso = (year: number, month: number, day: number): string =>
  `${String(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const valid = (date: string): string | undefined => (isCalendarDay(date) ? date : undefined);

const ROLLOVER_DAYS = 8;

/**
 * `today` is `YYYY-MM-DD`; a date without a year is the next one on or after `ROLLOVER_DAYS` ago.
 */
export function parseDateText(text: string, today: string): string | undefined {
  const stamp = /\b(\d{4})(\d{2})(\d{2})(?:\d{4}|\d{6})?\b/.exec(text);
  if (stamp) return valid(iso(Number(stamp[1]), Number(stamp[2]), Number(stamp[3])));
  const isoDate = /\b\d{4}-\d{2}-\d{2}\b/.exec(text);
  if (isoDate) return valid(isoDate[0]);
  // Day first, as Spanish and Catalan sites write it: "19/12/26".
  const numeric = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(text);
  if (numeric) {
    const [, day = "", month = "", year = ""] = numeric;
    return valid(iso(Number(year.length === 2 ? `20${year}` : year), Number(month), Number(day)));
  }

  const folded = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  for (const [word, offset] of Object.entries(RELATIVE)) {
    if (new RegExp(`\\b${word}\\b`).test(folded)) return addDays(today, offset);
  }
  const dayMatch = /\b(\d{1,2})\b/.exec(folded);
  const day = dayMatch?.[1];
  // After the day, so a weekday ("mar 1 de diciembre") isn't read as a month.
  const month = [...folded.slice(dayMatch?.index ?? 0).matchAll(/\b([a-z]{2,})/g)]
    .map(([, word = ""]) => monthOf(word))
    .find((value) => value !== undefined);
  if (day === undefined || month === undefined) return monthFirst(folded, today);
  return nextOccurrence(today, month, Number(day), /\b(20\d{2})\b/.exec(folded)?.[1]);
}

/** "Tue Dec 1", "Dec 1 2026": the month before the day. */
function monthFirst(folded: string, today: string): string | undefined {
  for (const [, word = "", day = ""] of folded.matchAll(/\b([a-z]{3,})\.?\s+(\d{1,2})\b/g)) {
    const month = monthOf(word);
    if (month === undefined) continue;
    return nextOccurrence(today, month, Number(day), /\b(20\d{2})\b/.exec(folded)?.[1]);
  }
  return undefined;
}

function nextOccurrence(
  today: string,
  month: number,
  day: number,
  year: string | undefined,
): string | undefined {
  if (year !== undefined) return valid(iso(Number(year), month, day));
  const thisYear = Number(today.slice(0, 4));
  const candidate = iso(thisYear, month, day);
  return valid(
    candidate >= addDays(today, -ROLLOVER_DAYS) ? candidate : iso(thisYear + 1, month, day),
  );
}

/** Every date a page shows, in any of the forms `parseDateText` reads. */
export function pageDates(page: string, today: string): Set<string> {
  const folded = page.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const candidates = [
    ...folded.matchAll(/\b\d{8}(?:\d{4}|\d{6})?\b/g),
    ...folded.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g),
    ...folded.matchAll(/\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g),
    ...folded.matchAll(/\b\d{1,2}(?:\s+de)?\s+[a-z]{2,}\.?(?:\s+(?:de\s+)?\d{4})?/g),
    ...folded.matchAll(/\b[a-z]{3,}\.?\s+\d{1,2}\b(?:,?\s+\d{4})?/g),
  ];
  return new Set(
    candidates.flatMap(([text]) => {
      const date = parseDateText(text, today);
      return date === undefined ? [] : [date];
    }),
  );
}
