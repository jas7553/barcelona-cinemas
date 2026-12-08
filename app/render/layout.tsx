/** The document every page shares: head, header, main and footer. */
import type { ComponentChildren } from "preact";
import { render } from "preact-render-to-string";
import type { Updated } from "../domain/updated.ts";
import { BlockLogo, withSprite } from "./icons.tsx";

const SITE_NAME = "Barcelona This Week";

/** The built assets' URLs. */
export interface Assets {
  script: string;
  stylesheet: string;
  /** The SVG favicon. */
  icon: string;
  touchIcon: string;
  /** `/favicon.ico`'s target. */
  favicon: string;
  tmdbLogo: string;
  /**
   * The stylesheet's web fonts, preloaded so they arrive before layout. All of them: a fallback
   * that wraps a line differently (an italic tagline, on Linux) moves a restored scroll position.
   */
  fonts: string[];
}

/** The header and footer links. */
type Section = "films" | "cinemas" | "about" | "privacy";

export interface PageShell {
  /** Before the site's name in `<title>`; the home page has none. */
  title?: string;
  /** Its link is marked `aria-current`: "page", or "true" when the page is only `within` it. */
  section?: Section;
  /** Under the section's page rather than it, as a film page is under Films. */
  within?: boolean;
  /** A static page, such as the error page, runs no script. */
  script?: boolean;
  /** Run as the head is parsed, before the stylesheet, so it never waits for it. */
  inlineScript?: string;
  /** When listings were last updated; no line when unknown. */
  updated?: Updated | undefined;
}

export function renderDocument(shell: PageShell, assets: Assets, main: ComponentChildren): string {
  const title = shell.title === undefined ? SITE_NAME : `${shell.title} | ${SITE_NAME}`;
  const current = (section: Section) =>
    shell.section !== section ? undefined : shell.within === true ? "true" : "page";
  const link = (section: Section, href: string, label: string) => (
    <a href={href} aria-current={current(section)}>
      {label}
    </a>
  );
  const { updated } = shell;
  const body = withSprite(() =>
    render(
      <>
        <header>
          <div class="bar">
            <a class="logo" href="/">
              <BlockLogo />
              {SITE_NAME}
            </a>
            <nav aria-label="Main">
              <ul class="links">
                <li>{link("films", "/", "Films")}</li>
                <li>{link("cinemas", "/cinemas/", "Cinemas")}</li>
              </ul>
            </nav>
          </div>
        </header>
        <main>{main}</main>
        <footer>
          <div class="bar">
            <ul class="links">
              <li>{link("about", "/about/", "About")}</li>
              <li>{link("privacy", "/privacy/", "Privacy")}</li>
            </ul>
            <div class="meta">
              {updated && (
                <p>
                  {updated.lead}
                  <time datetime={updated.datetime}>{updated.time}</time>
                </p>
              )}
              <p>Popcorn not included.</p>
            </div>
          </div>
        </footer>
      </>,
    ),
  );
  return `<!doctype html>${render(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <link rel="icon" href={assets.icon} type="image/svg+xml" />
        <link rel="apple-touch-icon" href={assets.touchIcon} />
        {/* Posters come from TMDb; without crossorigin, to match an <img>'s connection. */}
        <link rel="preconnect" href="https://image.tmdb.org" />
        {shell.inlineScript === undefined ? null : (
          <script dangerouslySetInnerHTML={{ __html: shell.inlineScript }} />
        )}
        {assets.fonts.map((font) => (
          <link rel="preload" href={font} as="font" type="font/woff2" crossorigin="anonymous" />
        ))}
        <link rel="stylesheet" href={assets.stylesheet} />
        {shell.script === false ? null : <script type="module" src={assets.script} />}
      </head>
      <body dangerouslySetInnerHTML={{ __html: body }} />
    </html>,
  )}`;
}
