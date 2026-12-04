/**
 * The event exclusion eval (plan §7.3): items the sources listed, each labeled film or event, with
 * the kind labels its source gave them (Verdi's are a session's folded label). Gate: no film is
 * excluded. Event recall is reported, not gated.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isEvent } from "../events.ts";

const Item = z.strictObject({
  source: z.enum(["mooby", "sensacine", "verdi"]),
  title: z.string().min(1),
  kinds: z.array(z.string()),
  truth: z.enum(["film", "event"]),
});

const items = z
  .array(Item)
  .parse(JSON.parse(readFileSync(new URL("./fixtures/events.json", import.meta.url), "utf8")));

describe("event exclusion eval", () => {
  const excluded = items.filter(isEvent);

  it("excludes no film", () => {
    expect(excluded.filter((item) => item.truth === "film")).toEqual([]);
  });

  it("reports event recall", () => {
    const events = items.filter((item) => item.truth === "event");
    const caught = excluded.filter((item) => item.truth === "event").length;
    const missed = events.filter((item) => !isEvent(item));
    console.log(
      [
        `Event exclusion: ${items.length} items, ${events.length} events; ` +
          `recall ${caught}/${events.length}`,
        ...missed.map(
          (item) => `  missed (${item.source}): ${item.title} [${item.kinds.join(", ")}]`,
        ),
      ].join("\n"),
    );
    expect(events.length).toBeGreaterThan(0);
  });
});
