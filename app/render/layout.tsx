/** The document every page shares: head, header, main and footer. */
import type { ComponentChildren } from "preact";
import { render } from "preact-render-to-string";

const SITE_NAME = "Barcelona This Week";

/** The built stylesheet's and client script's URLs. */
export interface Assets {
  script: string;
  stylesheet: string;
}

/** The header or footer link a page is, marked `aria-current="page"`. */
type Section = "films" | "cinemas" | "about" | "privacy";

export interface PageShell {
  /** Before the site's name in `<title>`; the home page has none. */
  title?: string;
  section?: Section;
  /** A static page, such as the error page, runs no script. */
  script?: boolean;
}

export function renderDocument(shell: PageShell, assets: Assets, main: ComponentChildren): string {
  const title = shell.title === undefined ? SITE_NAME : `${shell.title} | ${SITE_NAME}`;
  const link = (section: Section, href: string, label: string) => (
    <a href={href} aria-current={shell.section === section ? "page" : undefined}>
      {label}
    </a>
  );
  return `<!doctype html>${render(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href={assets.stylesheet} />
        {shell.script === false ? null : <script type="module" src={assets.script} />}
      </head>
      <body>
        <header>
          <a href="/">{SITE_NAME}</a>
          <nav aria-label="Main">
            <ul>
              <li>{link("films", "/", "Films")}</li>
              <li>{link("cinemas", "/cinemas/", "Cinemas")}</li>
            </ul>
          </nav>
        </header>
        <main>{main}</main>
        <footer>
          <ul>
            <li>{link("about", "/about/", "About")}</li>
            <li>{link("privacy", "/privacy/", "Privacy")}</li>
          </ul>
        </footer>
      </body>
    </html>,
  )}`;
}
