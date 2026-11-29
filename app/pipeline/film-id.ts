/** Letters NFKD leaves whole, spelled the way a reader would type them. */
const SPELLED: Readonly<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  "·": "",
};

/** The title in lowercase ASCII letters and digits, words joined by hyphens; may be empty. */
function titleSlug(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[ßæœøłđðþı·]/g, (c) => SPELLED[c] ?? c)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A short, stable base-36 hash of `text` (32-bit FNV-1a). */
export function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** A film's id: its TMDb id when matched, else a slug of its title with at least one letter. */
export function filmId(film: { title: string; tmdb_id?: number }): string {
  if (film.tmdb_id !== undefined) return String(film.tmdb_id);
  const slug = titleSlug(film.title);
  if (/[a-z]/.test(slug)) return slug;
  // An all-digit slug would read as a TMDb id; a title with no Latin letters has no slug at all.
  return slug === "" ? `film-${shortHash(film.title)}` : `film-${slug}`;
}
