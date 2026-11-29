import { describe, expect, it } from "vitest";
import { createRateToVnd, type FetchLike } from "../src/fx/rates.js";

function stubFetch(responses: Record<string, unknown | Error | number>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const key = Object.keys(responses).find((k) => url.includes(k));
    const r = key === undefined ? 404 : responses[key];
    if (r instanceof Error) throw r;
    if (typeof r === "number") return { ok: false, status: r, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

describe("createRateToVnd", () => {
  it("returns 1 for VND without fetching", async () => {
    const f = stubFetch({});
    expect(await createRateToVnd(f)("VND", "2026-11-29")).toEqual({ rate: 1, source: "base" });
    expect(f.calls).toHaveLength(0);
  });

  it("uses the dated primary source and caches", async () => {
    const f = stubFetch({ "jsdelivr.net": { date: "2026-11-01", usd: { vnd: 26_100.5 } } });
    const rate = createRateToVnd(f);
    expect(await rate("usd", "2026-11-01")).toEqual({ rate: 26_100.5, source: "fawazahmed0 2026-11-01" });
    await rate("USD", "2026-11-01");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toContain("currency-api@2026-11-01/v1/currencies/usd.min.json");
  });

  it("falls back to mirror, then latest", async () => {
    const f = stubFetch({
      "jsdelivr.net": new Error("timeout"),
      "pages.dev": 404,
      "open.er-api.com": { result: "success", rates: { VND: 26_300 } },
    });
    expect(await createRateToVnd(f)("USD", "2026-11-29")).toEqual({ rate: 26_300, source: "open.er-api latest" });
    expect(f.calls).toHaveLength(3);
  });

  it("fails with a manual-override hint when all sources fail", async () => {
    const f = stubFetch({ "jsdelivr.net": 500, "pages.dev": { usd: {} }, "open.er-api.com": { result: "error" } });
    await expect(createRateToVnd(f)("USD", "2026-11-29")).rejects.toThrow(/Pass fx_rate/);
  });
});
