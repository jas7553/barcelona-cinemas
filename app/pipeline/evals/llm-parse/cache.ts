/** The model's replies, kept on disk so a re-run of the eval is free and needs no AWS access. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { READER_MODEL, READER_SCHEMA, type Converse } from "../../reader/reader.ts";

const Cached = z.object({
  content: z.array(z.unknown()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

export class NotCachedError extends Error {
  override readonly name = "NotCachedError";
}

/**
 * `converse`, answering from `dir` when the same request was made before. Without `converse`
 * (offline), a request not in `dir` throws `NotCachedError`.
 */
export function cachedConverse(dir: string, converse?: Converse): Converse {
  return async (request) => {
    const key = createHash("sha256")
      .update(JSON.stringify([READER_MODEL, request.system, READER_SCHEMA, request.messages]))
      .digest("hex")
      .slice(0, 32);
    const file = join(dir, `${key}.json`);
    if (existsSync(file)) return Cached.parse(JSON.parse(readFileSync(file, "utf8")));
    if (converse === undefined) throw new NotCachedError(`no cached reply ${key} in ${dir}`);
    const reply = await converse(request);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(reply));
    return reply;
  };
}
