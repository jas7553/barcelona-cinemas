import { describe, expect, it } from "vitest";
import { structuredFilm } from "./structured.ts";

const ld = (json: unknown) => `<script type="application/ld+json">${JSON.stringify(json)}</script>`;

describe("structuredFilm", () => {
  it("reads a Movie's name and IMDb id, at the top level or in a graph", () => {
    const movie = {
      "@type": "Movie",
      name: "Dune",
      sameAs: ["https://www.imdb.com/title/tt1160419/"],
    };
    expect(structuredFilm(ld(movie))).toEqual({ title: "Dune", imdbId: "tt1160419" });
    expect(
      structuredFilm(ld({ "@graph": [{ "@type": "MovieTheater", name: "Verdi" }, movie] })),
    ).toEqual({ title: "Dune", imdbId: "tt1160419" });
  });

  it("skips other types and broken JSON, and leaves the IMDb id out when there's none", () => {
    const html =
      '<script type="application/ld+json">{oops</script>' +
      ld({ "@type": "BreadcrumbList", name: "Home" }) +
      ld({ "@type": "Movie", name: "Porco Rosso", sameAs: "https://www.wikidata.org/wiki/Q1" });
    expect(structuredFilm(html)).toEqual({ title: "Porco Rosso" });
  });

  it("is undefined without a Movie", () => {
    expect(structuredFilm("<h1>Dune</h1>")).toBeUndefined();
  });
});
