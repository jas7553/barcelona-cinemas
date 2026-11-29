import { MADRID_TZ } from "../shared/madrid.ts";
import { setUpForget } from "./forget.ts";

document.documentElement.dataset["tz"] = MADRID_TZ;
setUpForget(document, () => localStorage);
