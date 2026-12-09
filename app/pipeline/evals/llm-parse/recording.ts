/**
 * Where the eval's recordings come from: a recording directory, or a run archive bundle (one
 * gzipped JSON per refresh, #269), local or `s3://bucket/key`. A bundle is unpacked to a temporary
 * directory, so the providers replay it like any recording.
 */
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { z } from "zod";

/** The hand-made recordings; untracked, so a fresh worktree has none until they're copied in. */
export const RECORDED = "app/pipeline/fixtures/recorded";

/** Every `full-*` recording in `RECORDED`, oldest first. */
export function localRecordings(root = RECORDED): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => name.startsWith("full-"))
    .sort()
    .map((name) => join(root, name));
}

/** The recording's files by name, `manifest.json`, `case.json` and `run.json` among them. */
const Bundle = z.object({
  files: z.record(
    z
      .string()
      .regex(/^[\w.-]+$/, "a bundle's file names have no directories")
      .refine((name) => name !== "." && name !== "..", "a bundle's file names have no directories"),
    z.string(),
  ),
});

/** Writes a bundle's recording to a new directory and returns it. */
export function unpackBundle(bytes: Uint8Array, name: string): string {
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = (gzipped ? gunzipSync(bytes) : Buffer.from(bytes)).toString("utf8");
  const { files } = Bundle.parse(JSON.parse(text));
  const dir = join(mkdtempSync(join(tmpdir(), "llm-parse-")), basename(name).replace(/\..*$/, ""));
  mkdirSync(dir);
  for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, file), body);
  return dir;
}

async function s3Bytes(uri: string): Promise<Uint8Array> {
  const match = /^s3:\/\/([^/]+)\/(.+)$/.exec(uri);
  if (match === null) throw new Error(`not an s3://bucket/key URI: ${uri}`);
  const [, Bucket, Key] = match;
  const s3 = new S3Client({ region: process.env["AWS_REGION"] ?? "eu-central-1" });
  const { Body } = await s3.send(new GetObjectCommand({ Bucket, Key }));
  if (Body === undefined) throw new Error(`${uri} is empty`);
  return Body.transformToByteArray();
}

/** A recording directory for `spec`: a directory, a bundle file or an S3 bundle. */
export async function recordingDir(spec: string): Promise<string> {
  if (spec.startsWith("s3://")) return unpackBundle(await s3Bytes(spec), spec);
  if (!existsSync(spec)) throw new Error(`no recording at ${spec}`);
  return existsSync(join(spec, "manifest.json")) ? spec : unpackBundle(readFileSync(spec), spec);
}
