/**
 * The site on your machine, as production serves it: pages through the renderer's core, assets and
 * the error page from dist/site/ (run `npm run build` first; `npm run serve` does), with the
 * production security headers and compression.
 *
 *   npm run serve -- [--doc <listings.json>] [--state default|all-stale] [--now <ISO-8601>|late-night]
 *
 * The document is the fixture at the current time unless `--doc` names one (say, from
 * `npm run refresh:local -- --out`). `--now` stops the clock there, for the fixture and the pages
 * alike (`late-night`: the fixture's LATE_NIGHT_NOW). Port: E2E_PORT, else PORT, else 3000.
 */
import { readFile } from "node:fs/promises";
import { type ServerResponse, createServer } from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";
import { FIXTURE_STATES, LATE_NIGHT_NOW, buildFixture } from "../fixture/build.ts";
import { ROOT_DIR, ROOT_FILES, SITE_DIR } from "../render/assets-build.ts";
import { type EncodedResponse, encode } from "../render/compress.ts";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "../render/csp.ts";
import { createDocumentLoader } from "../render/document.ts";
import { type RenderResponse, respond } from "../render/respond.ts";

const { values } = parseArgs({
  options: { doc: { type: "string" }, state: { type: "string" }, now: { type: "string" } },
});
const state = FIXTURE_STATES.find((s) => s === (values.state ?? "default"));
const fixedNow =
  values.now === undefined
    ? undefined
    : values.now === "late-night"
      ? LATE_NIGHT_NOW
      : new Date(values.now);
if (
  state === undefined ||
  (values.doc !== undefined && values.state !== undefined) ||
  (fixedNow !== undefined && Number.isNaN(fixedNow.getTime()))
) {
  console.error(
    "usage: npm run serve -- [--doc <listings.json> | --state default|all-stale] [--now <ISO-8601>|late-night]",
  );
  process.exit(1);
}
const docFile = values.doc;
const clock = (): Date => fixedNow ?? new Date();

const port = Number(process.env["E2E_PORT"] ?? process.env["PORT"] ?? 3000);
if (!Number.isInteger(port) || port <= 0) throw new Error(`not a port number: ${port}`);

/** Over plain http, the upgrade would send Safari's asset requests to https://127.0.0.1. */
const HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS,
  "content-security-policy": CONTENT_SECURITY_POLICY.split("; ")
    .filter((directive) => directive !== "upgrade-insecure-requests")
    .join("; "),
};

/** As deployed: hashed assets forever, the unhashed icons a day, the error page never. */
const IMMUTABLE = "public, max-age=31536000, immutable";
const ROOT = "public, max-age=86400";
const NOT_STORED = "no-store";

const HTML = "text/html; charset=utf-8";
const TYPES: Readonly<Record<string, string>> = {
  ".html": HTML,
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
/** Sent as they are: compressing them gains nothing, and they aren't text. */
const BINARY = new Set([".png", ".ico", ".woff2"]);

const loader = createDocumentLoader({
  read: async () => ({
    text:
      docFile === undefined
        ? JSON.stringify(buildFixture(clock(), state))
        : await readFile(docFile, "utf8"),
  }),
  now: () => new Date(),
});

/**
 * A file under dist/site/assets/ or dist/site/errors/, or one of `ROOT_FILES`; undefined for any
 * other path.
 */
async function staticFile(urlPath: string): Promise<EncodedResponse | RenderResponse | undefined> {
  const name = urlPath.slice(1);
  if (Object.hasOwn(ROOT_FILES, name)) {
    const body = await readFile(path.join(ROOT_DIR, name));
    const headers = { "content-type": TYPES[path.extname(name)] ?? "", "cache-control": ROOT };
    return { status: 200, headers, body, encoded: false };
  }
  const match = /^\/(assets|errors)\/([\w.-]+)$/.exec(urlPath);
  const type = match && TYPES[path.extname(urlPath)];
  if (!match || !type) return undefined;
  const body = await readFile(path.join(SITE_DIR, urlPath)).catch(() => undefined);
  const cacheControl = match[1] === "assets" ? IMMUTABLE : NOT_STORED;
  if (body !== undefined && BINARY.has(path.extname(urlPath))) {
    const headers = { "content-type": type, "cache-control": cacheControl };
    return { status: 200, headers, body, encoded: false };
  }
  return body === undefined
    ? { status: 404, headers: { "content-type": "text/plain; charset=utf-8" }, body: "Not found\n" }
    : {
        status: 200,
        headers: { "content-type": type, "cache-control": cacheControl },
        body: body.toString("utf8"),
      };
}

function send(res: ServerResponse, method: string, response: EncodedResponse): void {
  res.writeHead(response.status, { ...HEADERS, ...response.headers });
  res.end(method === "HEAD" ? undefined : response.body);
}

createServer((req, res) => {
  const method = req.method ?? "GET";
  const [urlPath = "/", rawQuery = ""] = (req.url ?? "/").split(/\?(.*)/s);
  const acceptEncoding = req.headers["accept-encoding"];
  void (async () => {
    try {
      const file = await staticFile(urlPath);
      const response =
        file ?? respond({ method, path: urlPath, rawQuery }, clock(), await loader.get());
      send(res, method, "encoded" in response ? response : encode(response, acceptEncoding));
    } catch (error) {
      // CloudFront shows the static error page when the renderer fails.
      console.error(error);
      const body = await readFile(path.join(SITE_DIR, "errors/5xx.html"), "utf8").catch(
        () => "Something went wrong\n",
      );
      const headers = { "content-type": HTML, "cache-control": NOT_STORED };
      send(res, method, encode({ status: 500, headers, body }, acceptEncoding));
    }
  })();
}).listen(port, "127.0.0.1", () => {
  console.log(`renderer on http://127.0.0.1:${port}`);
});
