/**
 * The site's shapes as SVG in the page: the octagon, the cinema icons and the line icons. Colors come
 * from classes in site.css, so the tokens stay the only raw values.
 */
import type { JSX } from "preact";
import { render } from "preact-render-to-string";
import type { Cinema } from "../shared/listings.ts";

/** The symbols drawn so far in `withSprite`'s render, by id. */
let symbols: Map<string, { viewBox: string; shape: JSX.Element }> | undefined;

/**
 * Runs a render in which repeated icons draw once, as `<symbol>`s in a hidden sprite before the
 * output, and each icon is a `<use>` of one. Outside it they draw inline.
 */
export function withSprite(renderBody: () => string): string {
  const outer = symbols;
  symbols = new Map();
  try {
    const body = renderBody();
    if (symbols.size === 0) return body;
    const sprite = render(
      <svg class="icon-sprite" aria-hidden="true">
        {[...symbols].map(([id, { viewBox, shape }]) => (
          <symbol id={id} viewBox={viewBox}>
            {shape}
          </symbol>
        ))}
      </svg>,
    );
    return sprite + body;
  } finally {
    symbols = outer;
  }
}

/** A `<use>` of the icon's symbol inside `withSprite`, else the shape itself. */
function drawing(id: string, viewBox: string, shape: () => JSX.Element): JSX.Element {
  if (symbols === undefined) return shape();
  if (!symbols.has(id)) symbols.set(id, { viewBox, shape: shape() });
  return <use href={`#${id}`} />;
}

/**
 * How far an octagon's corners are cut back, as a fraction of its side: about 1/8, and deeper at
 * small sizes so the corners still read.
 */
