import { execFileSync } from "node:child_process";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { MADRID_TZ } from "../shared/madrid.ts";

/**
 * The port in `name`, or a free one. Workers load this file again, so the pick
 * goes back into the environment they inherit.
 */
function port(
  name: "E2E_PORT" | "E2E_STUB_PORT" | "E2E_LATE_NIGHT_PORT" | "E2E_ALL_STALE_PORT",
): number {
  const fromEnv = process.env[name];
  const chosen =
    fromEnv ??
    execFileSync(
      process.execPath,
      [
        "-e",
        "const s = require('node:net').createServer().listen(0, '127.0.0.1', () => { console.log(s.address().port); s.close(); });",
      ],
      { encoding: "utf8" },
    ).trim();
  process.env[name] = chosen;
  return Number(chosen);
}

const PORT = port("E2E_PORT");
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STUB_PORT = port("E2E_STUB_PORT");
const LATE_NIGHT_PORT = port("E2E_LATE_NIGHT_PORT");
const ALL_STALE_PORT = port("E2E_ALL_STALE_PORT");
/** The same site with its clock stopped, or its data stale (pages.ts: `server`). */
const SERVE = "npx tsx --tsconfig app/render/tsconfig.json app/e2e/serve.ts";
const CI = Boolean(process.env["CI"]);

/** iPhone geometry on full Chromium: the headless shell never restores from bfcache. */
const chromium = { ...devices["iPhone 13"], browserName: "chromium", channel: "chromium" } as const;

export default defineConfig({
  testDir: ".",
  fullyParallel: true,
  ...(CI ? { workers: 2 } : {}),
  forbidOnly: CI,
  retries: CI ? 2 : 0,
  // A retry still records a trace, but a pass on retry fails the run, so a
  // flaky layout regression can't go green.
  failOnFlakyTests: CI,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"]],

  use: {
    baseURL: BASE_URL,
    timezoneId: MADRID_TZ,
    trace: "on-first-retry",
  },

  projects: [
    {
      name: "chromium",
      testIgnore: ["cls.spec.ts", "scroll.spec.ts"],
      use: {
        ...chromium,
        // Playwright turns bfcache off by default; Back has to really restore.
        launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
      },
    },
    {
      // Back here is a real reload, so its layout shifts are counted.
      name: "chromium-no-bfcache",
      testMatch: "cls.spec.ts",
      use: chromium,
    },
    {
      // Safari's engine. It reports no layout shifts (scroll.spec.ts stands in for
      // cls.spec.ts), and Playwright's WebKit never restores from bfcache.
      name: "webkit",
      testIgnore: ["cls.spec.ts", "bfcache.spec.ts"],
      grep: /@webkit/,
      use: devices["iPhone 13"],
    },
  ],

  webServer: [
    {
      // Builds the assets, then serves the fixture through the renderer.
      command: "npm run serve",
      cwd: path.join(import.meta.dirname, "../.."),
      url: BASE_URL,
      env: { E2E_PORT: String(PORT) },
      reuseExistingServer: false,
      stdout: "ignore",
    },
    {
      // Assets are read per request, so these need no build of their own.
      command: `${SERVE} --now late-night`,
      cwd: path.join(import.meta.dirname, "../.."),
      url: `http://127.0.0.1:${LATE_NIGHT_PORT}`,
      env: { E2E_PORT: String(LATE_NIGHT_PORT) },
      reuseExistingServer: false,
      stdout: "ignore",
    },
    {
      command: `${SERVE} --state all-stale`,
      cwd: path.join(import.meta.dirname, "../.."),
      url: `http://127.0.0.1:${ALL_STALE_PORT}`,
      env: { E2E_PORT: String(ALL_STALE_PORT) },
      reuseExistingServer: false,
      stdout: "ignore",
    },
    {
      command: "npx tsx stub-server.ts",
      url: `http://127.0.0.1:${STUB_PORT}`,
      env: { E2E_STUB_PORT: String(STUB_PORT) },
      reuseExistingServer: false,
      stdout: "ignore",
    },
  ],
});
