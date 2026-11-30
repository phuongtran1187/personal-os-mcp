import type { Ctx } from "../context.js";
import { UserError } from "../lib/errors.js";
import { FOLDERS } from "../scaffold/templates.js";

export interface Account {
  path: string;
  name: string;
  currency: string;
  opening_balance: number;
  archived: boolean;
}

export function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Case-insensitive match against allowed values; error lists the options. */
export function matchOne(options: string[], value: string, what: string, hint: string): string {
  const hit = options.find((o) => o.toLowerCase() === value.trim().toLowerCase());
  if (!hit) {
    const valid = options.length ? `Valid: ${options.join(", ")}.` : `None defined yet.`;
    throw new UserError(`Unknown ${what} "${value}". ${valid} ${hint}`);
  }
  return hit;
}

export async function loadAccounts(ctx: Ctx): Promise<Account[]> {
  const { records } = await ctx.vault.scan(FOLDERS.accounts);
  return records.map((r) => ({
    path: r.path,
    name: r.name,
    currency: str(r.data.currency)?.toUpperCase() ?? "VND",
    opening_balance: Number(r.data.opening_balance) || 0,
    archived: r.data.archived === true,
  }));
}

/** Active account by case-insensitive name. */
export async function resolveAccount(ctx: Ctx, name: string): Promise<Account> {
  const all = await loadAccounts(ctx);
  const archived = all.find((a) => a.archived && sameName(a.name, name.trim()));
  if (archived) throw new UserError(`Account "${archived.name}" is archived. Unarchive it with update_account first.`);
  const accounts = all.filter((a) => !a.archived);
  const match = matchOne(
    accounts.map((a) => a.name),
    name,
    "account",
    "Create one with add_account.",
  );
  return accounts.find((a) => a.name === match)!;
}

export function sameName(a: string | undefined, b: string): boolean {
  return a?.toLowerCase() === b.toLowerCase();
}
