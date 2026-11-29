/** The footer's "Updated …" line. */
import type { Cinema } from "../shared/listings.ts";
import { madridWallClock } from "../shared/madrid.ts";

/** The latest `checked_at` among the cinemas, or undefined when none has one. */
export function latestCheckedAt(
  cinemas: readonly Pick<Cinema, "checked_at">[],
): string | undefined {
  let latest: string | undefined;
  for (const { checked_at } of cinemas) {
    if (checked_at === undefined) continue;
    if (latest === undefined || Date.parse(checked_at) > Date.parse(latest)) latest = checked_at;
  }
  return latest;
}

export interface Updated {
  /** "today", "yesterday", "Wednesday 25" or "November 18". */
  day: string;
  /** Madrid's `HH:MM`. */
  time: string;
  /** Madrid's wall clock as `YYYY-MM-DDTHH:MM`, for a `<time datetime>`. */
  datetime: string;
}

const DAY_MS = 86_400_000;
/** Calendar dates are formatted at UTC midnight, so the host's zone can't move them. */
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

/**
 * When `latestCheckedAt` was, by the Madrid calendar day of `now` (not the 06:00 cinema day): a
 * weekday within the last six days, a month and day before that. Undefined when nothing has been
 * checked.
 */
export function describeUpdated(
  latestCheckedAt: string | undefined,
  now: Date,
): Updated | undefined {
  if (latestCheckedAt === undefined) return undefined;
  const checked = madridWallClock(new Date(latestCheckedAt));
  const date = new Date(`${checked.date}T00:00:00Z`);
  const daysAgo = Math.round(
    (Date.parse(`${madridWallClock(now).date}T00:00:00Z`) - date.getTime()) / DAY_MS,
  );
  const dayOfMonth = date.getUTCDate();
  const day =
    daysAgo <= 0
      ? "today"
      : daysAgo === 1
        ? "yesterday"
        : daysAgo < 7
          ? `${weekday.format(date)} ${dayOfMonth}`
          : `${month.format(date)} ${dayOfMonth}`;
  return { day, time: checked.time, datetime: `${checked.date}T${checked.time}` };
}

/** "Updated today, 05:00". */
export function formatUpdated(latestCheckedAt: string | undefined, now: Date): string | undefined {
  const updated = describeUpdated(latestCheckedAt, now);
  return updated && `Updated ${updated.day}, ${updated.time}`;
}
