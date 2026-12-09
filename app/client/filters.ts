/**
 * Home's filter sentence: a picker change fetches the page for the new choices and swaps its
 * results in, replacing the address, so focus stays on the picker and Back leaves the page.
 */
import { SEEN_KEY } from "../shared/seen.ts";

const FORM = "form[data-filters]";
/** The lead line and the change that fixes an empty result: a live region, kept in place. */
const STATUS = "[data-home-status]";
/** The sections, carrying the canonical address of what they show in `data-href`. */
const RESULTS = "[data-home-results]";
/** The hidden `<symbol>`s a page's icons `<use>`: only those its own render drew (render/icons.tsx). */
const SPRITE = ".icon-sprite";

/** The address the form submits to, without the choices left at their defaults (""). */
function addressOf(form: HTMLFormElement): string {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string" && value !== "") params.append(name, value);
  }
  return params.size === 0 ? "/" : `/?${params.toString()}`;
}

export function setUpFilters(root: Document, load: typeof fetch = fetch): void {
  const form = root.querySelector<HTMLFormElement>(FORM);
  if (!form) return;
  let pending: AbortController | undefined;

  form.addEventListener("change", () => {
    const address = addressOf(form);
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    void swapTo(root, address, load, controller.signal).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn("filter swap failed; loading the page instead", error);
      root.location.replace(address);
    });
  });
}

async function swapTo(
  root: Document,
  address: string,
  load: typeof fetch,
  signal: AbortSignal,
): Promise<void> {
  const response = await load(address, { signal, headers: { accept: "text/html" } });
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  const next = new DOMParser().parseFromString(await response.text(), "text/html");
  if (signal.aborted) return;

  const status = root.querySelector(STATUS);
  const results = root.querySelector(RESULTS);
  const nextStatus = next.querySelector(STATUS);
  const nextResults = next.querySelector<HTMLElement>(RESULTS);
  if (!status || !results || !nextStatus || !nextResults) {
    throw new Error(`${address} has no results to swap in`);
  }
  const sprite = root.querySelector(SPRITE);
  for (const symbol of next.querySelectorAll(`${SPRITE} symbol`)) {
    if (!root.getElementById(symbol.id)) sprite?.append(symbol);
  }
  // Children only, so the live region stays and announces the new lead line.
  status.replaceChildren(...nextStatus.childNodes);
  results.replaceWith(nextResults);
  root.defaultView?.history.replaceState(
    root.defaultView.history.state,
    "",
    nextResults.dataset["href"] ?? address,
  );
  root.defaultView?.dispatchEvent(new Event(SEEN_KEY));
}
