// Serves the built static/ directory the way production does, for e2e:
// - request paths resolve to bucket keys through the CloudFront Function's
//   mapping (redirectFor, objectKeyFor), and a missing key gets 404.html with a 404;
// - every response carries the site's CSP, so a blocked inline script or
//   style attribute fails here;
// - nothing is no-store, so pages stay bfcache-eligible.
//
//   node e2e/serve.mjs [port]

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { objectKeyFor, redirectFor } from "../scripts/site-constants.mjs";
import { cspScriptHashes } from "../scripts/template.mjs";

const ROOT = path.resolve("static");
const PORT = Number(process.argv[2] ?? 5180);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".webmanifest": "application/manifest+json",
};

// The CSP this site last deployed with (template.yaml now carries the new
// site's), less upgrade-insecure-requests, which would push http://localhost
// asset loads to https.
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' data: https:",
  "manifest-src 'self'",
  "object-src 'none'",
  `script-src 'self' ${Object.values(cspScriptHashes()).join(" ")}`,
  "style-src 'self'",
].join("; ");

http
  .createServer((req, res) => {
    const uri = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const location = redirectFor(uri, Date.now());
    if (location) {
      res.writeHead(301, { Location: location }).end();
      return;
    }
    const key = objectKeyFor(uri);
    let file = path.join(ROOT, key);
    let status = 200;
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      file = path.join(ROOT, "404.html");
      status = 404;
    }
    res.writeHead(status, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "Content-Security-Policy": CSP,
      "Cache-Control": key.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    fs.createReadStream(file).pipe(res);
  })
  .listen(PORT, () => console.log(`[e2e] serving static/ on http://localhost:${PORT}`));
