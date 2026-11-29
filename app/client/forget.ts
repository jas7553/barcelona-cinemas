/** Privacy's forget button: clears the films marked seen and says so in its status line. */
import { SEEN_KEY } from "./seen.ts";

const DONE = "Done. Nothing is marked seen now.";

/**
 * `storage` is a getter because reading `localStorage` throws where storage is blocked; then, as
 * when it fails, there is nothing to forget.
 */
export function setUpForget(root: Document, storage: () => Storage): void {
  const button = root.querySelector<HTMLButtonElement>("[data-forget-seen]");
  const status = root.querySelector("[data-forget-status]");
  if (!button || !status) return;

  const stored = () => {
    try {
      return storage().getItem(SEEN_KEY) !== null;
    } catch {
      return false;
    }
  };
  const sync = () => {
    const kept = stored();
    button.disabled = !kept;
    if (kept) {
      button.removeAttribute("aria-disabled");
      status.textContent = "";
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
