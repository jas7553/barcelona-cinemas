/** Privacy's forget button: clears the films marked seen and says so in its status line. */
import { SEEN_KEY } from "../shared/seen.ts";

const NOTHING = "Nothing is marked seen.";
const DONE = "Done. Nothing is marked seen now.";

/**
 * `storage` is a getter because reading `localStorage` throws where storage is blocked; then, as
 * when it fails, there is nothing to forget.
 */
export function setUpForget(root: Document, storage: () => Storage): void {
  const button = root.querySelector<HTMLButtonElement>("[data-forget-seen]");
  const status = root.querySelector("[data-forget-status]");
  if (!button || !status) return;

  /** Only a non-empty list counts: an empty or unreadable value marks nothing seen. */
  const kept = () => {
    try {
      const seen: unknown = JSON.parse(storage().getItem(SEEN_KEY) ?? "null");
      return Array.isArray(seen) && seen.length > 0;
    } catch {
      return false;
    }
  };
  const sync = () => {
    if (kept()) {
      button.disabled = false;
      button.removeAttribute("aria-disabled");
      status.textContent = "";
    } else if (button.getAttribute("aria-disabled") !== "true") {
      button.disabled = true;
      status.textContent = NOTHING;
    }
  };
  sync();
  // Also on Back to a page kept in the bfcache: another page may have marked a film since.
  root.defaultView?.addEventListener("pageshow", sync);

  button.addEventListener("click", () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    try {
      storage().removeItem(SEEN_KEY);
    } catch {
      return;
    }
    // aria-disabled, not disabled, so focus stays on the button.
    button.setAttribute("aria-disabled", "true");
    status.textContent = DONE;
  });
}
