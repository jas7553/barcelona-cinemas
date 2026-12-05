/**
 * CloudWatch metrics as Embedded Metric Format log lines: CloudWatch Logs turns them into metrics,
 * with no SDK call. Every metric name is a billed custom metric, so the refresh keeps to a few.
 */
export const METRICS_NAMESPACE = "BarcelonaThisWeek";

export type MetricName =
  | "RefreshSuccess"
  | "RefreshFailure"
  | "RefreshDurationMs"
  | "FilmsPublished"
  | "ShowingsPublished"
  | "UnmatchedFilms"
  | "ProviderDegraded"
  | "ProviderPartialFailure"
  | "CinemasEmptied"
  | "TmdbIdChanged"
  | "ReaderPagesRead"
  | "ReaderPagesRetried"
  | "ReaderPagesUnresolved"
  | "ReaderInputTokens"
  | "ReaderOutputTokens"
  | "ReaderShadowDifferences";

export interface Metrics {
  /** Adds to the metric's value for this run. */
  add(name: MetricName, value: number): void;
  /** Writes every metric added so far as one EMF line, and starts over. */
  flush(): void;
}

/** `dimensions` go on every metric, e.g. `{ Trigger: "schedule" }`. */
export function emfMetrics(
  dimensions: Readonly<Record<string, string>>,
  {
    write = (line: string) => {
      console.log(line);
    },
    now = () => new Date(),
  }: { write?: (line: string) => void; now?: () => Date } = {},
): Metrics {
  let values = new Map<MetricName, number>();
  return {
    add(name, value) {
      values.set(name, (values.get(name) ?? 0) + value);
    },
    flush() {
      if (values.size === 0) return;
      const names = [...values.keys()];
      write(
        JSON.stringify({
          _aws: {
            Timestamp: now().getTime(),
            CloudWatchMetrics: [
              {
                Namespace: METRICS_NAMESPACE,
                Dimensions: [Object.keys(dimensions)],
                Metrics: names.map((name) => ({
                  Name: name,
                  Unit: name.endsWith("Ms") ? "Milliseconds" : "Count",
                })),
              },
            ],
          },
          ...dimensions,
          ...Object.fromEntries(values),
        }),
      );
      values = new Map();
    },
  };
}
