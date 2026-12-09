/**
 * The run's archive, kept as a private corpus for scoring the model reader: the providers' requests
 * as a recording (TMDb's aside), the model's readings of each page with every reply, and the films
 * each provider returned. One gzipped JSON bundle per run, `{ files }`, which `unpackBundle` turns
 * into a recording directory that `replayFetcher` and `readReplayCase` load unchanged.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { madridWallClock } from "../shared/madrid.ts";
import type { Fetcher } from "./http.ts";
import { recordingFetcher } from "./recordings.ts";
import { replayCase, secretStandIns, type SourceConfig } from "./sources.ts";
import type { ArchivedPage, ArchiveSink, ScrapedFilm } from "./types.ts";

export interface RunArchive {
  /** The providers' fetcher: every response it gets is kept. */
  fetcher: Fetcher;
  sink: ArchiveSink;
  /** The films each provider returned this run, by provider name. */
  films(byProvider: Readonly<Record<string, readonly ScrapedFilm[]>>): void;
  /** The bundle and its key. Throws if any of it still holds a secret. */
  bundle(): { key: string; body: Uint8Array; pages: number };
}

export interface ArchiveRun {
  runId: string;
  trigger: string;
  now: Date;
}

/** `runs/<Madrid date>/<HHMM>-<run id>.json.gz`. */
function bundleKey({ runId, now }: ArchiveRun): string {
  const { date, time } = madridWallClock(now);
  return `runs/${date}/${time.replace(":", "")}-${runId}.json.gz`;
}

/** Secret URLs in `config` are stored as their stand-ins, as `npm run record` stores them. */
export function runArchive(inner: Fetcher, config: SourceConfig, run: ArchiveRun): RunArchive {
  const secrets = secretStandIns(config);
  const recorder = recordingFetcher(inner, secrets);
  const pages: ArchivedPage[] = [];
  let films: Readonly<Record<string, readonly ScrapedFilm[]>> = {};
  return {
    fetcher: recorder.fetcher,
    sink: {
      page(entry) {
        pages.push(entry);
      },
    },
    films(byProvider) {
      films = byProvider;
    },
    bundle() {
      const files = recorder.files({
        "case.json": replayCase(recorder, secrets, run.now),
        "run.json": { run_id: run.runId, trigger: run.trigger, pages, films },
      });
      const body = gzipSync(JSON.stringify({ files: Object.fromEntries(files) }));
      return { key: bundleKey(run), body, pages: pages.length };
    },
  };
}

const Bundle = z.object({ files: z.record(z.string(), z.string()) });

/** Writes a bundle's files to `dir`: a recording, with `run.json` beside it. */
export function unpackBundle(body: Uint8Array, dir: string): void {
  const { files } = Bundle.parse(JSON.parse(gunzipSync(body).toString("utf8")));
  for (const name of Object.keys(files)) {
    if (basename(name) !== name || name === "." || name === "..") {
      throw new Error(`bundle file ${name} isn't a plain file name`);
    }
  }
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
}

export type UploadArchive = (key: string, body: Uint8Array, signal: AbortSignal) => Promise<void>;

export function s3Archive(client: Pick<S3Client, "send">, bucket: string): UploadArchive {
  return async (key, body, signal) => {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: "application/gzip",
      }),
      { abortSignal: signal },
    );
  };
}
