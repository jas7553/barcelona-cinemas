/**
 * The Cinemas page's map: an equirectangular projection turned 42° so the coast runs along the
 * bottom, the sea and parks under the cinemas' pins, nudged apart so no two overlap. Pure geometry.
 */
import type { Cinema } from "../../shared/listings.ts";

interface Point {
  x: number;
  y: number;
}

interface Pin extends Point {
  id: string;
  /** Where the cinema projects to, before nudging. */
  projected: Point;
}

export interface CinemaMap {
  width: number;
  height: number;
  /** SVG path data. */
  sea: string;
  parks: string[];
  /** Centers of `pinSize` squares, one per cinema. */
  pins: Pin[];
}

type LatLng = [lat: number, lng: number];

// Hand-simplified outlines.
// prettier-ignore
const COAST: LatLng[] = [
  [41.27, 2.05], [41.3, 2.1], [41.335, 2.15], [41.35, 2.165], [41.362, 2.178], [41.372, 2.183],
  [41.376, 2.189], [41.38, 2.192], [41.384, 2.196], [41.388, 2.202], [41.393, 2.207],
  [41.398, 2.212], [41.404, 2.219], [41.41, 2.226], [41.413, 2.232], [41.42, 2.238],
  [41.428, 2.245], [41.45, 2.27], [41.5, 2.33],
];
const SEA_FAR: LatLng[] = [
  [41.6, 2.5],
  [41.1, 2.5],
  [41.1, 1.95],
];
// Collserola, Montjuïc, Ciutadella.
// prettier-ignore
const PARKS: LatLng[][] = [
  [
    [41.395, 2.085], [41.41, 2.105], [41.418, 2.122], [41.428, 2.14], [41.438, 2.158],
    [41.448, 2.172], [41.46, 2.185], [41.5, 2.15], [41.45, 2.05], [41.38, 2.05],
  ],
  [
    [41.372, 2.15], [41.374, 2.162], [41.37, 2.172], [41.362, 2.172], [41.357, 2.163],
    [41.36, 2.15], [41.366, 2.146],
  ],
  [[41.391, 2.184], [41.389, 2.191], [41.386, 2.188], [41.388, 2.181]],
];

const D2R = Math.PI / 180;
const TILT = 42 * D2R;
const LAT0 = 41.395;
const LNG0 = 2.165;
const R_EARTH = 6371;
/** The smallest span the frame shows, in km. */
const MIN_SPAN = 3;

/** km east and north of the centre, turned so the coast is level. */
function project([lat, lng]: LatLng): Point {
  const x = (lng - LNG0) * Math.cos(LAT0 * D2R) * D2R * R_EARTH;
  const y = (lat - LAT0) * D2R * R_EARTH;
  return {
    x: x * Math.cos(TILT) + y * Math.sin(TILT),
    y: -x * Math.sin(TILT) + y * Math.cos(TILT),
  };
}

export function cinemaMap(
  cinemas: readonly Pick<Cinema, "id" | "lat" | "lng">[],
  width: number,
  height: number,
  pinSize: number,
): CinemaMap {
  // Room for a pin and its nudge at every edge.
  const pad = pinSize * 1.5;
  const km = cinemas.map((c) => project([c.lat, c.lng]));
  const xs = km.map((p) => p.x);
  const ys = km.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const scale = Math.min(
    (width - 2 * pad) / Math.max(Math.max(...xs) - Math.min(...xs), MIN_SPAN),
    (height - 2 * pad) / Math.max(Math.max(...ys) - Math.min(...ys), MIN_SPAN * (height / width)),
  );
  const toXY = (p: LatLng): Point => {
    const { x, y } = project(p);
    return { x: width / 2 + (x - cx) * scale, y: height / 2 - (y - cy) * scale };
  };
  const path = (points: LatLng[]) =>
    `M${clip(points.map(toXY), width, height)
      .map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`)
      .join("L")}Z`;

  const pins = cinemas.map((c) => {
    const projected = toXY([c.lat, c.lng]);
    return { id: c.id, ...projected, projected };
  });
  separate(pins, pinSize);

  return {
    width,
    height,
    sea: path([...COAST, ...SEA_FAR]),
    parks: PARKS.map(path).filter((d) => d !== "MZ"),
    pins,
  };
}

/** Pushes overlapping pins apart, each pair along the axis they overlap least on, until none do. */
function separate(pins: Pin[], size: number): void {
  for (let round = 0; round < 100; round++) {
    let moved = false;
    for (const [i, a] of pins.entries()) {
      for (const b of pins.slice(i + 1)) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overX = size - Math.abs(dx);
        const overY = size - Math.abs(dy);
        if (overX <= 0 || overY <= 0) continue;
        moved = true;
        if (overX < overY) {
          const push = (overX / 2) * (dx < 0 ? -1 : 1);
          a.x -= push;
          b.x += push;
        } else {
          const push = (overY / 2) * (dy < 0 ? -1 : 1);
          a.y -= push;
          b.y += push;
        }
      }
    }
    if (!moved) return;
  }
}

/** The polygon cut to the frame (Sutherland–Hodgman), so no shape reaches past it, even hidden. */
function clip(polygon: Point[], width: number, height: number): Point[] {
  const edges: [inside: (p: Point) => boolean, cross: (a: Point, b: Point) => Point][] = [
    [(p) => p.x >= 0, (a, b) => at(a, b, (0 - a.x) / (b.x - a.x))],
    [(p) => p.x <= width, (a, b) => at(a, b, (width - a.x) / (b.x - a.x))],
    [(p) => p.y >= 0, (a, b) => at(a, b, (0 - a.y) / (b.y - a.y))],
    [(p) => p.y <= height, (a, b) => at(a, b, (height - a.y) / (b.y - a.y))],
  ];
  return edges.reduce((points, [inside, cross]) => {
    return points.flatMap((b, i) => {
      const a = points.at(i - 1) ?? b;
      if (inside(b)) return inside(a) ? [b] : [cross(a, b), b];
      return inside(a) ? [cross(a, b)] : [];
    });
  }, polygon);
}

function at(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
