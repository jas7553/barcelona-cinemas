import { describe, expect, it, vi } from "vitest";
import { resolveSecrets, type ReadParameters } from "./handler.ts";

const parameters = (values: Record<string, string>) =>
  vi.fn<ReadParameters>((names) =>
    Promise.resolve(
      new Map(names.flatMap((name) => (name in values ? [[name, values[name] ?? ""]] : []))),
    ),
  );

describe("resolveSecrets", () => {
  it("reads each secret from the SSM parameter its variable names", async () => {
    const read = parameters({ "/p/tmdb": "key", "/p/feed": "https://feed.test/" });
    const env = await resolveSecrets(
      {
        TMDB_SSM_PARAMETER: "/p/tmdb",
        LISTINGS_FEED_SSM_PARAMETER: "/p/feed",
        SECONDARY_LISTINGS_SSM_PARAMETER: "/p/secondary",
      },
      read,
    );
    expect(read).toHaveBeenCalledOnce();
    expect(env).toMatchObject({ TMDB_API_KEY: "key", LISTINGS_FEED_URL: "https://feed.test/" });
    // A parameter that doesn't exist leaves its secret unset.
    expect(env["SECONDARY_LISTINGS_URL"]).toBeUndefined();
  });

  it("keeps a secret set directly, and asks SSM for nothing when every secret is", async () => {
    const read = parameters({ "/p/tmdb": "from-ssm" });
    const env = await resolveSecrets(
      { TMDB_API_KEY: "local", TMDB_SSM_PARAMETER: "/p/tmdb" },
      read,
    );
    expect(env["TMDB_API_KEY"]).toBe("local");
    expect(read).not.toHaveBeenCalled();
  });
});
