import { expect, it } from "vitest";
import { emfMetrics, METRICS_NAMESPACE } from "./metrics.ts";

it("writes the run's metrics as one Embedded Metric Format line, summed per name", () => {
  const lines: string[] = [];
  const metrics = emfMetrics(
    { Trigger: "schedule" },
    { write: (line) => lines.push(line), now: () => new Date("2026-11-24T05:00:00Z") },
  );
  metrics.add("ProviderDegraded", 1);
  metrics.add("ProviderDegraded", 1);
  metrics.add("RefreshDurationMs", 61_000);
  metrics.add("CinemasEmptied", 0);
  metrics.flush();
  metrics.flush();

  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0] ?? "")).toEqual({
    _aws: {
      Timestamp: Date.parse("2026-11-24T05:00:00Z"),
      CloudWatchMetrics: [
        {
          Namespace: METRICS_NAMESPACE,
          Dimensions: [["Trigger"]],
          Metrics: [
            { Name: "ProviderDegraded", Unit: "Count" },
            { Name: "RefreshDurationMs", Unit: "Milliseconds" },
            { Name: "CinemasEmptied", Unit: "Count" },
          ],
        },
      ],
    },
    Trigger: "schedule",
    ProviderDegraded: 2,
    RefreshDurationMs: 61_000,
    CinemasEmptied: 0,
  });
});
