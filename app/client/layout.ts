/** Home's layout toggle: it sets the layout on the page and keeps it on the device. */
import { LAYOUT_KEY, LAYOUTS, type Layout } from "../shared/layout.ts";

const isLayout = (value: string | undefined): value is Layout =>
  LAYOUTS.some((layout) => layout === value);

/**
 * Checks the radio of the layout the pre-paint script set, now and on `pageshow`; a change sets
 * it on the root and stores it. `storage` is a getter because reading `localStorage` throws where
 * storage is blocked; then the layout holds for this page only.
 */
export function setUpLayoutToggle(root: Document, storage: () => Storage): void {
  const radios = root.querySelectorAll<HTMLInputElement>("input[name=layout]");
  if (radios.length === 0) return;
  const sync = () => {
    const current = root.documentElement.dataset["layout"];
    for (const radio of radios) radio.checked = radio.value === current;
  };
  sync();
  root.defaultView?.addEventListener("pageshow", sync);

  root.addEventListener("change", (event) => {
    const radio = event.target;
    if (!(radio instanceof HTMLInputElement) || radio.name !== "layout") return;
    if (!isLayout(radio.value)) return;
    root.documentElement.dataset["layout"] = radio.value;
    try {
      storage().setItem(LAYOUT_KEY, radio.value);
    } catch {
      // Blocked storage: the layout still changes, for this page.
    }
  });
}
