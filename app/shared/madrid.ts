export const MADRID_TZ = "Europe/Madrid";

// Pure, so a bundle that only needs addDays drops it.
const wallClockFormat = /* @__PURE__ */ new Intl.DateTimeFormat("en-CA", {
  timeZone: MADRID_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Madrid wall clock of an instant: `date` is `YYYY-MM-DD`, `time` is `HH:MM`. */
export function madridWallClock(instant: Date): { date: string; time: string } {
  const parts = wallClockFormat.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

/**
 * The instant at a Madrid wall-clock `date` (`YYYY-MM-DD`) and `time` (`HH:MM`), as ISO-8601 with
 * Madrid's offset, e.g. `2026-11-23T21:00+01:00`. A time repeated when the clocks go back gets the
 * first (summer) offset; a time skipped when they go forward throws.
 */
export function madridIso(date: string, time: string): string {
  for (const offset of ["+02:00", "+01:00"]) {
    const iso = `${date}T${time}${offset}`;
    const instant = new Date(iso);
    if (Number.isNaN(instant.getTime())) break;
    const wall = madridWallClock(instant);
    if (wall.date === date && wall.time === time) return iso;
  }
  throw new RangeError(`${date} ${time} is not a Madrid wall-clock time`);
}

/** Whether `date` is a `YYYY-MM-DD` day the calendar has: 2026-02-30 is not. */
export function isCalendarDay(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(date);
}

/** `YYYY-MM-DD` plus `days` calendar days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The cinema day (YYYY-MM-DD) an instant belongs to. It ends at 06:00 Madrid, so a 00:30 showing
 * is the previous day's, and so is the site's "today" until 06:00.
 */
export function cinemaDay(instant: Date): string {
  const { date, time } = madridWallClock(instant);
  return time < "06:00" ? addDays(date, -1) : date;
}
