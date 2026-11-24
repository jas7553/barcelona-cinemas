/** A film's id: its TMDb id when matched, else a slug of its title with at least one letter. */
export function filmId(film: { title: string; tmdb_id?: number }): string {
  throw new Error("not implemented", { cause: film });
}
