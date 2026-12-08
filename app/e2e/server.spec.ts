// The local server (serve.ts) sends what production does: the security
// headers, compression, and long-cached hashed assets.
import assets from "../render/assets.json" with { type: "json" };
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "../render/csp.ts";
import { expect, test } from "./fixtures.ts";

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "the server answers every browser alike");
});

test("pages carry the production security headers, less the https upgrade", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (name !== "content-security-policy") expect(headers[name], name).toBe(value);
  }
  expect(headers["content-security-policy"]).toBe(
    CONTENT_SECURITY_POLICY.replace(/; upgrade-insecure-requests/, ""),
  );
});

for (const [acceptEncoding, encoding] of [
  ["gzip, deflate, br", "br"],
  ["gzip", "gzip"],
] as const) {
  test(`a page goes ${encoding} to Accept-Encoding: ${acceptEncoding}`, async ({ request }) => {
    const response = await request.get("/", { headers: { "accept-encoding": acceptEncoding } });
    expect(response.headers()["content-encoding"]).toBe(encoding);
    expect(response.headers()["vary"]).toBe("accept-encoding");
    expect(await response.text()).toMatch(/^<!doctype html>/);
  });
}

for (const [kind, url, type] of [
  ["script", assets.script, "text/javascript; charset=utf-8"],
  ["stylesheet", assets.stylesheet, "text/css; charset=utf-8"],
] as const) {
  test(`the hashed ${kind} is served for a year, immutable`, async ({ request }) => {
    const response = await request.get(url);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(type);
    expect(response.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  });
}

test("the error page is built and served", async ({ request }) => {
  const response = await request.get("/errors/5xx.html");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("text/html; charset=utf-8");
  expect(await response.text()).toContain("Something went wrong on our end.");
});

test("an asset that isn't built is a 404", async ({ request }) => {
  expect((await request.get("/assets/main.NOPE.js")).status()).toBe(404);
});

for (const icon of ["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
  test(`${icon} is an image, for GET and HEAD`, async ({ request }) => {
    const get = await request.get(icon);
    expect(get.status()).toBe(200);
    expect(get.headers()["content-type"]).toMatch(/^image\//);
    expect(get.headers()["cache-control"]).toBe("public, max-age=86400");
    expect((await get.body()).length).toBeGreaterThan(0);
    const head = await request.head(icon);
    expect(head.status()).toBe(200);
    expect(head.headers()["content-type"]).toMatch(/^image\//);
  });
}

test("the icons the head links are served", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const links = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
  const href = (rel: string) => {
    const tag = links.find((link) => link.includes(` rel="${rel}"`));
    return tag && /\shref="([^"]+)"/.exec(tag)?.[1];
  };
  for (const [rel, type] of [
    ["icon", "image/svg+xml"],
    ["apple-touch-icon", "image/png"],
  ] as const) {
    const url = href(rel);
    expect(url, `<link rel="${rel}">`).toBeDefined();
    const response = await request.get(url ?? "");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain(type);
  }
});
