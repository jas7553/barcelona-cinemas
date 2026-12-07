/**
 * Home's layout, Posters (`grid`) or List (`list`): a choice kept on the device in `localStorage`,
 * as the films marked seen are, so the address stays the filters' alone.
 */
export const LAYOUT_KEY = "btw-layout";

export const LAYOUTS = ["grid", "list"] as const;
export type Layout = (typeof LAYOUTS)[number];

/**
 * The pre-paint script's layout part: `data-layout` on the root, `list` when that's stored and
 * `grid` otherwise, set before anything paints and again on `pageshow`. The stylesheet draws the
 * cards and the toggle from it, and shows the toggle only when it's there, as that needs
 * JavaScript.
 */
export const LAYOUT_SCRIPT = `(()=>{const k=${JSON.stringify(LAYOUT_KEY)},run=()=>{let v="grid";try{if(localStorage.getItem(k)==="list")v="list"}catch{}document.documentElement.dataset.layout=v};run();addEventListener("pageshow",run)})()`;
