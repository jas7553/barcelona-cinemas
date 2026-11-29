/** The footer's "Updated …" line. */
import type { Cinema } from "../shared/listings.ts";

/** The latest `checked_at` among the cinemas, or undefined when none has one. */
export function latestCheckedAt(
  cinemas: readonly Pick<Cinema, "checked_at">[],
): string | undefined {
  throw new Error("not implemented", { cause: cinemas });
}

/**
 * "Updated today, 05:00", by the Madrid calendar day of `now`; undefined when nothing has been
 * checked.
 */
export function formatUpdated(latestCheckedAt: string | undefined, now: Date): string | undefined {
  throw new Error("not implemented", { cause: [latestCheckedAt, now] });
}
