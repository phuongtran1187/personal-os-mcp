import { describe, expect, it } from "vitest";
import { computeStreaks } from "../src/lib/streaks.js";

describe("computeStreaks", () => {
  it("keeps yesterday's streak while today is not done yet", () => {
    expect(computeStreaks(["2026-11-27", "2026-11-28"], "2026-11-29")).toEqual({ current: 2, longest: 2 });
  });

  it("includes today once done and breaks after a missed day", () => {
    expect(computeStreaks(["2026-11-28", "2026-11-29"], "2026-11-29").current).toBe(2);
    expect(computeStreaks(["2026-11-26", "2026-11-27"], "2026-11-29").current).toBe(0);
  });

  it("tracks the longest run across gaps, ignoring order, duplicates and future dates", () => {
    const dates = ["2026-11-10", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-02", "2026-11-29", "2026-12-01"];
    expect(computeStreaks(dates, "2026-11-29")).toEqual({ current: 1, longest: 3 });
  });

  it("crosses month, year and leap-day boundaries", () => {
    expect(computeStreaks(["2025-12-30", "2025-12-31", "2026-01-01"], "2026-01-01").current).toBe(3);
    expect(computeStreaks(["2028-02-28", "2028-02-29", "2028-03-01"], "2028-03-01").current).toBe(3);
    expect(computeStreaks(["2026-02-28", "2026-03-01"], "2026-03-01").current).toBe(2);
  });

  it("is zero for no data", () => {
    expect(computeStreaks([], "2026-11-29")).toEqual({ current: 0, longest: 0 });
  });
});
