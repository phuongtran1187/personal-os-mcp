import { addDays } from "./dates.js";

export interface Streaks {
  current: number;
  longest: number;
}

/**
 * Streaks from the YYYY-MM-DD dates a habit was done (any order, duplicates ok).
 * Dates after `today` are ignored. If today isn't done yet the current streak
 * still counts up to yesterday, so it only breaks once a whole day is missed.
 */
export function computeStreaks(doneDates: Iterable<string>, today: string): Streaks {
  const done = new Set([...doneDates].filter((d) => d <= today));

  let longest = 0;
  let run = 0;
  let prev: string | undefined;
  for (const d of [...done].sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }

  let current = 0;
  let day = done.has(today) ? today : addDays(today, -1);
  while (done.has(day)) {
    current++;
    day = addDays(day, -1);
  }
  return { current, longest };
}
