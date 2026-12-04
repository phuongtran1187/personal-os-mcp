import { UserError } from "./errors.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;

function parts(d: Date): Record<string, string> {
  // en-CA gives YYYY-MM-DD ordering; no timeZone option = system local time.
  const fmt = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
}

/** Local calendar date YYYY-MM-DD (never UTC, avoids off-by-one around midnight). */
export function localDate(d: Date = new Date()): string {
  const p = parts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Local time HHmmss, used in record file names. */
export function localTimeStamp(d: Date = new Date()): string {
  const p = parts(d);
  return `${p.hour}${p.minute}${p.second}`;
}

export function isIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function assertIsoDate(s: string, field = "date"): string {
  if (!isIsoDate(s)) throw new UserError(`${field} must be YYYY-MM-DD, got "${s}"`);
  return s;
}

/** First and last day of a YYYY-MM month. */
export function monthRange(month: string): { from: string; to: string } {
  if (!ISO_MONTH.test(month)) throw new UserError(`month must be YYYY-MM, got "${month}"`);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** Pure calendar arithmetic on YYYY-MM-DD strings. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Normalizes a frontmatter date value (string or Date) to YYYY-MM-DD, or undefined. */
export function toIsoDate(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "string") {
    const s = value.trim().slice(0, 10);
    return isIsoDate(s) ? s : undefined;
  }
  return undefined;
}

/** Whole months on YYYY-MM-DD; the day is `anchorDay` (default: the date's own day), clamped to the month's last day. */
export function addMonths(date: string, months: number, anchorDay?: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(anchorDay ?? d, last);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
