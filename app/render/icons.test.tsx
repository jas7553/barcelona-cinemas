import { load } from "cheerio";
import { render } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { CinemaIcon, LineIcon, Octagon, chamferFor, octagonPoints, withSprite } from "./icons.tsx";

const points = (list: string) => list.split(" ").map((pair) => pair.split(",").map(Number));

describe("the octagon", () => {
  it("cuts about 1/8 of the side, deeper at small sizes", () => {
    expect(chamferFor(64)).toBe(0.125);
    expect(chamferFor(28)).toBeGreaterThan(chamferFor(64));
    expect(chamferFor(16)).toBeGreaterThan(chamferFor(28));
    // The logo, 28px and 24px on a phone: any shallower and it reads as a rounded square.
    expect(chamferFor(28)).toBe(0.22);
    expect(chamferFor(24)).toBe(0.22);
  });

  it("has eight corners with 45° cuts", () => {
    const corners = points(octagonPoints(64));
    expect(corners).toEqual([
      [8, 0],
      [56, 0],
      [64, 8],
      [64, 56],
      [56, 64],
      [8, 64],
      [0, 56],
      [0, 8],
    ]);
  });

  it("keeps an inset outline's diagonal edges parallel to the shape's", () => {
    const [[x0 = 0, y0 = 0] = [], , [x2 = 0, y2 = 0] = []] = points(octagonPoints(64, 1));
    expect(y0).toBe(1);
    expect(x2).toBe(63);
    // The diagonal from the top edge's start to the left edge's end is 45°, one unit in.
    expect((x0 + y0 - 8) / Math.SQRT2).toBeCloseTo(1, 1);
    expect(x2 - y2).toBeCloseTo(64 - 8 - Math.SQRT2, 1);
  });

  it("is decorative, filled or outlined by class", () => {
    const $ = load(render(<Octagon size={28} variant="outlined" glyph="tick" />));
    expect($("svg").attr("aria-hidden")).toBe("true");
    expect($("svg").attr("class")).toBe("octagon octagon-outlined");
    expect($("path.octagon-tick")).toHaveLength(1);
  });
});

describe("cinema icons", () => {
  it("are named images when standalone", () => {
    const $ = load(render(<CinemaIcon chain="Verdi" code="Ve" name="Cines Verdi" />));
    expect($("svg").attr("role")).toBe("img");
    expect($("svg").attr("aria-label")).toBe("Cines Verdi");
    expect($("svg").attr("class")).toBe("cinema-icon chain-verdi");
    expect($("text").text()).toBe("Ve");
  });

  it("are hidden beside the cinema's name", () => {
    const $ = load(render(<CinemaIcon chain="Mooby" code="Ba" />));
    expect($("svg").attr("aria-hidden")).toBe("true");
    expect($("svg").attr("role")).toBeUndefined();
  });

  it("carry no raw colors: their fills come from classes", () => {
    const html = render(<CinemaIcon chain="Renoir" code="Fl" />);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\bfill=/i);
  });
});

describe("line icons", () => {
  it("are hidden beside their word, and named otherwise", () => {
    expect(load(render(<LineIcon name="star" />))("svg").attr("aria-hidden")).toBe("true");
    const named = load(render(<LineIcon name="external" label="opens another site" />))("svg");
    expect(named.attr("role")).toBe("img");
    expect(named.attr("aria-label")).toBe("opens another site");
  });
});

describe("the sprite", () => {
  it("draws each repeated icon once, as a symbol, and the icons as uses of it", () => {
    const $ = load(
      withSprite(() =>
        render(
          <p>
            <LineIcon name="star" label="Rating" />
            <LineIcon name="star" label="Rating" />
            <Octagon size={28} variant="outlined" glyph="tick" />
          </p>,
        ),
      ),
    );
    const ids = $("svg.icon-sprite symbol")
      .toArray()
      .map((s) => $(s).attr("id"));
    expect(ids).toEqual(["icon-star", "octagon-28-outlined-tick"]);
    const hrefs = $("p svg > use")
      .toArray()
      .map((u) => $(u).attr("href"));
    expect(hrefs).toEqual(["#icon-star", "#icon-star", "#octagon-28-outlined-tick"]);
    expect($("p svg").first().attr("aria-label")).toBe("Rating");
  });

  it("is left out of a render with no icons, and icons outside one draw inline", () => {
    expect(withSprite(() => render(<p>Hi</p>))).toBe("<p>Hi</p>");
    expect(render(<LineIcon name="star" />)).toContain("<polygon");
  });
});
