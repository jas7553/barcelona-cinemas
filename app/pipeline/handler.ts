/**
 * The refresh Lambda: `runRefresh` against the cache bucket, with the sources' secrets from SSM.
 * `{"source": "schedule"}` is a scheduled run; any other event is a manual one, metered apart.
 */
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { S3Client } from "@aws-sdk/client-s3";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import { runArchive, s3Archive } from "./archive.ts";
import { liveDiagnose } from "./diagnostics.ts";
import { liveFetcher } from "./http.ts";
import { consoleLogger } from "./log.ts";
import { emfMetrics } from "./metrics.ts";
import { bedrockConverse } from "./reader/reader.ts";
import { loadRegistry } from "./registry.ts";
import { runRefresh } from "./run.ts";
import { liveSources, sourceConfigFromEnv } from "./sources.ts";
import { s3Store } from "./store.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** Each secret's variable, and the variable naming the SSM parameter that holds it in Lambda. */
const SECRETS: readonly (readonly [string, string])[] = [
  ["TMDB_API_KEY", "TMDB_SSM_PARAMETER"],
  ["LISTINGS_FEED_URL", "LISTINGS_FEED_SSM_PARAMETER"],
  ["SECONDARY_LISTINGS_URL", "SECONDARY_LISTINGS_SSM_PARAMETER"],
];

/** Parameter name to its decrypted value; a parameter that doesn't exist is left out. */
export type ReadParameters = (names: readonly string[]) => Promise<ReadonlyMap<string, string>>;

/**
 * `env` with each secret that isn't set directly read from the SSM parameter its `*_SSM_PARAMETER`
 * variable names.
 */
export async function resolveSecrets(env: Env, readParameters: ReadParameters): Promise<Env> {
  const wanted = SECRETS.flatMap(([variable, parameterVariable]) => {
    const parameter = env[parameterVariable]?.trim();
    return env[variable]?.trim() || !parameter ? [] : [[variable, parameter] as const];
  });
  if (wanted.length === 0) return env;
  const values = await readParameters(wanted.map(([, parameter]) => parameter));
  return {
    ...env,
    ...Object.fromEntries(wanted.map(([variable, parameter]) => [variable, values.get(parameter)])),
  };
}

const s3 = new S3Client({});
const ssm = new SSMClient({});
// A page read takes 5 to 20 s; the ceiling bounds a hung call. The SDK retries throttling itself.
const bedrock = new BedrockRuntimeClient({ requestHandler: { requestTimeout: 60_000 } });

const readParameters: ReadParameters = async (names) => {
  const { Parameters = [] } = await ssm.send(
    new GetParametersCommand({ Names: [...names], WithDecryption: true }),
  );
  return new Map(
    Parameters.flatMap(({ Name, Value }) =>
      Name === undefined || Value === undefined ? [] : [[Name, Value] as const],
    ),
  );
};

interface LambdaContext {
  awsRequestId: string;
  getRemainingTimeInMillis(): number;
}

function isScheduled(event: unknown): boolean {
  return typeof event === "object" && event !== null && "source" in event
    ? event.source === "schedule"
    : false;
}

export async function handler(event: unknown, context: LambdaContext) {
  const trigger = isScheduled(event) ? "schedule" : "manual";
  const log = consoleLogger({ run_id: context.awsRequestId, trigger });
  const bucket = process.env["CACHE_BUCKET"];
  if (!bucket) throw new Error("CACHE_BUCKET is unset");
  const fetcher = liveFetcher();
  const now = new Date();
  const archiveBucket = process.env["ARCHIVE_BUCKET"];
  return runRefresh({
    store: s3Store(s3, bucket),
    log,
    metrics: emfMetrics({ Trigger: trigger }),
    fetcher,
    now,
    registry: loadRegistry(),
    config: async () => {
      const { config, missing } = sourceConfigFromEnv(
        await resolveSecrets(process.env, readParameters),
      );
      if (missing.length > 0) log.warn("config_missing", { names: missing });
      // `shadow`: the model reads the English feed's and Verdi's pages beside their parsers.
      return process.env["PAGE_READER"] === "shadow"
        ? { ...config, converse: bedrockConverse(bedrock) }
        : config;
    },
    providers: (config) => liveSources.providers.map((build) => build(config)),
    remainingMs: () => context.getRemainingTimeInMillis(),
    diagnose: liveDiagnose(fetcher),
    ...(archiveBucket && {
      archive: {
        start: (config) =>
          runArchive(fetcher, config, { runId: context.awsRequestId, trigger, now }),
        upload: s3Archive(s3, archiveBucket),
      },
    }),
  });
}
