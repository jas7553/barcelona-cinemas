/**
 * Reads a listing page's showtimes with a Bedrock model. The model only copies what the page shows;
 * every value it returns is checked against the page, and the page is asked about once more, naming
 * the problems, when a showing fails a check or fewer showtimes come back than the page shows.
 */
import {
  ConverseCommand,
  type BedrockRuntimeClient,
  type ContentBlock,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";
import { z } from "zod";
import { cleanHtml } from "./clean.ts";
import { pageDates, parseDateText } from "./dates.ts";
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
      description: "The film's showtimes, grouped by cinema and date",
      items: {
        type: "object",
        required: ["cinema", "date", "times"],
        properties: {
          cinema: {
            type: "string",
            description:
              'The name of the cinema the showtimes are listed under, verbatim; "" if the page names none',
          },
          date: {
            type: "string",
            description:
              "The text giving these showtimes' date, verbatim: the showtimes' own date if they carry one (an attribute counts), otherwise the nearest date heading above them",
          },
          times: {
            type: "array",
            items: { type: "string" },
            description:
              'One entry per showtime: its start time, then its link reference if the showtime is a link (href="L12" gives L12), then every other word printed on it (VOSE, Atmos, CASTELLÀ…), all verbatim and space-separated, e.g. "21:20 L12 Atmos"',
          },
        },
      },
    },
  },
};

function systemPrompt(today: string): string {
  return [
    "You copy cinema showtimes off a cleaned HTML page from a Barcelona cinema listing site.",
    `Today is ${today} in Barcelona.`,
    "The page is about one film, named in its main heading: record only that film's showtimes, ignoring other films it mentions.",
    "Record every showtime as its own entry, including a cinema's only showtime on a day. Never merge, summarise or skip.",
    "Keep going to the last date on the page, even where a day has a single showtime.",
    "Copy every value character for character as the page writes it: never translate, reformat, complete or correct.",
    "Never invent a showtime, a name or a link reference.",
    `Answer only by calling ${TOOL}.`,
  ].join("\n");
}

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
                description: "Records the film and every one of its showtimes on the page",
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

const Group = z.object({ cinema: z.string(), date: z.string(), times: z.array(z.string()) });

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
  links: readonly string[];
  /** The links of the page's anchors by the `HH:MM` their text starts with. */
  linksByTime: ReadonlyMap<string, ReadonlySet<string>>;
  dates: ReadonlySet<string>;
  today: string;
}

function linksByTime(text: string, links: readonly string[]): Map<string, Set<string>> {
  const byTime = new Map<string, Set<string>>();
  for (const [, ref = "", hours = "", minutes = ""] of text.matchAll(
    /<a href="L(\d+)"[^>]*>\s*(\d{1,2})[:.h](\d{2})\b/gi,
  )) {
    const url = links[Number(ref)];
    if (url === undefined) continue;
    const time = `${hours.padStart(2, "0")}:${minutes}`;
    byTime.set(time, (byTime.get(time) ?? new Set()).add(url));
  }
  return byTime;
}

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
  let entries = 0;
  for (const item of parsed.data.groups) {
    const group = Group.safeParse(item);
    if (!group.success) {
      problems.push(`malformed group ${JSON.stringify(item)}`);
      continue;
    }
    const cinema = decode(group.data.cinema);
    const dateText = decode(group.data.date);
    const groupIssues = [
      ...(cinema !== "" && !onPage(page.text, cinema) ? [`"${cinema}" isn't on the page`] : []),
      ...(checks.knownCinema && !checks.knownCinema(cinema) ? [`unknown cinema "${cinema}"`] : []),
    ];
    const date = parseDateText(dateText, page.today);
    // A date may be rewritten ("2026-11-29" for "Sun 29 Nov"), as long as the page shows it.
    if (date === undefined) groupIssues.push(`can't read the date "${dateText}"`);
    else if (!onPage(page.text, dateText) && !page.dates.has(date))
      groupIssues.push(`"${dateText}" isn't on the page`);
    for (const entry of group.data.times) {
      const where = [cinema, dateText, `"${entry}"`].filter((part) => part !== "").join(" ");
      const time = /^(\d{1,2})[:.h](\d{2})(?:\s*h\b)?\s*(.*)$/i.exec(decode(entry).trim());
      if (time === null) {
        entries += 1;
        problems.push(`${where}: can't read the time`);
        continue;
      }
      const [, hours = "", minutes = "", rest = ""] = time;
      const hhmm = `${hours.padStart(2, "0")}:${minutes}`;
      const words = rest.split(/\s+/).filter((word) => word !== "");
      const refs = words.filter((word) => /^L\d+$/.test(word));
      const anchored = [...(page.linksByTime.get(hhmm) ?? [])];
      // Where every showtime is a link, a time no link starts with isn't a showing (a special
      // session announced in the synopsis); it isn't counted, so it can't stand in for one missed.
      if (checks.requireLink && refs.length === 0 && anchored.length === 0) continue;
      entries += 1;
      const labels = words.filter((word) => !/^L\d+$/.test(word));
      const issues = [
        ...groupIssues,
        ...[`${hours}:${minutes}`, ...labels]
          .filter(
            (value) => !onPage(page.text, value) && !onPage(page.text, value.replace(":", ".")),
          )
          .map((value) => `"${value}" isn't on the page`),
      ];
      // A reference the page doesn't have is dropped, keeping the showing, unless a link is required.
      // The model sometimes leaves out a reference; the one link starting with its time stands in.
      const url =
        refs.length === 1
          ? page.links[Number(refs[0]?.slice(1))]
          : checks.requireLink && refs.length === 0 && anchored.length === 1
            ? anchored[0]
            : undefined;
      if (refs.length > 0 && url === undefined) {
        problems.push(`${where}: no such link reference; link dropped`);
      }
      if (checks.requireLink && url === undefined) issues.push("no link reference");
      if (issues.length > 0 || date === undefined) {
        problems.push(`${where}: ${issues.join("; ")}`);
        continue;
      }
      showings.push({
        cinema,
        date,
        time: hhmm,
        labels: labels.length > 0 ? [labels.join(" ")] : [],
        ...(url !== undefined && { booking_url: url }),
      });
    }
  }
  // Elements whose text starts with a time are, on a listing page, nearly always its showtimes.
  // Where showings need a link, only linked ones count: a sold-out showing shows its time unlinked.
  const shown = (
    page.text.match(
      checks.requireLink
        ? /<a href="l\d+"[^>]*>\s*\d{1,2}[:.h]\d{2}\b/g
        : />\s*\d{1,2}[:.]\d{2}\b/g,
    ) ?? []
  ).length;
  if (entries < shown) {
    problems.push(
      `the page shows ${String(shown)} times but ${String(entries)} were recorded: ` +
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
  const { text, links } = cleanHtml(html);
  const searchable = decode(text).replace(/\s+/g, " ").toLowerCase();
  const page: Page = {
    text: searchable,
    links,
    linksByTime: linksByTime(text, links),
    dates: pageDates(searchable, today),
    today,
  };
  const system = systemPrompt(today);
  const messages: Message[] = [{ role: "user", content: [{ text }] }];
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  let best: Checked | undefined;
  let firstProblems: number | undefined;
  for (let round = 0; round < 2; round += 1) {
    const reply = await converse({ system, messages });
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
                    `These entries failed checks against the page:\n${reading.problems.slice(0, 40).join("\n")}\n` +
                    `Call ${TOOL} again with the complete, corrected list of every showtime, copying values verbatim.`,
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
