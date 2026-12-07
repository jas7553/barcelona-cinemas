/**
 * The site's security headers. CloudFront's response headers policies in `template.yaml` send them
 * in production, and the local server sends them too; `csp.test.ts` fails if the template drifts.
 */
import { createHash } from "node:crypto";
import { PRE_PAINT_SCRIPT } from "../shared/pre-paint.ts";

/** The CSP source that lets the script run inline, as browsers hash it: its exact text. */
const PRE_PAINT_SCRIPT_HASH = `'sha256-${createHash("sha256").update(PRE_PAINT_SCRIPT).digest("base64")}'`;

/** Only same-origin requests and TMDb's images, and no inline script but the pre-paint one. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' https://image.tmdb.org",
  "manifest-src 'self'",
  "object-src 'none'",
  `script-src 'self' ${PRE_PAINT_SCRIPT_HASH}`,
  "style-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

/** Every security header CloudFront adds, keyed by lowercase header name. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains; preload",
};
