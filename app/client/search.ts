/**
 * Home's search: narrows the cards the filters show to those whose title, directors or cast
 * match, as you type. Nothing leaves the page and nothing joins the address.
 *
 * The pre-paint script (shared/seen.ts) sets each card's `hidden`, each section's and the lead
 * line on `pageshow` and on a `SEEN_KEY` event, which a toggle and a filter swap send. These
 * listeners are added after its own, so a search in progress is applied on top of it. Clearing
 * the search hands the page back to it with another `SEEN_KEY`.
 */
import { SEARCH_EVERY_FILM, matchLine, nothingMatches } from "../domain/home/copy.ts";
import { fold, matches } from "../shared/search.ts";
import { SEEN_KEY } from "../shared/seen.ts";

const FIELD = "input[data-search-field]";
const FORM = "form[data-filters]";
const STATUS = "[data-home-status]";
const RESULTS = "[data-home-results]";
const CARD = "[data-film-card]";
const CAST = "[data-card-cast]";
/** The status's own fixes, put aside while searching: they answer the filters, not the search. */
const OTHER_FIXES = ".home-fix:not([data-search-fix])";
/** The pickers that narrow which films there are, and their widest choice. */
const WIDEST = { lang: "all", date: "", genre: "" } as const;
type Narrowing = keyof typeof WIDEST;
const NARROWING: readonly Narrowing[] = ["lang", "date", "genre"];

export function setUpSearch(root: Document): void {
  const field = root.querySelector<HTMLInputElement>(FIELD);
  const view = root.defaultView;
  if (!field || !view) return;
  let active = false;

  const apply = () => {
    const query = fold(field.value);
    if (query !== "") {
      active = true;
      narrow(root, query, field.value.trim());
    } else if (active) {
      active = false;
      restore(root);
      view.dispatchEvent(new Event(SEEN_KEY));
    }
  };

  field.addEventListener("input", apply);
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || field.value === "") return;
    field.value = "";
    apply();
  });
  view.addEventListener("pageshow", apply);
  view.addEventListener(SEEN_KEY, apply);
  root.querySelector(STATUS)?.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || !event.target.closest("[data-search-fix] a")) return;
    event.preventDefault();
    widen(root);
    field.focus();
  });
  apply();
}

/** Whether a card is hidden as seen, as the pre-paint script decides it. */
const hiddenAsSeen = (card: HTMLElement) =>
  card.hasAttribute("data-seen") && card.closest("[data-hide-seen]") !== null;

function narrow(root: Document, query: string, typed: string): void {
  const results = root.querySelector(RESULTS);
  if (!results) return;
  let count = 0;
  for (const card of results.querySelectorAll<HTMLElement>(CARD)) {
    const own = card.dataset["search"] ?? "";
    const found = matches(`${own} ${card.dataset["searchCast"] ?? ""}`, query);
    card.hidden = !found || hiddenAsSeen(card);
    const cast = card.querySelector<HTMLElement>(CAST);
    // A film found by its cast alone says who: its card doesn't otherwise name the cast.
    if (cast) cast.hidden = !found || matches(own, query);
    if (!card.hidden) count++;
  }
  hideEmptySections(results);

  const status = root.querySelector(STATUS);
  const lead = status?.querySelector<HTMLElement>("h1");
  if (!status || !lead) return;
  lead.dataset["searchWas"] ??= lead.textContent;
  lead.textContent = count > 0 ? matchLine(count, typed) : nothingMatches(typed);
  for (const fix of status.querySelectorAll<HTMLElement>(OTHER_FIXES)) {
    if (fix.hidden) continue;
    fix.hidden = true;
    fix.dataset["searchHid"] = "";
  }
  const offer = count === 0 && isNarrowed(root);
  const fix = status.querySelector("[data-search-fix]");
  if (offer && !fix) status.append(everyFilmFix(root));
  else if (!offer) fix?.remove();
}

/** Undoes `narrow`, for the pre-paint script to take back. */
function restore(root: Document): void {
  const results = root.querySelector(RESULTS);
  if (results) {
    for (const card of results.querySelectorAll<HTMLElement>(CARD)) {
      card.hidden = hiddenAsSeen(card);
      const cast = card.querySelector<HTMLElement>(CAST);
      if (cast) cast.hidden = true;
    }
    hideEmptySections(results);
  }
  const status = root.querySelector(STATUS);
  if (!status) return;
  const lead = status.querySelector<HTMLElement>("h1");
  if (lead?.dataset["searchWas"] !== undefined) {
    lead.textContent = lead.dataset["searchWas"];
    delete lead.dataset["searchWas"];
  }
  for (const fix of status.querySelectorAll<HTMLElement>("[data-search-hid]")) {
    fix.hidden = false;
    delete fix.dataset["searchHid"];
  }
  status.querySelector("[data-search-fix]")?.remove();
}

function hideEmptySections(results: Element): void {
  for (const section of results.querySelectorAll<HTMLElement>("[data-films]")) {
    section.hidden = section.querySelector(`${CARD}:not([hidden])`) === null;
  }
}

function picker(root: Document, name: Narrowing): HTMLSelectElement | null {
  return root.querySelector<HTMLSelectElement>(`${FORM} select[name="${name}"]`);
}

function isNarrowed(root: Document): boolean {
  return NARROWING.some((name) => {
    const select = picker(root, name);
    return select !== null && select.value !== WIDEST[name];
  });
}

/** "Search every film?": a real address, which the click handler turns into a filter swap. */
function everyFilmFix(root: Document): HTMLElement {
  const params = new URLSearchParams(root.location.search);
  for (const name of NARROWING) params.delete(name);
  const rest = params.toString();
  const link = root.createElement("a");
  link.href = `/?lang=${WIDEST.lang}${rest === "" ? "" : `&${rest}`}`;
  link.textContent = SEARCH_EVERY_FILM;
  const fix = root.createElement("p");
  fix.className = "home-fix";
  fix.dataset["searchFix"] = "";
  fix.append(link);
  return fix;
}

/** Sets the narrowing pickers to their widest; the filter form's change swaps the films in. */
function widen(root: Document): void {
  for (const name of NARROWING) {
    const select = picker(root, name);
    if (select) select.value = WIDEST[name];
  }
  root.querySelector(FORM)?.dispatchEvent(new Event("change", { bubbles: true }));
}
