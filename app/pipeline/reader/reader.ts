/**
 * Reads a listing page's showtimes with a Bedrock model. The page's showtime elements and headings
 * are numbered; the model only says which showtimes are the film's and under which cinema, by
 * reference, and code takes each showtime's date, time, labels and link from its element. The page
 * is asked about once more, naming the problems, when a reference fails a check or a showtime the
 * page shows is left out.
 */
import {
  ConverseCommand,
  type BedrockRuntimeClient,
  type ContentBlock,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";
import { z } from "zod";
import { cleanHtml, type Showtime } from "./clean.ts";
import { parseDateText } from "./dates.ts";
import { structuredFilm } from "./structured.ts";

export const READER_MODEL = "global.amazon.nova-2-lite-v1:0";

const TOOL = "record_showings";

const SCHEMA = {
  type: "object",
  required: ["title", "groups"],
  properties: {
    title: {
      type: "string",
      description:
        "The film's title as the page's main heading shows it, not an 'original title' field",
    },
    groups: {
      type: "array",
      description: "The film's showtimes, one group per cinema heading they're listed under",
      items: {
        type: "object",
        required: ["cinema", "times"],
        properties: {
          cinema: {
            type: "string",
            description:
              'The id of the cinema heading the showtimes are listed under (id="C2" gives C2); the cinema\'s name verbatim if no heading with an id names it; "" if the page names no cinema',
          },
          times: {
            type: "string",
            description:
              'The ids of the showtime elements listed under that cinema (id="T3" gives T3), comma-separated, a run of consecutive ids as a range: "T3-T9,T20"',
          },
        },
      },
    },
  },
};

const SYSTEM_PROMPT = [
  "You sort a film's showtimes by cinema on a cleaned HTML page from a Barcelona cinema listing site.",
  "Each showtime element has an id T0, T1…; each heading has an id C0, C1….",
  "The page is about one film: record only the showtimes of the page's film, ignoring other films it mentions.",
  "Put every one of the film's showtimes in exactly one group, under the cinema heading it is listed under. Never skip one or list one twice.",
  "Keep going to the last showtime on the page.",
  "Never invent an id.",
  `Answer only by calling ${TOOL}.`,
].join("\n");

/** What a reply depends on besides the request, for a cache to key on. */
export const READER_SCHEMA = SCHEMA;

/** One request to the model. */
interface ReaderRequest {
  system: string;
  messages: Message[];
}

interface ReaderReply {
  content: unknown[];
  usage: { inputTokens: number; outputTokens: number };
}

export type Converse = (request: ReaderRequest) => Promise<ReaderReply>;

const Reply = z.object({
  content: z.array(z.unknown()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

export function bedrockConverse(client: BedrockRuntimeClient, modelId = READER_MODEL): Converse {
  return async ({ system, messages }) => {
    const response = await client.send(
      new ConverseCommand({
        modelId,
        system: [{ text: system }],
        messages,
        inferenceConfig: { temperature: 0, maxTokens: 10_000 },
        toolConfig: {
          tools: [
            {
              toolSpec: {
                name: TOOL,
                description: "Records the film and which showtimes on the page are its, by cinema",
                inputSchema: { json: SCHEMA },
              },
            },
          ],
          toolChoice: { tool: { name: TOOL } },
        },
      }),
    );
    if (response.stopReason === "max_tokens") throw new Error(`${modelId} hit maxTokens`);
    return Reply.parse({ content: response.output?.message?.content ?? [], usage: response.usage });
  };
}

/** A showtime as the page wrote it, with its date and time read. */
export interface PageShowing {
  cinema: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  time: string;
  /** The other words printed on the showtime, as one label; empty if none. */
  labels: string[];
  booking_url?: string;
}

export interface PageReading {
  title: string;
  imdbId?: string;
  showings: PageShowing[];
  /** What the best reading still got wrong. Failing showings are left out. */
  problems: string[];
  /** Problems the first reading had, before any retry. */
  firstProblems: number;
  usage: { calls: number; inputTokens: number; outputTokens: number };
}

export interface PageChecks {
  /** Whether a cinema name is one the site knows or leaves out on purpose. */
  knownCinema?: (name: string) => boolean;
  /** Whether every showing must carry a link. */
  requireLink?: boolean;
}

/** Decodes the entities a page or a model's copy of it uses, however many times escaped. */
function decode(text: string): string {
  let previous;
  let current = text;
  do {
    previous = current;
    current = current
      .replace(/&amp;/g, "&")
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&quot;/g, '"');
  } while (current !== previous);
  return current;
}

const onPage = (page: string, value: string): boolean =>
  page.includes(value.replace(/\s+/g, " ").trim().toLowerCase());

const Group = z.object({
  cinema: z.string(),
  times: z.union([z.string(), z.array(z.string()).transform((refs) => refs.join(","))]),
});

interface Checked {
  title: string;
  showings: PageShowing[];
  /** Problems that lose showings: worth asking again. */
  problems: string[];
  /** Problems that lose nothing, such as a title not on the page. */
  notes: string[];
}

interface Page {
  /** Decoded, whitespace-collapsed and lowercased, for finding copied values. */
  text: string;
  showtimes: readonly Showtime[];
  headings: readonly string[];
  today: string;
}

const MAX_RANGE = 1000;

/** `"T3-T5,T9"` as `[3, 4, 5, 9]`, keeping as text a part that isn't a reference or a range. */
export function parseRefs(refs: string): (number | string)[] {
  return refs
    .replace(/\s*[-–]\s*/g, "-")
    .split(/[\s,]+/)
    .filter((part) => part !== "")
    .flatMap((part): (number | string)[] => {
      const range = /^T(\d+)(?:\s*-\s*T?(\d+))?$/i.exec(part);
      if (!range) return [part];
      const first = Number(range[1]);
      const last = range[2] === undefined ? first : Number(range[2]);
      if (last < first || last - first > MAX_RANGE) return [part];
      return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
    });
}

/** A showtime's date: from its own attributes, else the nearest text before it that reads as one. */
function dateOf(showtime: Showtime, today: string): string | undefined {
  for (const hint of showtime.dateHints) {
    const date = parseDateText(hint, today);
    if (date !== undefined) return date;
  }
  return undefined;
}

/** Showtimes the reply must use: every timed one, or only linked ones where a showing needs a link. */
const required = (showtime: Showtime, checks: PageChecks): boolean =>
  checks.requireLink ? showtime.linked : showtime.timed;

const MAX_MISSING = 20;

/** One reply's showings, keeping those that pass every check. */
function check(input: unknown, page: Page, checks: PageChecks): Checked {
  const parsed = z
    .object({ title: z.string().default(""), groups: z.array(z.unknown()).default([]) })
    .safeParse(input);
  if (!parsed.success) {
    return { title: "", showings: [], problems: ["the call didn't fit the schema"], notes: [] };
  }
  const problems: string[] = [];
  const showings: PageShowing[] = [];
  const used = new Set<number>();
  for (const item of parsed.data.groups) {
    const group = Group.safeParse(item);
    if (!group.success) {
      problems.push(`malformed group ${JSON.stringify(item)}`);
      continue;
    }
    const ref = group.data.cinema.trim();
    const heading = /^C(\d+)$/i.exec(ref);
    const cinema = heading ? page.headings[Number(heading[1])] : decode(ref);
    const groupIssues =
      cinema === undefined
        ? [`no heading ${ref}`]
        : [
            ...(!heading && cinema !== "" && !onPage(page.text, cinema)
              ? [`"${cinema}" isn't on the page`]
              : []),
            ...(checks.knownCinema && !checks.knownCinema(cinema)
              ? [`unknown cinema "${cinema}"`]
              : []),
          ];
    const where = ref === "" ? "" : `${ref}: `;
    for (const index of parseRefs(group.data.times)) {
      if (typeof index === "string") {
        problems.push(`${where}"${index}" isn't a showtime id`);
        continue;
      }
      const showtime = page.showtimes[index];
      if (showtime === undefined) {
        problems.push(`${where}no showtime T${String(index)}`);
        continue;
      }
      if (used.has(index)) {
        problems.push(`T${String(index)} is listed more than once`);
        continue;
      }
      used.add(index);
      // Where showings need a link, an unlinked showtime (sold out) isn't one.
      if (checks.requireLink && showtime.link === undefined) continue;
      const date = dateOf(showtime, page.today);
      const issues = [...groupIssues, ...(date === undefined ? ["no date for it"] : [])];
      if (issues.length > 0 || cinema === undefined || date === undefined) {
        problems.push(`${where}T${String(index)}: ${issues.join("; ")}`);
        continue;
      }
      showings.push({
        cinema,
        date,
        time: showtime.time,
        labels: showtime.label !== "" ? [showtime.label] : [],
        ...(showtime.link !== undefined && { booking_url: showtime.link }),
      });
    }
  }
  const missing = page.showtimes.flatMap((showtime, index) =>
    required(showtime, checks) && !used.has(index) ? [`T${String(index)}`] : [],
  );
  if (missing.length > 0) {
    const more =
      missing.length > MAX_MISSING ? ` and ${String(missing.length - MAX_MISSING)} more` : "";
    problems.push(
      `not recorded: ${missing.slice(0, MAX_MISSING).join(", ")}${more}; ` +
        "check every cinema on every date through the end of the page",
    );
  }
  const title = decode(parsed.data.title);
  const notes = title && onPage(page.text, title) ? [] : [`the title "${title}" isn't on the page`];
  return { title, showings, problems, notes };
}

type ToolInput = NonNullable<ContentBlock.ToolUseMember["toolUse"]>["input"];

function toolUse(content: readonly unknown[]): { toolUseId: string; input: ToolInput } | undefined {
  for (const block of content) {
    const use = z
      .object({ toolUse: z.object({ toolUseId: z.string(), input: z.custom<ToolInput>() }) })
      .safeParse(block);
    if (use.success) return use.data.toolUse;
  }
  return undefined;
}

const better = (a: Checked, b: Checked | undefined): boolean =>
  !b ||
  a.problems.length < b.problems.length ||
  (a.problems.length === b.problems.length && a.showings.length >= b.showings.length);

/** `today` is the Madrid `YYYY-MM-DD` the page was fetched on. */
export async function readPage(
  converse: Converse,
  html: string,
  today: string,
  checks: PageChecks = {},
): Promise<PageReading> {
  const { text, showtimes, headings } = cleanHtml(html);
  const page: Page = {
    text: decode(text).replace(/\s+/g, " ").toLowerCase(),
    showtimes,
    headings,
    today,
  };
  const messages: Message[] = [{ role: "user", content: [{ text }] }];
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  let best: Checked | undefined;
  let firstProblems: number | undefined;
  for (let round = 0; round < 2; round += 1) {
    const reply = await converse({ system: SYSTEM_PROMPT, messages });
    usage.calls += 1;
    usage.inputTokens += reply.usage.inputTokens;
    usage.outputTokens += reply.usage.outputTokens;
    const use = toolUse(reply.content);
    const reading = check(use?.input, page, checks);
    firstProblems ??= reading.problems.length;
    if (better(reading, best)) best = reading;
    if (reading.problems.length === 0 || !use) break;
    messages.push(
      {
        role: "assistant",
        content: [{ toolUse: { toolUseId: use.toolUseId, name: TOOL, input: use.input } }],
      },
      {
        role: "user",
        content: [
          {
            toolResult: {
              toolUseId: use.toolUseId,
              status: "error",
              content: [
                {
                  text:
                    `These failed checks against the page:\n${reading.problems.slice(0, 40).join("\n")}\n` +
                    `Call ${TOOL} again with the complete, corrected grouping of every one of the film's showtimes.`,
                },
              ],
            },
          },
        ],
      },
    );
  }
  // A site's structured data names the film more reliably than its heading.
  const film = structuredFilm(html);
  return {
    title: film?.title ?? best?.title ?? "",
    ...(film?.imdbId !== undefined && { imdbId: film.imdbId }),
    showings: best?.showings ?? [],
    problems: [...(best?.problems ?? []), ...(film ? [] : (best?.notes ?? []))],
    firstProblems: firstProblems ?? 0,
    usage,
  };
}
