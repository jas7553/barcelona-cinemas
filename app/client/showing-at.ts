/**
 * The film page's Showing at filter. All cinemas start on; a tap while all are on leaves only that
 * one, later taps toggle one at a time, and turning the last off, or Show all, turns all back on.
 * Showings of cinemas that are off are hidden, and so is a day left with none.
 */
export function setUpShowingAt(root: Document): void {
  const group = root.querySelector("[data-showing-at]");
  if (!group) return;
  const toggles = [...group.querySelectorAll<HTMLButtonElement>("button[data-cinema]")];
  const on = (toggle: HTMLButtonElement) => toggle.getAttribute("aria-pressed") === "true";
  const press = (toggle: HTMLButtonElement, pressed: boolean) => {
    toggle.setAttribute("aria-pressed", String(pressed));
  };

  group.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!button) return;
    const tapped = toggles.find((t) => t === button);
    if (tapped && toggles.every(on)) {
      for (const t of toggles) press(t, t === tapped);
    } else if (tapped) {
      press(tapped, !on(tapped));
    }
    if (!tapped || !toggles.some(on)) {
      for (const t of toggles) press(t, true);
    }

    const shown = new Set(toggles.filter(on).map((t) => t.dataset["cinema"]));
    for (const showing of root.querySelectorAll<HTMLElement>("[data-showing]")) {
      showing.hidden = !shown.has(showing.dataset["cinema"]);
    }
    for (const day of root.querySelectorAll<HTMLElement>("[data-film-day]")) {
      day.hidden = day.querySelector("[data-showing]:not([hidden])") === null;
    }
  });
}
