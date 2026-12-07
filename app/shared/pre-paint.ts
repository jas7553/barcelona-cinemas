import { LAYOUT_SCRIPT } from "./layout.ts";
import { SEEN_SCRIPT } from "./seen.ts";

/**
 * The one inline script Home and the film page run as the head is parsed, allowed by its hash in
 * the CSP: the films marked seen, then the layout.
 */
export const PRE_PAINT_SCRIPT = `${SEEN_SCRIPT};${LAYOUT_SCRIPT}`;
