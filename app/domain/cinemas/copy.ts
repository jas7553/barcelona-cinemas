/** Every word the Cinemas page says, in one place. */
import type { Lang } from "../home/query.ts";

/** On an `english_only` cinema's entry, under `?lang=all`. */
export const ENGLISH_ONLY = "English showings only";

/** The lead line: how many cinemas are showing films in `lang`. */
export const leadLine: (count: number, lang: Lang) => string = () => {
  throw new Error("not implemented");
};
