/** Home's seen toggles: they write the films marked seen, and the pre-paint script redraws them. */
import { SEEN_KEY } from "../shared/seen.ts";

export { SEEN_KEY };

/** The stored ids; nothing when what's stored isn't a list or can't be read. */
function readSeen(storage: Storage): string[] {
  try {
    const seen: unknown = JSON.parse(storage.getItem(SEEN_KEY) ?? "null");
    return Array.isArray(seen) ? seen.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * A toggle marks its card's film seen under its current id, or unmarks it under every id it has
 * had. Ids of films not on the page are kept. `storage` is a getter because reading `localStorage`
 * throws where storage is blocked; then the toggle does nothing.
 */
export function setUpSeenToggles(root: Document, storage: () => Storage): void {
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("[data-film-card] button[aria-pressed]");
    const card = button?.closest<HTMLElement>("[data-film-card]");
    if (!button || !card) return;
    const ids = (card.dataset["ids"] ?? "").split(",");
    const [current] = ids;
    if (current === undefined || current === "") return;
    try {
      const store = storage();
      const seen = readSeen(store);
      const on = seen.some((id) => ids.includes(id));
      const next = on ? seen.filter((id) => !ids.includes(id)) : [...seen, current];
      store.setItem(SEEN_KEY, JSON.stringify(next));
    } catch {
      return;
    }
    // The pop plays on every press: taking the attribute off and on, with a layout between,
    // restarts it.
    button.removeAttribute("data-pop");
    void button.getBoundingClientRect();
    button.setAttribute("data-pop", "");
    root.defaultView?.dispatchEvent(new Event(SEEN_KEY));
  });
}
