import type { Showing } from "./listings.ts";

/** In English: the original version with English audio. Subtitled foreign films are not. */
export function isEnglish(showing: Pick<Showing, "version" | "audio">): boolean {
  return showing.version === "original" && showing.audio === "en";
}
