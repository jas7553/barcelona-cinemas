/**
 * A review sheet of every icon, octagon and button, drawn by the real components and stylesheet.
 * Only `npm run shots` renders it (shots.tool.ts); no route serves it.
 */
import { render } from "preact-render-to-string";
import type { Cinema } from "../shared/listings.ts";
import { CinemaIcon, LINE_ICON_NAMES, LineIcon, Octagon } from "./icons.tsx";
import type { Assets } from "./layout.tsx";

type SheetCinema = Pick<Cinema, "chain" | "code" | "name">;

/** In the brief's order. */
export const CHAINS: readonly Cinema["chain"][] = [
  "Mooby",
  "Cinesa",
  "Yelmo",
  "Verdi",
  "Renoir",
  "Independent",
];
const OCTAGON_SIZES = [16, 24, 28, 44, 64];
/** A cinema icon beside a showtime. */
const SHOWTIME_ICON = 20;

/** The sheet's own layout; it never reaches the site's stylesheet. */
const SHEET_CSS = `
  body { display: block; padding: var(--space-6); }
  section { margin-block-end: var(--space-6); }
  .row { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-5); margin-block-start: var(--space-3); }
  figure { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); margin: 0; }
  figcaption { color: var(--muted); font-size: var(--step--1); }
  .words { display: flex; flex-wrap: wrap; gap: var(--space-5); font-size: var(--step-1); }
  .words span { display: inline-flex; align-items: center; gap: var(--space-2); }
  .surface { padding: var(--space-4); background: var(--surface); }
`;

/**
 * Machado, Oliveira and Fernandes (2009) at full severity. They apply to linear RGB, which is an
 * SVG filter's default color space.
 */
const VISION = {
  deuteranopia: "0.367 0.861 -0.228 0 0 0.280 0.673 0.047 0 0 -0.012 0.043 0.969 0 0 0 0 0 1 0",
  protanopia: "0.152 1.053 -0.205 0 0 0.115 0.786 0.099 0 0 -0.004 -0.048 1.052 0 0 0 0 0 1 0",
} as const;

export type Vision = keyof typeof VISION;

/** One sheet, under normal vision or simulated color blindness. */
export function iconSheet(
  assets: Assets,
  cinemas: readonly SheetCinema[],
  vision?: Vision,
): string {
  const firstOf = (chain: Cinema["chain"]) => cinemas.find((c) => c.chain === chain);
  return `<!doctype html>${render(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Icon sheet</title>
        <link rel="stylesheet" href={assets.stylesheet} />
        <style>{vision ? `${SHEET_CSS} html { filter: url(#${vision}); }` : SHEET_CSS}</style>
      </head>
      <body>
        {vision ? (
          <svg width="0" height="0" aria-hidden="true">
            <filter id={vision}>
              <feColorMatrix type="matrix" values={VISION[vision]} />
            </filter>
          </svg>
        ) : null}
        <h1 class="label">Cinema icons by chain{vision ? `, ${vision}` : ""}</h1>
        <section class="row">
          {CHAINS.map((chain) => (
            <figure key={chain}>
              <CinemaIcon chain={chain} code={firstOf(chain)?.code ?? "Xx"} />
              <figcaption>{chain}</figcaption>
            </figure>
          ))}
          <figure>
            <a href="/">Link</a>
            <figcaption>Accent</figcaption>
          </figure>
        </section>
        <h2 class="label">At showtime size, {SHOWTIME_ICON}px</h2>
        <section class="row">
          {CHAINS.map((chain) => (
            <figure key={chain}>
              <CinemaIcon chain={chain} code={firstOf(chain)?.code ?? "Xx"} size={SHOWTIME_ICON} />
              <figcaption>{chain}</figcaption>
            </figure>
          ))}
        </section>
        <h2 class="label">Every registry cinema</h2>
        <section class="row">
          {cinemas.map((cinema) => (
            <figure key={cinema.code}>
              <CinemaIcon chain={cinema.chain} code={cinema.code} name={cinema.name} />
              <figcaption>{cinema.name}</figcaption>
            </figure>
          ))}
        </section>
        <h2 class="label">Line icons</h2>
        <section class="words">
          {LINE_ICON_NAMES.map((name) => (
            <span key={name}>
              <LineIcon name={name} />
              {name}
            </span>
          ))}
        </section>
        <h2 class="label">Octagons</h2>
        {(["filled", "outlined"] as const).map((variant) => (
          <section class="row" key={variant}>
            {OCTAGON_SIZES.map((size) => (
              <figure key={size}>
                <Octagon size={size} variant={variant} glyph={size === 28 ? "play" : "tick"} />
                <figcaption>
                  {variant} {size}
                </figcaption>
              </figure>
            ))}
          </section>
        ))}
        <h2 class="label">Buttons</h2>
        <section class="row surface">
          <button type="button" class="button">
            Forget films I’ve seen
          </button>
          <button type="button" class="button" aria-pressed="true">
            On
          </button>
          <button type="button" class="button" aria-pressed="false">
            Off
          </button>
          <button type="button" class="button" disabled>
            Disabled
          </button>
        </section>
        <section class="row">
          <button type="button" class="button">
            On Page
          </button>
        </section>
      </body>
    </html>,
  )}`;
}
