import { describe, expect, it } from "vitest";
import { isEnglish } from "./english.ts";
import type { Showing } from "./listings.ts";

describe("isEnglish", () => {
  it.each<[Showing["version"], Showing["audio"], boolean]>([
    ["original", "en", true],
    ["original", "other", false],
    ["original", "unknown", false],
    ["dubbed", "en", false],
    ["dubbed", "other", false],
    ["dubbed", "unknown", false],
  ])("%s version with %s audio: %s", (version, audio, expected) => {
    expect(isEnglish({ version, audio })).toBe(expected);
  });
});
