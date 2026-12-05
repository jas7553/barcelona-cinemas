/**
 * Asks a Bedrock model to copy a page's showings verbatim, checks every value it returns against
 * the page, and asks once more, naming the problems, when any fails.
 */
import {
  ConverseCommand,
  type BedrockRuntimeClient,
  type ContentBlock,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { CleanPage } from "./clean.ts";
import { pageDates, parseDateText } from "./dates.ts";

export const MODELS = {
  micro: { id: "eu.amazon.nova-micro-v1:0", inPerM: 0.046, outPerM: 0.184 },
  lite: { id: "eu.amazon.nova-lite-v1:0", inPerM: 0.078, outPerM: 0.312 },
  nova2lite: { id: "global.amazon.nova-2-lite-v1:0", inPerM: 0.39, outPerM: 3.27 },
} as const;
export type ModelName = keyof typeof MODELS;

const CACHE = ".cache/llm-parse";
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

const Group = z.object({
  cinema: z.string(),
  date: z.string(),
  times: z.array(z.string()),
});

/** A showing as the page wrote it, with its date and time read. */
export interface PageShowing {
  cinema: string;
  date: string;
  time: string;
  labels: string[];
  booking_url?: string;
}

export interface PageReading {
  title: string;
  showings: PageShowing[];
  /** Problems left after the last attempt; their showings are left out. */
  problems: string[];
  /** Problems the first attempt had, before any retry. */
  firstProblems: number;
  attempts: { model: ModelName; inputTokens: number; outputTokens: number }[];
}

export interface PageChecks {
  /** Whether a cinema name is one the site knows or leaves out on purpose. */
  knownCinema?: (name: string) => boolean;
  /** Whether every showing must carry a booking link. */
  requireLink?: boolean;
}

/** The page as the model sees it, decoded enough that copied values can be found in it. */
function searchable(text: string): string {
  return decode(text).replace(/\s+/g, " ").toLowerCase();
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

interface Checked {
  title: string;
  showings: PageShowing[];
  problems: string[];
}

/** Reads one tool call's showings, keeping those that pass every check. */
function check(
  input: unknown,
  page: string,
  links: readonly string[],
  dates: ReadonlySet<string>,
  today: string,
  checks: PageChecks,
): Checked {
  const problems: string[] = [];
  const parsed = z
    .object({ title: z.string().default(""), groups: z.array(z.unknown()).default([]) })
    .safeParse(input);
  if (!parsed.success)
    return { title: "", showings: [], problems: ["the call didn't fit the schema"] };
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
      ...(cinema !== "" && !onPage(page, cinema) ? [`"${cinema}" isn't on the page`] : []),
      ...(checks.knownCinema && !checks.knownCinema(cinema) ? [`unknown cinema "${cinema}"`] : []),
    ];
    const date = parseDateText(dateText, today);
    // A date may be rewritten ("2026-11-29" for "Sun 29 Nov"), as long as the page shows it.
    if (date === undefined) groupIssues.push(`can't read the date "${dateText}"`);
    else if (!onPage(page, dateText) && !dates.has(date))
      groupIssues.push(`"${dateText}" isn't on the page`);
    for (const entry of group.data.times) {
      entries += 1;
      const where = `${cinema} ${dateText} "${entry}"`;
      const time = /^(\d{1,2})[:.h](\d{2})(?:\s*h\b)?\s*(.*)$/i.exec(decode(entry).trim());
      if (time === null) {
        problems.push(`${where}: can't read the time`);
        continue;
      }
      const words = (time[3] ?? "").split(/\s+/).filter((word) => word !== "");
      const refs = words.filter((word) => /^L\d+$/.test(word));
      const labels = words.filter((word) => !/^L\d+$/.test(word));
      const issues = [
        ...groupIssues,
        ...[`${time[1] ?? ""}:${time[2] ?? ""}`, ...labels]
          .filter((value) => !onPage(page, value) && !onPage(page, value.replace(":", ".")))
          .map((value) => `"${value}" isn't on the page`),
      ];
      // A reference the page doesn't have is dropped, keeping the showing, unless a link is required.
      const url = refs.length === 1 ? links[Number(refs[0]?.slice(1))] : undefined;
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
        time: `${(time[1] ?? "").padStart(2, "0")}:${time[2] ?? ""}`,
        labels: labels.length > 0 ? [labels.join(" ")] : [],
        ...(url !== undefined && { booking_url: url }),
      });
    }
  }
  // Elements whose text starts with a time are, on a listing page, nearly always its showtimes.
  const shown = (page.match(/>\s*\d{1,2}[:.]\d{2}\b/g) ?? []).length;
  if (entries < shown) {
    problems.push(
      `the page shows ${String(shown)} times but ${String(entries)} were recorded: ` +
        "check every cinema on every date through the end of the page",
    );
  }
  const title = decode(parsed.data.title);
  if (!title || !onPage(page, title)) problems.push(`the title "${title}" isn't on the page`);
  return { title, showings, problems };
}

const costsShowings = (problem: string): boolean => !problem.startsWith("the title ");

const Cached = z.object({
  content: z.array(z.unknown()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

async function converse(
  client: BedrockRuntimeClient,
  model: ModelName,
  system: string,
  messages: Message[],
): Promise<z.infer<typeof Cached>> {
  const id = MODELS[model].id;
  const key = createHash("sha256").update(JSON.stringify([id, system, SCHEMA, messages]));
  const file = join(CACHE, `${key.digest("hex").slice(0, 32)}.json`);
  if (existsSync(file)) return Cached.parse(JSON.parse(readFileSync(file, "utf8")));
  const response = await client.send(
    new ConverseCommand({
      modelId: id,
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
  if (response.stopReason === "max_tokens") throw new Error(`${model} hit maxTokens`);
  const result = Cached.parse({
    content: response.output?.message?.content ?? [],
    usage: response.usage,
  });
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify(result));
  return result;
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

/** Each model in turn, each with one retry, until a reading passes every check. */
export async function readPage(
  client: BedrockRuntimeClient,
  models: readonly ModelName[],
  { text: page, links }: CleanPage,
  today: string,
  checks: PageChecks,
): Promise<PageReading> {
  const system = systemPrompt(today);
  const text = searchable(page);
  const dates = pageDates(text, today);
  const attempts: PageReading["attempts"] = [];
  let best: Checked | undefined;
  let firstProblems: number | undefined;
  for (const model of models) {
    const messages: Message[] = [{ role: "user", content: [{ text: page }] }];
    for (let round = 0; round < 2; round += 1) {
      const reply = await converse(client, model, system, messages);
      attempts.push({ model, ...reply.usage });
      const use = toolUse(reply.content);
      const reading = check(use?.input, text, links, dates, today, checks);
      firstProblems ??= reading.problems.length;
      if (
        !best ||
        reading.problems.length < best.problems.length ||
        (reading.problems.length === best.problems.length &&
          reading.showings.length >= best.showings.length)
      ) {
        best = reading;
      }
      // A wrong title loses no showings, and asking again rarely fixes it.
      if (!reading.problems.some(costsShowings) || !use) break;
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
    if (best && !best.problems.some(costsShowings)) break;
  }
  return {
    title: best?.title ?? "",
    showings: best?.showings ?? [],
    problems: best?.problems ?? [],
    firstProblems: firstProblems ?? 0,
    attempts,
  };
}
