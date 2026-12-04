import type { Ctx } from "../context.js";
import { toIsoDate } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { FOLDERS } from "../scaffold/templates.js";
import { linkTarget } from "../vault/paths.js";
import { loadFinanceSettings } from "../vault/settings.js";
import type { VaultRecord } from "../vault/store.js";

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

export async function resolveCategory(ctx: Ctx, kind: "expense" | "income", category: string): Promise<string> {
  const settings = await loadFinanceSettings(ctx.vault);
  const list = kind === "expense" ? settings.expenseCategories : settings.incomeCategories;
  return matchOne(list, category, `${kind} category`, "Add categories in System/Config.md.");
}

// ---------- subscriptions ----------

export const CYCLES = ["monthly", "quarterly", "yearly"] as const;
export type Cycle = (typeof CYCLES)[number];
export const CYCLE_MONTHS: Record<Cycle, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** A recurring expense; payments are transactions whose `subscription` links here. Title = file name. */
export interface Subscription {
  path: string;
  name: string;
  amount: number;
  currency: string;
  cycle: Cycle;
  next_due: string;
  account?: string;
  category: string;
  active: boolean;
  started?: string;
  cancelled_at?: string;
}

function toSubscription(r: VaultRecord): Subscription | string {
  const d = r.data;
  const amount = Number(d.amount);
  if (!(amount > 0)) return "missing or invalid amount";
  // An empty cycle (hand-made note) counts as monthly.
  const cycle = str(d.cycle)?.toLowerCase() ?? "monthly";
  if (!CYCLES.includes(cycle as Cycle)) return `cycle must be one of ${CYCLES.join(", ")}`;
  const nextDue = toIsoDate(d.next_due);
  if (!nextDue) return "missing or invalid next_due";
  const category = str(d.category);
  if (!category) return "missing category";
  return {
    path: r.path,
    name: r.name,
    amount,
    currency: str(d.currency)?.toUpperCase() ?? "VND",
    cycle: cycle as Cycle,
    next_due: nextDue,
    account: linkTarget(d.account),
    category,
    active: d.active !== false,
    started: toIsoDate(d.started),
    cancelled_at: toIsoDate(d.cancelled_at),
  };
}

export async function loadSubscriptions(
  ctx: Ctx,
): Promise<{ subs: Subscription[]; incomplete: Array<{ path: string; reason: string }> }> {
  const { records, skipped } = await ctx.vault.scan(FOLDERS.subscriptions);
  const subs: Subscription[] = [];
  const incomplete = [...skipped];
  for (const r of records) {
    const s = toSubscription(r);
    if (typeof s === "string") incomplete.push({ path: r.path, reason: s });
    else subs.push(s);
  }
  return { subs, incomplete };
}

/** Subscription by case-insensitive name; `activeOnly` rejects cancelled ones. */
export async function resolveSubscription(ctx: Ctx, name: string, opts: { activeOnly?: boolean } = {}): Promise<Subscription> {
  const { subs } = await loadSubscriptions(ctx);
  const match = matchOne(
    subs.map((s) => s.name),
    name,
    "subscription",
    "Create one with add_subscription.",
  );
  const sub = subs.find((s) => s.name === match)!;
  if (opts.activeOnly && !sub.active) {
    throw new UserError(`Subscription "${sub.name}" is cancelled. Reactivate it with update_subscription (active: true) first.`);
  }
  return sub;
}
