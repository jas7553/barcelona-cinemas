/** Events (opera, ballet, concerts) are left out: the site lists films only. */

/** What a source says about one listed item. */
interface ListedItem {
  title: string;
  /**
   * The source's own labels for what kind of item it is: Mooby's keywords ("Eventos", "Opera y
   * Ballet"), SensaCine's movie type ("FEATURE_FILM"). Empty when it gives none.
   */
  kinds: readonly string[];
}

/** Whether `item` is an event rather than a film; an item its source doesn't flag never is. */
export function isEvent(item: ListedItem): boolean {
  throw new Error("not implemented", { cause: item });
}
