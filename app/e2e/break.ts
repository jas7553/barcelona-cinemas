// Breaks a real page for the meta tests, which prove each check fails on a page that breaks its
// rule: the page keeps its own headers (the CSP among them), with its HTML edited.
import type { Page } from "@playwright/test";

/** Each rule breaks one check, on the broken page that uses it. */
const BAD_CSS = `
.too-wide { inline-size: 40rem; }
.scroller, .small-scroller { overflow-x: auto; }
.small-scroller { inline-size: 10rem; }
.wider { inline-size: 15rem; }
.no-ring:focus-visible { outline: none !important; }
.tiny { font-size: 0.75rem !important; padding: 0 !important; min-block-size: 0 !important; }
.faint { color: #ccc !important; }

/* Hides the overflow instead of fixing it; the overflow check still sees it. */
.clip-root, .clip-root body { overflow-x: hidden; }

/* A white page, a grey header, an Accent focus ring, Georgia. */
.off-token, .off-token * { font-family: Georgia, serif !important; }
.off-token body { background: #fff !important; }
.off-token header { background: #eee !important; }
.off-token a:focus-visible { outline: 3px solid #b03c27 !important; }

/* Links at the page's top-left corner, touching each other. */
.flush { display: flex; margin: 0; }
`;

export interface Breakage {
  /** Markup put first in the page: in <main>, or in <body> with `top`. */
  html?: string;
  top?: boolean;
  /** A class on <html>, for the rules above that cover the whole page. */
  rootClass?: string;
}

/** Serves `path` with `edit` applied to its HTML. */
export async function editPage(
  page: Page,
  path: string,
  edit: (html: string) => string,
): Promise<void> {
  await page.route(
    (url) => url.pathname + url.search === path,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: edit(await response.text()) });
    },
  );
}

/** The home page, broken by `breakage`, with BAD_CSS. */
export async function breakHome(page: Page, breakage: Breakage): Promise<void> {
  await page.route("**/bad.css", (route) =>
    route.fulfill({ contentType: "text/css; charset=utf-8", body: BAD_CSS }),
  );
  await editPage(page, "/", (html) => broken(html, breakage));
}

export function broken(html: string, { html: markup = "", top, rootClass }: Breakage): string {
  const edited = html
    .replace("</head>", '<link rel="stylesheet" href="/bad.css"></head>')
    .replace(top === true ? /<body[^>]*>/ : /<main[^>]*>/, (tag) => tag + markup);
  return rootClass === undefined ? edited : edited.replace("<html ", `<html class="${rootClass}" `);
}

/** On `path`, late content pushed in above everything, as a late banner or a regrouped list would. */
export async function shiftAfterLoad(page: Page, path: string): Promise<void> {
  await page.addInitScript((at) => {
    if (location.pathname + location.search !== at) return;
    addEventListener("load", () => {
      setTimeout(() => {
        const banner = document.createElement("p");
        banner.textContent = "A banner that arrived late.";
        document.body.prepend(banner);
      }, 300);
    });
  }, path);
}
