import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isEvent } from "./events.ts";

// Titles and keywords as Mooby's shop feed lists them (live recording, 2026-11-24).
const OPERA_Y_BALLET = ["Eventos", "Opera y Ballet"];

describe("isEvent", () => {
  it.each([
    ["The Royal Opera: Tosca", OPERA_Y_BALLET],
    ["The Royal Opera: GÖTTERDÄMMERUNG (2026-27)", OPERA_Y_BALLET],
    ["Swan Lake (ROH 2027)", OPERA_Y_BALLET],
    ["The Royal Ballet: Romeo & Juliet", OPERA_Y_BALLET],
    ["Alicia en el País de las Maravillas (ROH)", OPERA_Y_BALLET],
    ["Concierto de Fin de Año de la Filarmónica de Berlín 2026", OPERA_Y_BALLET],
    ["André Rieu’s 2026 Christmas Concert: Let It Snow", ["Eventos"]],
    ["BTS World Tour 'arirang' in Jakarta: Live Viewing", ["Eventos"]],
  ])("leaves out %j, flagged %j", (title, kinds) => {
    expect(isEvent({ title, kinds })).toBe(true);
  });

  // Mooby files repertory screenings and premieres under "Eventos" too: they're still films.
  it.each([
    ["Ben-Hur", ["Eventos"]],
    ["Black Swan", ["Eventos"]],
    ["Full Metal Jacket", ["Eventos"]],
    ["It's a Wonderful Life", ["Eventos"]],
    ["Dune: Part Three", ["Eventos"]],
    ["Fatherland", ["Eventos"]],
    ["You Can See Everything", ["Eventos"]],
    ["Avengers: Doomsday", ["Infinity"]],
    ["Dune: Part Three", ["FEATURE_FILM"]],
  ])("keeps the film %j, flagged %j", (title, kinds) => {
    expect(isEvent({ title, kinds })).toBe(false);
  });

  it.each([
    "The Phantom of the Opera",
    "The Concert",
    "Black Swan",
    "Opera y Ballet",
    "Live Viewing",
    "ROH",
  ])("never leaves out an unflagged item, even %j", (title) => {
    expect(isEvent({ title, kinds: [] })).toBe(false);
  });

  it("never leaves out an unflagged item, whatever its title", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", minLength: 1 }), (title) => {
        expect(isEvent({ title, kinds: [] })).toBe(false);
      }),
    );
  });
});
