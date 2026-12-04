import { describe, expect, it } from "vitest";
import { buildFixture } from "../../fixture/build.ts";
import type { Cinema } from "../../shared/listings.ts";
import { NOW } from "../home/test-doc.ts";
import { type CinemaMap, cinemaMap } from "./map.ts";

// The registry's 19 cinemas, where they really are.
const CINEMAS = buildFixture(NOW).cinemas;

const FRAMES = [
  ["phone", 358, 240, 20],
  ["desktop", 640, 360, 24],
] as const;

for (const [frame, width, height, size] of FRAMES) {
  describe(`the ${frame} map, ${width}×${height} with ${size} px pins (brief, Cinemas page: one static map of all cinemas)`, () => {
    const draw = () => cinemaMap(CINEMAS, width, height, size);
    const pinOf = (map: CinemaMap<Cinema>, id: string) => {
      const found = map.pins.find((p) => p.cinema.id === id);
      if (!found) throw new Error(`no pin for ${id}`);
      return found;
    };

    it("has one pin per cinema, each wholly inside the frame", () => {
      const map = draw();
      expect(map.pins.map((p) => p.cinema.id).sort()).toEqual(CINEMAS.map((c) => c.id).sort());
      for (const p of map.pins) {
        expect(p.x - size / 2, p.cinema.id).toBeGreaterThanOrEqual(0);
        expect(p.y - size / 2, p.cinema.id).toBeGreaterThanOrEqual(0);
        expect(p.x + size / 2, p.cinema.id).toBeLessThanOrEqual(width);
        expect(p.y + size / 2, p.cinema.id).toBeLessThanOrEqual(height);
      }
    });

    it("puts the sea below the land", () => {
      const map = draw();
      const pin = (id: string) => pinOf(map, id);
      // Inland above coastal: Verdi above Girona; Balmes, uphill, above Diagonal Mar, on the beach.
      expect(pin("verdi").projected.y).toBeLessThan(pin("girona").projected.y);
      expect(pin("balmes").y).toBeLessThan(pin("diagonal-mar").y);
      expect(map.sea).not.toBe("");
      expect(map.parks.length).toBeGreaterThan(0);
    });

    it("lets no two pins overlap, though Verdi and Verdi Park are 70 m apart", () => {
      const map = draw();
      map.pins.forEach((a, i) => {
        map.pins.slice(i + 1).forEach((b) => {
          const apart = Math.abs(a.x - b.x) >= size || Math.abs(a.y - b.y) >= size;
          expect(apart, `${a.cinema.id} / ${b.cinema.id}`).toBe(true);
        });
      });
    });

    it("nudges each pin less than a pin's width from where its cinema projects", () => {
      const map = draw();
      for (const p of map.pins) {
        expect(Math.hypot(p.x - p.projected.x, p.y - p.projected.y), p.cinema.id).toBeLessThan(
          size,
        );
      }
    });
  });
}
