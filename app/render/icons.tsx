/**
 * The site's shapes as inline SVG: the octagon, the cinema icons and the line icons. Colors come
 * from classes in site.css, so the tokens stay the only raw values.
 */
import type { JSX } from "preact";
import type { Cinema } from "../shared/listings.ts";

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
  return (
    <svg
      class={["octagon", `octagon-${variant}`, extra].filter(Boolean).join(" ")}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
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

export const LINE_ICON_NAMES = ["star", "clock", "pin", "play", "external", "tick"] as const;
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
};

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
      {LINE_ICONS[name]}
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
      {LINE_ICONS.external}
    </svg>
  );
}
