/** Events (opera, ballet, concerts) are left out: the site lists films only. */

/** What a source says about one listed item. */
interface ListedItem {
  title: string;
  /**
   * The source's own labels for what kind of item it is: Mooby's keywords ("Eventos", "Opera y
   * Ballet"), SensaCine's movie type ("FEATURE_FILM", "SPECIAL_EVENT"). Empty when it gives none.
   */
  kinds: readonly string[];
}

/** Labels only events carry. */
const EVENT_KINDS: ReadonlySet<string> = new Set(["opera y ballet", "opera", "special_event"]);

/** Labels events share with repertory screenings and premieres: the title decides. */
const MIXED_KINDS: ReadonlySet<string> = new Set(["eventos"]);

/** In a mixed category, the titles that are an event's: concerts and live relays. */
const EVENT_TITLE = /\b(?:concerts?|conciertos?|live viewing)\b/i;

/** Whether `item` is an event rather than a film; an item its source doesn't flag never is. */
export function isEvent({ title, kinds }: ListedItem): boolean {
  const labels = kinds.map((kind) => kind.trim().toLowerCase());
  if (labels.some((label) => EVENT_KINDS.has(label))) return true;
  return labels.some((label) => MIXED_KINDS.has(label)) && EVENT_TITLE.test(title);
}
