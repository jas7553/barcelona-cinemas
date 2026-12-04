import { describe, expect, it } from "vitest";
import { addDays, madridIso } from "../../shared/madrid.ts";
import { lastDayBeforeGap, type ListedFilm, sourceCinemas } from "./support.ts";

describe("lastDayBeforeGap", () => {
  const TODAY = "2026-11-24";
  const last = (...days: string[]) => lastDayBeforeGap(new Set(days), TODAY);

  it("is the last of consecutive days", () => {
    expect(last("2026-11-24", "2026-11-25", "2026-11-26")).toBe("2026-11-26");
  });

  it("bridges a single empty day the programme continues after", () => {
    expect(last("2026-11-24", "2026-11-26", "2026-11-27")).toBe("2026-11-27");
  });

  it("doesn't bridge an empty day to a lone day after it, a presale", () => {
    expect(last("2026-11-24", "2026-11-25", "2026-11-27", "2026-12-05")).toBe("2026-11-25");
  });

  it("stops at two empty days, ignoring presales beyond them", () => {
    expect(last("2026-11-24", "2026-11-25", "2026-11-28", "2027-05-10")).toBe("2026-11-25");
  });

  it("counts from today: two empty days first leave nothing", () => {
    expect(last("2026-11-26", "2026-11-27")).toBeUndefined();
  });

  it("starts with tomorrow when today is empty", () => {
    expect(last("2026-11-25", "2026-11-26")).toBe("2026-11-26");
  });

  it("ignores days before today", () => {
    expect(last("2026-11-22", "2026-11-23")).toBeUndefined();
  });
});

describe("sourceCinemas", () => {
  const NOW = new Date("2026-11-24T10:00:00+01:00");
  const film = (cinema: string, ...days: string[]): ListedFilm => ({
    film: {
      title: "Alien",
      showings: days.map((date) => ({ cinema, starts_at: madridIso(date, "20:00") })),
    },
    kinds: [],
  });

  it("reports the last day before a gap for each cinema answered, nothing for an empty one", () => {
    const films = [
      film("Aribau", "2026-11-24", "2026-11-25"),
      film("Aribau", "2027-05-10"),
      film("Verdi", "2026-11-25"),
    ];
    expect(sourceCinemas(["Aribau", "Verdi", "Malda"], films, NOW)).toEqual({
      Aribau: { published_through: "2026-11-25" },
      Verdi: { published_through: "2026-11-25" },
      Malda: {},
    });
  });

  it("stops a cinema the day before the first day it couldn't read there", () => {
    const films = [
      film("Verdi", "2026-11-24", "2026-11-26", "2026-11-27"),
      film("Aribau", "2026-11-24", "2026-11-25"),
    ];
    const lost = new Map([
      ["Verdi", "2026-11-25"],
      ["Aribau", "2026-11-24"],
    ]);
    expect(sourceCinemas(["Verdi", "Aribau"], films, NOW, lost)).toEqual({
      Verdi: { published_through: "2026-11-24", lost_from: "2026-11-25" },
      Aribau: { lost_from: "2026-11-24" },
    });
  });

  // Mooby Bosque, 2026-11-28: films through Thursday, nothing Friday, a concert on Saturday.
  it("doesn't count events, so a concert after the films run out publishes nothing", () => {
    const now = new Date("2026-11-28T21:24:00+01:00");
    const films = Array.from({ length: 6 }, (_, i) => addDays("2026-11-28", i)).map((day) =>
      film("Bosque", day),
    );
    const concert: ListedFilm = {
      film: {
        title: "André Rieu’s 2026 Christmas Concert: Let It Snow",
        showings: [{ cinema: "Bosque", starts_at: madridIso("2026-12-05", "17:00") }],
      },
      kinds: ["Eventos"],
    };
    const presales = film("Bosque", "2026-12-15", "2026-12-17", "2026-12-18");
    expect(sourceCinemas(["Bosque"], [...films, concert, presales], now)).toEqual({
      Bosque: { published_through: "2026-12-03" },
    });
  });
});
