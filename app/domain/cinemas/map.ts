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

export const cinemaMap: (
  cinemas: readonly Pick<Cinema, "id" | "lat" | "lng">[],
  width: number,
  height: number,
  pinSize: number,
) => CinemaMap = () => {
  throw new Error("not implemented");
};
