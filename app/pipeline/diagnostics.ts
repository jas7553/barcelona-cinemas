/**
 * What tells an upstream host blocking the Lambda's IP from one that's down: the address the
 * refresh's requests leave from, and the addresses the failing hosts resolve to.
 */
import { lookup } from "node:dns/promises";
import type { Fetcher } from "./http.ts";

/** Run by AWS, so asking it reveals nothing to a third party. */
const EGRESS_IP_URL = "https://checkip.amazonaws.com";
const TIMEOUT_MS = 3_000;

interface UpstreamDiagnostics {
  /** Absent when the echo service didn't answer. */
  egress_ip?: string;
  /** Host to its addresses; empty when it didn't resolve. */
  host_ips: Record<string, string[]>;
}

export type Diagnose = (hosts: readonly string[]) => Promise<UpstreamDiagnostics>;

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(resolve, TIMEOUT_MS, fallback).unref()),
  ]);
}

async function egressIp(fetcher: Fetcher): Promise<string | undefined> {
  try {
    const response = await fetcher.get(EGRESS_IP_URL, { timeoutMs: TIMEOUT_MS });
    const ip = response.text.trim();
    return response.status === 200 && /^[\d.:a-f]+$/i.test(ip) ? ip : undefined;
  } catch {
    return undefined;
  }
}

async function addresses(host: string): Promise<string[]> {
  const found = await lookup(host, { all: true });
  return [...new Set(found.map(({ address }) => address))].sort();
}

export function liveDiagnose(fetcher: Fetcher): Diagnose {
  return async (hosts) => {
    const [egress_ip, resolved] = await Promise.all([
      egressIp(fetcher),
      Promise.all(hosts.map((host) => withTimeout(addresses(host), []))),
    ]);
    return {
      ...(egress_ip !== undefined && { egress_ip }),
      host_ips: Object.fromEntries(hosts.map((host, i) => [host, resolved[i] ?? []])),
    };
  };
}
