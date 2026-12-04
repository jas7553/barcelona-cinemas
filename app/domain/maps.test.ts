import { describe, expect, it } from "vitest";
import { directionsUrl, mapsUrl } from "./maps.ts";

describe("maps link (brief, Film page; plan §3 #11): the cinema's Google Maps place page", () => {
  it("searches for the name, pinned to the place id", () => {
    const url = mapsUrl({ name: "Cinema Maldà & Co", place_id: "ChIJtestmalda00000000000" });
    const [base, query = ""] = url.split("?");
    const params = query
      .split("&")
      .map((pair) => pair.split("=").map((part) => decodeURIComponent(part.replaceAll("+", " "))));
    expect(base).toBe("https://www.google.com/maps/search/");
    expect(Object.fromEntries(params)).toEqual({
      api: "1",
      query: "Cinema Maldà & Co",
      query_place_id: "ChIJtestmalda00000000000",
    });
  });
});

describe("Directions (brief, Cinemas page: Directions button)", () => {
  it("opens Google Maps directions to the cinema's place", () => {
    expect(directionsUrl({ name: "Cinema Maldà", place_id: "ChIJ0wRnB_2ipBIRfixture0000" })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=Cinema%20Mald%C3%A0&destination_place_id=ChIJ0wRnB_2ipBIRfixture0000",
    );
  });
});
