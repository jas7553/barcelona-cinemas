import { MADRID_TZ } from "../shared/madrid.ts";
import { setUpFilters } from "./filters.ts";
import { setUpForget } from "./forget.ts";
import { setUpLayoutToggle } from "./layout.ts";
import { setUpSearch } from "./search.ts";
import { setUpSeenToggles } from "./seen.ts";
import { setUpShowingAt } from "./showing-at.ts";

document.documentElement.dataset["tz"] = MADRID_TZ;
setUpForget(document, () => localStorage);
setUpSeenToggles(document, () => localStorage);
setUpLayoutToggle(document, () => localStorage);
setUpFilters(document);
// After the pre-paint script's listeners, so a search is applied on top of what it shows.
setUpSearch(document);
setUpShowingAt(document);
