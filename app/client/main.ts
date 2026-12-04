import { MADRID_TZ } from "../shared/madrid.ts";
import { setUpFilters } from "./filters.ts";
import { setUpForget } from "./forget.ts";
import { setUpSeenToggles } from "./seen.ts";
import { setUpShowingAt } from "./showing-at.ts";

document.documentElement.dataset["tz"] = MADRID_TZ;
setUpForget(document, () => localStorage);
setUpSeenToggles(document, () => localStorage);
setUpFilters(document);
setUpShowingAt(document);
