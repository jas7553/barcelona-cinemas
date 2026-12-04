/** Every word the Cinemas page says, in one place. */
import { LANG_LABELS } from "../home/copy.ts";
import type { Lang } from "../home/query.ts";

/** On an `english_only` cinema's entry, under `?lang=all`. */
export const ENGLISH_ONLY = "English showings only";

/** The lead line: how many cinemas are showing films in `lang`. */
export function leadLine(count: number, lang: Lang): string {
  const cinemas = `${count} ${count === 1 ? "cinema" : "cinemas"} showing films`;
  return lang === "en" ? `${cinemas} ${LANG_LABELS.en}` : cinemas;
}
