/** The page reader's model replayed from saved replies: for tests, and for replaying a recording. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { replayFetcher } from "../recordings.ts";
import { cleanHtml } from "./clean.ts";
import type { Converse } from "./reader.ts";

/** Saved replies don't keep their token counts; each replayed reply reports these. */
export const usage = { inputTokens: 100, outputTokens: 10 };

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
export const SavedReplies = z.array(
  z.object({ url: z.string(), replies: z.array(z.array(z.unknown())) }),
);
export type SavedReplies = z.infer<typeof SavedReplies>;

export const REPLIES_FILE = "replies.json";

/** Whether recording `dir` holds the model's replies. */
export const hasReplies = (dir: string): boolean => existsSync(join(dir, REPLIES_FILE));

/** `replayModel` over the replies saved in recording `dir`'s `replies.json`, if it has one. */
export function recordedModel(dir: string): Converse {
  const file = join(dir, REPLIES_FILE);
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
