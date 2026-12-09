/**
 * Films marked seen: a JSON list of film ids in `localStorage`, under the old site's key so its
 * entries carry over. A film counts as seen under its current id or any of its `previous_ids`.
 */
export const SEEN_KEY = "btw-seen";

/** The seen toggle's tooltip, off and on: it's an icon alone, so hovering it says what it does. */
export const SEEN_TIPS = { off: "Mark as seen", on: "Seen · click to undo" } as const;

/**
 * The pre-paint script of Home and the film page, inlined in the head and allowed by its hash in
 * the CSP. It applies the films marked seen to whatever of the page is parsed, as the parser adds
 * it, then again on `pageshow` (a page back from the bfcache) and on a `SEEN_KEY` event on
 * `window`, which the client sends after a toggle or a filter swap.
 *
 * Showing, fading and hiding come from a constructed stylesheet (the CSP allows no inline
 * `<style>`), partly keyed on the seen ids, so an element is styled as soon as it's parsed. The
 * rest waits for a MutationObserver, which WebKit can deliver after a paint, so until then the
 * sheet keeps a lead line whose count may change invisible.
 *
 * What the renderer marks, and what the script does with it:
 * - `[data-scripted]`, a block that needs JavaScript: shown (it's hidden without it), so it
 *   arrives with the page rather than moving what's below it later.
 * - `[data-film-card]` with `data-ids="<id>,<previous id>…"`: faded and `data-seen` when seen,
 *   hidden when seen under a `[data-hide-seen]` (`!important`, to beat the layouts' `display` on
 *   cards); its toggle button is shown (it's hidden without JavaScript), pressed when seen, and
 *   titled with the matching `SEEN_TIPS`.
 * - `[data-films]`, a section: its films' `data-ids` values, space-separated; hidden when every
 *   one is hidden.
 * - The same on the lead line, plus `data-one`, `data-many` and `data-none`: its text for one film
 *   left, for several (the number is replaced), and for none, then `data-counted`;
 *   `[data-show-seen]` is shown when none is left.
 */
export const SEEN_SCRIPT = `(()=>{let rules="";const d=document,k=${JSON.stringify(SEEN_KEY)},tips=${JSON.stringify(SEEN_TIPS)},css=d.adoptedStyleSheets&&new CSSStyleSheet,run=()=>{let s=[];try{const v=JSON.parse(localStorage.getItem(k));if(Array.isArray(v))s=v.filter(i=>typeof i=="string")}catch{}if(css){const m=s.map(i=>(i=CSS.escape(i),'[data-ids="'+i+'"],[data-ids^="'+i+',"],[data-ids$=",'+i+'"],[data-ids*=",'+i+',"]')).join();const r='[data-scripted]{display:block}'+(m&&':is('+m+') :is(.poster img,.poster-none){opacity:var(--seen-opacity)}[data-hide-seen] :is('+m+'){display:none!important}[data-hide-seen][data-films]:not([data-counted]){visibility:hidden}');if(r!==rules)css.replaceSync(rules=r)}const seen=t=>t.split(",").some(i=>s.includes(i));for(const e of d.querySelectorAll("[data-scripted]"))e.hidden=false;for(const c of d.querySelectorAll("[data-film-card]")){const on=seen(c.dataset.ids),b=c.querySelector("button");c.toggleAttribute("data-seen",on);c.hidden=on&&!!c.closest("[data-hide-seen]");if(b){b.hidden=false;b.setAttribute("aria-pressed",on);b.title=on?tips.on:tips.off}}for(const e of d.querySelectorAll("[data-films]")){const x=e.dataset,hide=!!e.closest("[data-hide-seen]"),n=x.films.split(" ").filter(t=>!(hide&&seen(t))).length;if(x.many===undefined){e.hidden=!n;continue}const t=n>1?x.many.replace(/\\d+/,n):n?x.one:x.none;if(e.textContent!==t)e.textContent=t;e.toggleAttribute("data-counted",true);d.querySelector("[data-show-seen]")?.toggleAttribute("hidden",n>0)}},o=new MutationObserver(run);if(css)d.adoptedStyleSheets=[...d.adoptedStyleSheets,css];run();o.observe(d.documentElement,{childList:true,subtree:true});d.addEventListener("DOMContentLoaded",()=>o.disconnect());addEventListener("pageshow",run);addEventListener(k,run)})()`;
