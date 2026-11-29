import { UserError } from "./errors.js";

export function normalizeCurrency(code: string): string {
  const cur = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) throw new UserError(`currency must be a 3-letter ISO code, got "${code}"`);
  return cur;
}

/** Minor-unit digits per ISO 4217 (VND 0, USD 2). */
export function currencyDecimals(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function roundAmount(amount: number, currency: string): number {
  const f = 10 ** currencyDecimals(currency);
  return Math.round(amount * f) / f;
}

/** Same rule as the Bases formula `(amount * fx_rate).round()`. */
export function toVnd(amount: number, fxRate: number): number {
  return Math.round(amount * fxRate);
}
