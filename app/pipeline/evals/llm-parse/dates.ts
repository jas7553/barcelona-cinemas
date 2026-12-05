/** Reads a date as a listing page writes it, in English, Spanish or Catalan, into `YYYY-MM-DD`. */

/** Month by the first three letters of its name in any of the three languages. */
const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  ene: 1,
  gen: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  abr: 4,
  may: 5,
  mai: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  ago: 8,
  ag: 8,
  sep: 9,
  set: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  dic: 12,
  des: 12,
};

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

/** `today` is `YYYY-MM-DD`; a date without a year is the next one on or after yesterday. */
export function parseDateText(text: string, today: string): string | undefined {
  const stamp = /\b(\d{4})(\d{2})(\d{2})(?:\d{6})?\b/.exec(text);
  if (stamp) return iso(Number(stamp[1]), Number(stamp[2]), Number(stamp[3]));
  const isoDate = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoDate) return isoDate.slice(1, 4).join("-");

  const folded = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const base = new Date(`${today}T12:00:00Z`);
  for (const [word, offset] of Object.entries(RELATIVE)) {
    if (new RegExp(`\\b${word}\\b`).test(folded)) {
      const day = new Date(base.getTime() + offset * 86_400_000);
      return day.toISOString().slice(0, 10);
    }
  }
  const dayMatch = /\b(\d{1,2})\b/.exec(folded);
  const day = dayMatch?.[1];
  // After the day, so a weekday ("martes") isn't read as a month ("mar").
  const month = [...folded.slice(dayMatch?.index ?? 0).matchAll(/\b([a-z]{2,})/g)]
    .map(([, word = ""]) => MONTHS[word.slice(0, 3)] ?? MONTHS[word.slice(0, 2)])
    .find((value) => value !== undefined);
  if (day === undefined || month === undefined) return monthFirst(folded, base);
  return nextOccurrence(base, month, Number(day), /\b(20\d{2})\b/.exec(folded)?.[1]);
}

/** "Tue Dec 1", "Dec 1 2026": the month before the day. */
function monthFirst(folded: string, base: Date): string | undefined {
  for (const [, word = "", day = ""] of folded.matchAll(/\b([a-z]{3,})\.?\s+(\d{1,2})\b/g)) {
    const month = MONTHS[word.slice(0, 3)];
    if (month === undefined) continue;
    const year = /\b(20\d{2})\b/.exec(folded)?.[1];
    return nextOccurrence(base, month, Number(day), year);
  }
  return undefined;
}

/** `year` if given, else the next occurrence on or after the day before `base`. */
function nextOccurrence(base: Date, month: number, day: number, year: string | undefined): string {
  if (year !== undefined) return iso(Number(year), month, day);
  const thisYear = base.getUTCFullYear();
  const candidate = iso(thisYear, month, day);
  const yesterday = new Date(base.getTime() - 86_400_000).toISOString().slice(0, 10);
  return candidate >= yesterday ? candidate : iso(thisYear + 1, month, day);
}

/** Every date a page shows, in any of the forms `parseDateText` reads. */
export function pageDates(page: string, today: string): Set<string> {
  const folded = page.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const candidates = [
    ...folded.matchAll(/\b\d{8}(?:\d{6})?\b/g),
    ...folded.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g),
    ...folded.matchAll(/\b\d{1,2}(?:\s+de)?\s+[a-z]{2,}\.?(?:\s+(?:de\s+)?\d{4})?/g),
  ];
  return new Set(
    candidates.flatMap(([text]) => {
      const date = parseDateText(text, today);
      return date === undefined ? [] : [date];
    }),
  );
}