export function chamferFor(size: number): number {
  if (size <= 20) return 0.25;
  // The logo's sizes.
  if (size <= 28) return 0.22;
  if (size <= 36) return 0.17;
  return 0.125;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** An octagon's corners in a `size`-square box, `inset` in from its edges. */
export function octagonPoints(size: number, inset = 0): string {
  const cut = size * chamferFor(size);
  // Insetting the 45° edges by `inset` moves their ends along each side by inset × (√2 − 1).
  const c = cut + inset * (Math.SQRT2 - 1);
  const lo = inset;
  const hi = size - inset;
  return [
    [c, lo],
    [size - c, lo],
    [hi, c],
    [hi, size - c],
    [size - c, hi],
    [c, hi],
    [lo, size - c],
    [lo, c],
  ]
    .map(([x = 0, y = 0]) => `${round(x)},${round(y)}`)
    .join(" ");
}

/** The play triangle inside the logo's octagon, nudged right of center so it looks centered. */
function playPoints(size: number): string {
  return [
    [0.4, 0.3],
    [0.73, 0.5],
    [0.4, 0.7],
  ]
    .map(([x = 0, y = 0]) => `${round(x * size)},${round(y * size)}`)
    .join(" ");
}

function tickPath(size: number): string {
  const p = (x: number, y: number) => `${round(x * size)} ${round(y * size)}`;
  return `M${p(0.28, 0.52)}L${p(0.44, 0.67)}L${p(0.73, 0.36)}`;
}

interface OctagonProps {
  /** Its side in CSS px. */
  size: number;
  /** Filled means on; outlined means off. */
  variant?: "filled" | "outlined";
  /** A white glyph inside. */
  glyph?: "play" | "tick";
  class?: string;
}

/** Decorative: whatever it marks is named by the word beside it. */
export function Octagon({ size, variant = "filled", glyph, class: extra }: OctagonProps) {
  const stroke = 1.5;
  const viewBox = `0 0 ${size} ${size}`;
  return (
    <svg
      class={["octagon", `octagon-${variant}`, extra].filter(Boolean).join(" ")}
      width={size}
      height={size}
      viewBox={viewBox}
      aria-hidden="true"
    >
      {drawing(`octagon-${size}-${variant}-${glyph ?? "plain"}`, viewBox, () => (
        <>
          <polygon
            class="octagon-shape"
            points={octagonPoints(size, variant === "outlined" ? stroke / 2 : 0)}
            stroke-width={variant === "outlined" ? stroke : undefined}
          />
          {glyph === "play" ? <polygon class="octagon-glyph" points={playPoints(size)} /> : null}
          {glyph === "tick" ? (
            <path
              class="octagon-tick"
              d={tickPath(size)}
              stroke-width={Math.max(1.5, size / 12)}
              fill="none"
            />
          ) : null}
        </>
      ))}
    </svg>
  );
}

type Chain = Cinema["chain"];

/** Each chain's silhouette in a 32-unit box: shape and letters carry identity, not color alone. */
const CHAIN_SHAPES: Readonly<Record<Chain, { shape: JSX.Element; textY: number }>> = {
  Mooby: { shape: <rect x="2" y="2" width="28" height="28" rx="3" />, textY: 16 },
  Cinesa: { shape: <circle cx="16" cy="16" r="15" />, textY: 16 },
  Yelmo: { shape: <polygon points="16,1 29.4,8.5 29.4,23.5 16,31 2.6,23.5 2.6,8.5" />, textY: 16 },
  Verdi: { shape: <path d="M2 31V16a14 14 0 0 1 28 0v15z" />, textY: 18 },
  Renoir: { shape: <polygon points="16,0 32,16 16,32 0,16" />, textY: 16 },
  Independent: { shape: <polygon points="16,1 31,12 25.3,30 6.7,30 1,12" />, textY: 18 },
};

/** A cinema icon beside a showtime: large enough for its two-letter code to stay legible. */
export const SHOWTIME_ICON = 28;

interface CinemaIconProps {
  chain: Chain;
  code: string;
  /** The cinema's name, when no word beside the icon gives it. */
  name?: string;
  /** In CSS px. */
  size?: number;
}

export function CinemaIcon({ chain, code, name, size = 32 }: CinemaIconProps) {
  const { shape, textY } = CHAIN_SHAPES[chain];
  const a11y =
    name === undefined
      ? { "aria-hidden": "true" as const }
      : { role: "img" as const, "aria-label": name };
  return (
    <svg
      class={`cinema-icon chain-${chain.toLowerCase()}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      {...a11y}
    >
      {shape}
      <text x="16" y={textY} text-anchor="middle" dominant-baseline="central">
        {code}
      </text>
    </svg>
  );
}

export const LINE_ICON_NAMES = [
  "star",
  "clock",
  "pin",
  "play",
  "external",
  "tick",
  "grid",
  "list",
  "search",
] as const;
type LineIconName = (typeof LINE_ICON_NAMES)[number];

const LINE_ICONS: Readonly<Record<LineIconName, JSX.Element>> = {
  star: (
    <polygon points="12,3 14.8,8.7 21,9.6 16.5,14 17.6,20.2 12,17.3 6.4,20.2 7.5,14 3,9.6 9.2,8.7" />
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-7-6.1-7-11.4a7 7 0 0 1 14 0C19 14.9 12 21 12 21z" />
      <circle cx="12" cy="9.6" r="2.5" />
    </>
  ),
  play: <polygon points="8,5 19,12 8,19" />,
  external: <path d="M7 17 17 7M9 7h8v8" />,
  tick: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" />
    </>
  ),
  list: (
    <>
      <rect x="4" y="4.5" width="5" height="5" rx="1" />
      <rect x="4" y="14.5" width="5" height="5" rx="1" />
      <path d="M12 7h8M12 17h8" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 4.5 4.5" />
    </>
  ),
};

const lineDrawing = (name: LineIconName) =>
  drawing(`icon-${name}`, "0 0 24 24", () => LINE_ICONS[name]);

interface LineIconProps {
  name: LineIconName;
  /** A name for the icon itself; without one it is decorative, beside its word. */
  label?: string;
}

/** 1em square, in the text's color. */
export function LineIcon({ name, label }: LineIconProps) {
  const a11y =
    label === undefined
      ? { "aria-hidden": "true" as const }
      : { role: "img" as const, "aria-label": label };
  return (
    <svg class="line-icon" viewBox="0 0 24 24" width="24" height="24" {...a11y}>
      {lineDrawing(name)}
    </svg>
  );
}

/** The external arrow, last in a link that leaves the site, named for screen readers. */
export function ExternalIcon() {
  return (
    <svg
      class="line-icon"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      role="img"
      aria-label="opens another site"
      data-external-icon=""
    >
      {lineDrawing("external")}
    </svg>
  );
}

/** The site's mark: one Eixample block with a "B", the favicon's drawing. Decorative: the site name sits beside it. */
export function BlockLogo() {
  return (
    <svg class="block-logo" viewBox="0 0 64 64" aria-hidden="true">
      <path class="block-logo-shape" d="M18 2H46L62 18V46L46 62H18L2 46V18Z" />
      <path
        class="block-logo-letter"
        transform="translate(0 -2.5)"
        d="M18.06 17.93C18.86 17.96 19.9 17.99 21.19 18.02C22.48 18.05 23.77 18.07 25.06 18.07C26.53 18.07 27.95 18.05 29.33 18.02C30.71 17.99 31.7 17.98 32.28 17.98C36.08 17.98 38.92 18.65 40.79 20C42.69 21.35 43.64 23.08 43.64 25.2C43.64 26.27 43.32 27.36 42.67 28.47C42.03 29.57 41.03 30.55 39.68 31.41C38.33 32.27 36.59 32.9 34.44 33.3V33.39C37.32 33.6 39.61 34.12 41.29 34.95C42.98 35.78 44.19 36.78 44.93 37.94C45.66 39.11 46.03 40.32 46.03 41.58C46.03 43.51 45.53 45.13 44.51 46.45C43.5 47.77 42.05 48.78 40.14 49.49C38.24 50.16 35.97 50.5 33.34 50.5C32.6 50.5 31.54 50.48 30.16 50.45C28.78 50.39 27.11 50.36 25.15 50.36C23.8 50.36 22.48 50.38 21.19 50.41C19.9 50.41 18.86 50.44 18.06 50.5V49.58C19.05 49.52 19.78 49.4 20.27 49.21C20.76 49.03 21.08 48.66 21.24 48.11C21.42 47.56 21.51 46.73 21.51 45.62V22.81C21.51 21.67 21.42 20.85 21.24 20.32C21.08 19.77 20.75 19.4 20.23 19.22C19.74 19.01 19.01 18.88 18.06 18.85V17.93ZM31.68 18.85C30.48 18.85 29.7 19.11 29.33 19.63C29 20.16 28.83 21.21 28.83 22.81V45.62C28.83 46.7 28.9 47.51 29.06 48.06C29.24 48.61 29.55 48.98 29.98 49.17C30.44 49.35 31.11 49.44 32 49.44C34.21 49.44 35.82 48.75 36.83 47.37C37.87 45.96 38.4 43.97 38.4 41.39C38.4 39.03 37.8 37.21 36.6 35.92C35.44 34.63 33.49 33.99 30.76 33.99H26.85C26.85 33.99 26.85 33.86 26.85 33.62C26.85 33.34 26.85 33.2 26.85 33.2H30.81C32.25 33.2 33.35 32.87 34.12 32.19C34.88 31.49 35.42 30.57 35.73 29.43C36.03 28.27 36.19 27.02 36.19 25.71C36.19 23.44 35.84 21.73 35.13 20.6C34.42 19.43 33.27 18.85 31.68 18.85Z"
      />
    </svg>
  );
}
