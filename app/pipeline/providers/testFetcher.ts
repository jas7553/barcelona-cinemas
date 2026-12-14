/** Test doubles for the provider tests: a fetcher that serves canned pages, a logger that keeps events, and page readers' models. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { FetchError } from "../errors.ts";
import type { Fetcher, FetchResponse } from "../http.ts";
import type { Logger } from "../log.ts";
import { cleanHtml } from "../reader/clean.ts";
import type { Converse } from "../reader/reader.ts";
import { replayFetcher, UnrecordedRequestError } from "../recordings.ts";
import { parseRegistry } from "../registry.ts";
import type { ProviderContext } from "../types.ts";

export type Page = string | { status: number; body?: string } | typeof TIMEOUT;

/** A page that never answers. */
export const TIMEOUT = { timeout: true } as const;

/** Serves `pages` by URL, recording every request; an unlisted URL is a 404. */
export function stubFetcher(pages: Readonly<Record<string, Page>>): {
  fetcher: Fetcher;
  requests: { url: string; timeoutMs: number }[];
} {
  const requests: { url: string; timeoutMs: number }[] = [];
  return {
    requests,
    fetcher: {
      get(url, { timeoutMs }) {
        requests.push({ url, timeoutMs });
        const page = pages[url] ?? { status: 404 };
        if (typeof page === "object" && "timeout" in page) {
          return Promise.reject(new FetchError("timeout", url));
        }
        const response: FetchResponse =
          typeof page === "string"
            ? { url, status: 200, contentType: "text/html", text: page }
            : { url, status: page.status, contentType: "text/html", text: page.body ?? "" };
        return Promise.resolve(response);
      },
    },
  };
}

export function recordingLogger(): { log: Logger; events: { event: string; fields: object }[] } {
  const events: { event: string; fields: object }[] = [];
  const keep = (event: string, fields: object = {}): void => {
    events.push({ event, fields });
  };
  return { log: { info: keep, warn: keep, error: keep }, events };
}

const cinema = (id: string, name: string, aliases?: Record<string, string[]>) => ({
  id,
  name,
  short_name: name,
  chain: "Independent",
  code: "Xx",
  description: "Test cinema",
  lat: 41.4,
  lng: 2.15,
  place_id: "ChIJ_test_place_id_0000",
  address: `${name} street`,
  neighborhood: `${name} quarter`,
  website_url: "https://example.test/",
  coverage: "full",
  maps_url: "https://example.test/maps",
  ...(aliases && { aliases }),
});

/** Verdi, Verdi Park, Aribau and Balmes, with the aliases the provider tests need. */
export const testRegistry = parseRegistry({
  Verdi: cinema("verdi", "Cines Verdi", { english_cinema_bcn: ["Verdi"] }),
  VP: cinema("verdi-park", "Verdi Park", { english_cinema_bcn: ["VP"] }),
  Aribau: cinema("aribau", "Cinemes Aribau", { secondary: ["ARIBAU", "/aribau", "BAL-ARIBAU"] }),
  Balmes: cinema("balmes", "Cinemes Balmes"),
});

export function context(
  fetcher: Fetcher,
  overrides: Partial<ProviderContext> = {},
): ProviderContext {
  return {
    fetcher,
    now: new Date("2026-03-28T10:00:00+01:00"),
    registry: testRegistry,
    log: recordingLogger().log,
    previousFilms: [],
    ...overrides,
  };
}

/** `replayFetcher(dir)`, listing the URLs it has no recording for: the code under test may swallow the error. */
export function replay(dir: string): { fetcher: Fetcher; unrecorded: string[] } {
  const inner = replayFetcher(dir);
  const unrecorded: string[] = [];
  return {
    unrecorded,
    fetcher: {
      async get(url, options) {
        try {
          return await inner.get(url, options);
        } catch (error) {
          if (error instanceof UnrecordedRequestError) unrecorded.push(url);
          throw error;
        }
      },
    },
  };
}

const usage = { inputTokens: 100, outputTokens: 10 };

/** A reply's content: one call of the reader's tool with `input`. */
export const toolCall = (input: unknown): unknown[] => [
  { toolUse: { toolUseId: "t", name: "record_showings", input } },
];

/** A page reader's model that answers every page with `input` as its tool call, counting calls. */
export function fakeModel(input: unknown): Converse & { calls: number } {
  const converse = Object.assign(
    () => {
      converse.calls += 1;
      return Promise.resolve({ content: toolCall(input), usage });
    },
    { calls: 0 },
  );
  return converse;
}

/**
 * A page reader's model that answers each page with its saved replies' content, in turn, the last
 * again once they run out. A page with none rejects.
 */
export function replayModel(
  pages: readonly { html: string; replies: readonly unknown[][] }[],
): Converse {
  const byText = new Map(pages.map(({ html, replies }) => [cleanHtml(html).text, replies]));
  return ({ messages }) => {
    const [block] = messages[0]?.content ?? [];
    const text = block !== undefined && "text" in block ? (block.text ?? "") : "";
    const replies = byText.get(text) ?? [];
    const round = messages.filter((message) => message.role === "assistant").length;
    const content = replies[Math.min(round, replies.length - 1)];
    return content === undefined
      ? Promise.reject(new Error(`no saved reply for the page "${text.slice(0, 80)}"`))
      : Promise.resolve({ content, usage });
  };
}

/** A recording's `replies.json`: each page's replies, as the run archive's `run.json` lists them. */
const SavedReplies = z.array(z.object({ url: z.string(), replies: z.array(z.array(z.unknown())) }));

/** `replayModel` over the replies saved in recording `dir`'s `replies.json`, if it has one. */
export function recordedModel(dir: string): Converse {
  const file = join(dir, "replies.json");
  const saved = existsSync(file) ? SavedReplies.parse(JSON.parse(readFileSync(file, "utf8"))) : [];
  const fetcher = replayFetcher(dir);
  const model = Promise.all(
    saved.map(async ({ url, replies }) => ({
      html: (await fetcher.get(url, { timeoutMs: 0 })).text,
      replies,
    })),
  ).then(replayModel);
  return async (request) => (await model)(request);
}
