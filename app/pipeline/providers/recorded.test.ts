import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Fetcher } from "../http.ts";
import type { Logger, LogFields } from "../log.ts";
import { parseRegistry } from "../registry.ts";
import { readReplayCase, type SourceConfig } from "../sources.ts";
import type { Provider, ScrapedFilm } from "../types.ts";
import { englishCinemaBcnProvider } from "./englishCinemaBcn.ts";
import { secondaryProvider } from "./secondary.ts";
import { sensacineProvider } from "./sensacine.ts";
import { recordedModel } from "../reader/replay.ts";
import { replay } from "./testFetcher.ts";
import { verdiProvider } from "./verdi.ts";

const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));
const registry = parseRegistry(JSON.parse(readFileSync(join(FIXTURES, "cinemas.json"), "utf8")));

/** The cached sala map a Verdi case seeds the provider with; the rest of `case.json` is `readReplayCase`'s. */
const SalaMap = z.looseObject({ salaMap: z.record(z.string(), z.string()).optional() });

const KINDS = ["english_cinema_bcn", "secondary", "sensacine", "verdi"] as const;
type Kind = (typeof KINDS)[number];

function build(kind: Kind, config: SourceConfig, dir: string): Provider {
  switch (kind) {
    case "english_cinema_bcn":
      return englishCinemaBcnProvider({
        feedUrl: config.listingsFeedUrl,
        converse: recordedModel(dir),
      });
    case "secondary":
      return secondaryProvider({ listingsUrl: config.secondaryListingsUrl });
    case "sensacine":
      return sensacineProvider(config.sensacine);
    case "verdi":
      return verdiProvider();
  }
}

/** The cached sala map as the previous refresh's films, which is where the provider reads it. */
function previousFilmsFor(salaMap: Readonly<Record<string, string>>): ScrapedFilm[] {
  return [
    {
      title: "cached",
      showings: Object.entries(salaMap).map(([id, cinema]) => ({
        cinema,
        starts_at: "2026-01-01T00:00+01:00",
        version: "original",
        booking_url: `https://verdibcn.admit-one.eu/seats/${id}/`,
      })),
    },
  ];
}

async function outcome(kind: Kind, dir: string): Promise<unknown> {
  const { now, config } = readReplayCase(dir);
  const { salaMap = {} } = SalaMap.parse(JSON.parse(readFileSync(join(dir, "case.json"), "utf8")));
  const { fetcher: replayed, unrecorded } = replay(dir);
  const requests: string[] = [];
  const fetcher: Fetcher = {
    get(url, options) {
      requests.push(url);
      return replayed.get(url, options);
    },
  };
  const events: LogFields[] = [];
  const record =
    (level: string) =>
    (event: string, fields: object = {}): void => {
      events.push({ level, event, ...fields });
    };
  const log: Logger = { info: record("info"), warn: record("warn"), error: record("error") };
  let result: object;
  try {
    const { films } = await build(kind, config, dir).fetch({
      fetcher,
      now,
      registry,
      log,
      previousFilms: previousFilmsFor(salaMap),
    });
    result = { films };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    result = { error: { name: error.constructor.name, message: error.message } };
  }
  expect(unrecorded).toEqual([]);
  return { ...result, requests: requests.sort(), events };
}

for (const kind of KINDS) {
  const recorded = join(FIXTURES, "recorded", "inline", kind);
  const cases = readdirSync(recorded, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  describe(`${kind}, replaying its recordings`, () => {
    it.each(cases)("%s", async (name) => {
      const result = await outcome(kind, join(recorded, name));
      await expect(`${JSON.stringify(result, null, 2)}\n`).toMatchFileSnapshot(
        join(FIXTURES, "snapshots", kind, `${name}.json`),
      );
    });
  });
}
