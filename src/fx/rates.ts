import { UserError } from "../lib/errors.js";

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface FxQuote {
  /** VND per 1 unit of the currency. */
  rate: number;
  source: string;
}

export type RateToVnd = (currency: string, date: string) => Promise<FxQuote>;

interface Source {
  name: string;
  url: string;
  pick: (json: unknown) => unknown;
}

function sources(cur: string, date: string): Source[] {
  const c = cur.toLowerCase();
  const pickDaily = (json: unknown) => (json as Record<string, Record<string, unknown>>)?.[c]?.vnd;
  return [
    {
      name: `fawazahmed0 ${date}`,
      url: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/${c}.min.json`,
      pick: pickDaily,
    },
    {
      name: `fawazahmed0 ${date}`,
      url: `https://${date}.currency-api.pages.dev/v1/currencies/${c}.min.json`,
      pick: pickDaily,
    },
    {
      // Latest-only fallback; the source label says so, since the date may be in the past.
      name: "open.er-api latest",
      url: `https://open.er-api.com/v6/latest/${cur}`,
      pick: (json) => {
        const j = json as { result?: string; rates?: Record<string, unknown> };
        return j?.result === "success" ? j.rates?.VND : undefined;
      },
    },
  ];
}

/** Rate lookup with fallback sources, a per-request timeout and an in-memory cache. */
export function createRateToVnd(fetchImpl: FetchLike = fetch, timeoutMs = 5_000): RateToVnd {
  const cache = new Map<string, FxQuote>();

  return async (currency, date) => {
    const cur = currency.toUpperCase();
    if (cur === "VND") return { rate: 1, source: "base" };
    const key = `${cur}@${date}`;
    const hit = cache.get(key);
    if (hit) return hit;

    const failures: string[] = [];
    for (const src of sources(cur, date)) {
      try {
        const res = await fetchImpl(src.url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) {
          failures.push(`${src.name}: HTTP ${res.status}`);
          continue;
        }
        const rate = Number(src.pick(await res.json()));
        if (!Number.isFinite(rate) || rate <= 0) {
          failures.push(`${src.name}: no ${cur}→VND rate`);
          continue;
        }
        // 4 decimals keeps precision for low-value currencies without cluttering the note.
        const quote = { rate: Math.round(rate * 10_000) / 10_000, source: src.name };
        cache.set(key, quote);
        return quote;
      } catch (err) {
        failures.push(`${src.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new UserError(
      `Could not get a ${cur}→VND rate for ${date} (${failures.join("; ")}). Pass fx_rate (VND per 1 ${cur}) to set it manually.`,
    );
  };
}
