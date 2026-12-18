import { Cinema } from "../shared/listings.ts";
import { describe, expect, it } from "vitest";
import {
  buildCinemaAliasLookup,
  isDroppedCinema,
  loadRegistry,
  normalizeAlias,
  parseRegistry,
} from "./registry.ts";

const cinema = (id: string, name: string, aliases?: Record<string, string[]>) => ({
  id,
  name,
  short_name: name,
  chain: "Independent",
  code: "Xx",
  description: "Test cinema",
  address: "Carrer 1",
  neighborhood: "Gràcia",
  lat: 41.4,
  lng: 2.15,
  place_id: "ChIJ_test_place_id_0000",
  website_url: "https://example.com",
  coverage: "full",
  maps_url: "https://maps.google.com/?q=x",
  ...(aliases && { aliases }),
});

describe("loadRegistry", () => {
  it("reads cinemas.json in file order", () => {
    const registry = loadRegistry();
    expect([...registry.keys()].slice(0, 2)).toEqual(["Verdi", "VP"]);
    expect(registry.get("VP")?.id).toBe("verdi-park");
  });

  const cinemas = [...loadRegistry().values()];

  it("has unique ids and codes", () => {
    expect(new Set(cinemas.map((c) => c.id)).size).toBe(cinemas.length);
    expect(new Set(cinemas.map((c) => c.code)).size).toBe(cinemas.length);
  });

  it("no longer lists Filmax or Méliès", () => {
    const keys = [...loadRegistry().keys()];
    expect(keys).not.toContain("Filmax");
    expect(keys).not.toContain("Méliès");
    expect(cinemas.map((c) => c.id)).not.toContain("filmax-granvia");
    expect(cinemas.map((c) => c.id)).not.toContain("melies");
  });

  it.each(cinemas.map((c) => [c.id, c] as const))(
    "%s passes the v2 cinema field schemas",
    (_id, c) => {
      const fields = Cinema.shape;
      for (const key of [
        "id",
        "name",
        "short_name",
        "chain",
        "code",
        "neighborhood",
        "description",
        "lat",
        "lng",
        "website_url",
        "coverage",
      ] as const) {
        expect(fields[key].safeParse(c[key]).success, key).toBe(true);
      }
    },
  );

  it("lists only the cinemas no full-programme source covers as English-only", () => {
    const englishOnly = [...loadRegistry()].filter(([, c]) => c.coverage === "english_only");
    expect(englishOnly.map(([key]) => key).sort()).toEqual(["EspaiTexas", "FdC", "Maquinista"]);
  });

  it("gives every cinema its own Google place_id", () => {
    const ids = cinemas.map((c) => c.place_id);
    expect(new Set(ids).size).toBe(cinemas.length);
  });
});

describe("parseRegistry", () => {
  it("rejects an unknown field, so a typo can't silently drop data", () => {
    expect(() => parseRegistry({ X: { ...cinema("x", "X"), alias: {} } })).toThrow();
  });

  it("rejects a cinema missing a required field", () => {
    expect(() => parseRegistry({ X: { ...cinema("x", "X"), address: undefined } })).toThrow();
  });
});

describe("normalizeAlias", () => {
  it.each([
    ["Cinemes Verdi", "cinemesverdi"],
    ["Cinema Maldà", "cinemamalda"],
    ["Glòries", "glories"],
    ["Verdi Park (V.O.)", "verdiparkvo"],
    ["BAL-ARIBAU", "balaribau"],
    ["Ñ", "n"],
    ["Straße", "strae"],
    ["—", ""],
  ])("%j → %j", (raw, expected) => {
    expect(normalizeAlias(raw)).toBe(expected);
  });
});

describe("buildCinemaAliasLookup", () => {
  const registry = parseRegistry({
    Verdi: cinema("verdi", "Cines Verdi", { english_cinema_bcn: ["Cinemes Verdi"] }),
    VP: cinema("verdi-park", "Verdi Park", { secondary: ["VP Torrijos"] }),
  });

  it("maps a cinema's name, id and the source's own aliases to its key", () => {
    const lookup = buildCinemaAliasLookup(registry, "english_cinema_bcn");
    expect(Object.fromEntries(lookup)).toEqual({
      cinesverdi: "Verdi",
      verdi: "Verdi",
      cinemesverdi: "Verdi",
      verdipark: "VP",
    });
  });

  it("ignores other sources' aliases", () => {
    expect(buildCinemaAliasLookup(registry, "secondary").get("vptorrijos")).toBe("VP");
    expect(buildCinemaAliasLookup(registry, "sensacine").has("vptorrijos")).toBe(false);
  });

  it("gives a shared alias to the later cinema", () => {
    const clash = parseRegistry({
      A: cinema("a", "First", { s: ["Shared"] }),
      B: cinema("b", "Second", { s: ["shared!"] }),
    });
    expect(buildCinemaAliasLookup(clash, "s").get("shared")).toBe("B");
  });

  it("skips an alias that normalizes to nothing", () => {
    const blank = parseRegistry({ A: cinema("a", "First", { s: ["—"] }) });
    expect(buildCinemaAliasLookup(blank, "s").has("")).toBe(false);
  });
});

describe("isDroppedCinema", () => {
  it("knows the cinemas dropped on purpose, whatever the accents and case", () => {
    expect(isDroppedCinema("Cines Filmax Gran Vía")).toBe(true);
    expect(isDroppedCinema("cines filmax gran via")).toBe(true);
    expect(isDroppedCinema("Cinemes Méliès")).toBe(true);
    expect(isDroppedCinema("Nowhere")).toBe(false);
  });
});
