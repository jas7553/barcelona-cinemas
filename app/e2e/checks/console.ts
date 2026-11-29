import type { Page } from "@playwright/test";

export interface ConsoleWatch {
  /** Throws if the console logged an error or a script threw. */
  check(): void;
}

/**
 * Records console errors and uncaught exceptions from now on. Warnings pass, and so does the
 * browser's "Failed to load resource" for the page itself, which a 404 page is meant to answer
 * (a failed subresource is the network check's).
 */
export function watchConsole(page: Page): ConsoleWatch {
  const errors: { text: string; url: string; line: number }[] = [];
  const documents = new Set<string>();
  page.on("response", (response) => {
    if (response.request().isNavigationRequest()) documents.add(response.url());
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const { url, lineNumber } = message.location();
    errors.push({ text: message.text(), url, line: lineNumber });
  });
  page.on("pageerror", (error) => {
    errors.push({ text: `uncaught: ${error.message}`, url: "", line: 0 });
  });
  return {
    check() {
      const real = errors
        .filter((e) => !(e.text.startsWith("Failed to load resource") && documents.has(e.url)))
        .map((e) => `${e.text} (${e.url}:${e.line})`);
      if (real.length > 0) throw new Error(`console errors:\n  ${real.join("\n  ")}`);
    },
  };
}
