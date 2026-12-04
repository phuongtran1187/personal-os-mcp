import { type Ctx, today } from "../context.js";
import { assertIsoDate, localTimeStamp, monthRange, toIsoDate } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { normalizeCurrency, roundAmount, toVnd } from "../lib/money.js";
import { FOLDERS } from "../scaffold/templates.js";
import { newNote, setFields } from "../vault/frontmatter.js";
import { isNoteIn, linkTarget, safeFileName, slugify, wikiLink } from "../vault/paths.js";
import type { VaultRecord } from "../vault/store.js";
import {
  type Account,
  loadAccounts,
  matchOne,
  resolveAccount,
  resolveCategory,
  resolveSubscription,
  sameName,
  str,
} from "./common.js";
import { loadTransfers } from "./transfers.js";

export type { Account } from "./common.js";

export type Kind = "expense" | "income";

export interface Transaction {
  path: string;
  date: string;
  kind: Kind;
  amount: number;
  currency: string;
  fx_rate: number;
  fx_source?: string;
  category: string;
  account?: string;
  memo?: string;
  /** Subscription note name this payment belongs to. */
  subscription?: string;
  vnd: number;
}

interface Incomplete {
  path: string;
  reason: string;
}

// ---------- parsing ----------

function toTransaction(r: VaultRecord): Transaction | string {
  const d = r.data;
  const date = toIsoDate(d.date);
  if (!date) return "missing or invalid date";
  if (d.kind !== "expense" && d.kind !== "income") return "kind must be expense or income";
  const amount = Number(d.amount);
  if (!(amount > 0)) return "missing or invalid amount";
  const category = str(d.category);
  if (!category) return "missing category";
  // Mirrors the Bases formula: an empty fx_rate counts as 1.
  const fxRate = d.fx_rate == null || d.fx_rate === "" ? 1 : Number(d.fx_rate);
  if (!(fxRate > 0)) return "invalid fx_rate";
  return {
    path: r.path,
    date,
    kind: d.kind,
    amount,
    currency: str(d.currency)?.toUpperCase() ?? "VND",
    fx_rate: fxRate,
    fx_source: str(d.fx_source),
    category,
    account: linkTarget(d.account),
    memo: str(d.memo),
    subscription: linkTarget(d.subscription),
    vnd: toVnd(amount, fxRate),
  };
}

export async function loadTransactions(ctx: Ctx): Promise<{ txs: Transaction[]; incomplete: Incomplete[] }> {
  const { records, skipped } = await ctx.vault.scan(FOLDERS.transactions);
  const txs: Transaction[] = [];
  const incomplete: Incomplete[] = [...skipped];
  for (const r of records) {
    const t = toTransaction(r);
    if (typeof t === "string") incomplete.push({ path: r.path, reason: t });
    else txs.push(t);
  }
  txs.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));
  return { txs, incomplete };
}

function assertTransactionPath(path: string): void {
  if (!isNoteIn(path, FOLDERS.transactions)) {
    throw new UserError(`Not a transaction path: ${path}`);
  }
}

async function quote(ctx: Ctx, currency: string, date: string, fxRate?: number) {
  if (currency === "VND") return { rate: 1, source: "base" };
  if (fxRate !== undefined) {
    if (!(fxRate > 0)) throw new UserError("fx_rate must be > 0");
    return { rate: fxRate, source: "manual" };
  }
  return ctx.rateToVnd(currency, date);
}

// ---------- accounts ----------

export async function addAccount(
  ctx: Ctx,
  input: { name: string; currency?: string; opening_balance?: number },
): Promise<Account> {
  const name = safeFileName(input.name);
  const currency = normalizeCurrency(input.currency ?? "VND");
  const existing = await loadAccounts(ctx);
  if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
    throw new UserError(`Account "${name}" already exists`);
  }
  const path = `${FOLDERS.accounts}/${name}.md`;
  const opening = roundAmount(input.opening_balance ?? 0, currency);
  await ctx.vault.create(path, newNote({ currency, opening_balance: opening, archived: false }));
  return { path, name, currency, opening_balance: opening, archived: false };
}

/** Balance = opening + income − expenses ± transfers. Archived accounts are hidden unless asked for. */
export async function listAccounts(ctx: Ctx, input: { include_archived?: boolean } = {}) {
  const [accounts, { txs }, { transfers }] = await Promise.all([
    loadAccounts(ctx),
    loadTransactions(ctx),
    loadTransfers(ctx),
  ]);
  return accounts
    .filter((a) => input.include_archived || !a.archived)
    .map((a) => {
      let balance = a.opening_balance;
      let excluded = 0;
      for (const t of txs) {
        if (!sameName(t.account, a.name)) continue;
        const sign = t.kind === "income" ? 1 : -1;
        if (t.currency === a.currency) balance += sign * t.amount;
        else if (a.currency === "VND") balance += sign * t.vnd;
        else excluded++;
      }
      let excludedTransfers = 0;
      for (const t of transfers) {
        if (sameName(t.from, a.name)) {
          if (t.currency === a.currency) balance -= t.amount;
          else excludedTransfers++;
        }
        if (sameName(t.to, a.name)) {
          // to_amount is in the destination currency; without it the sent amount arrives as-is.
          if (t.to_amount !== undefined) balance += t.to_amount;
          else if (t.currency === a.currency) balance += t.amount;
          else excludedTransfers++;
        }
      }
      return {
        ...a,
        balance: roundAmount(balance, a.currency),
        ...(excluded ? { excluded_other_currency_transactions: excluded } : {}),
        ...(excludedTransfers ? { excluded_other_currency_transfers: excludedTransfers } : {}),
      };
    });
}

export interface UpdateAccountInput {
  name: string;
  opening_balance?: number;
  archived?: boolean;
  currency?: string;
}

/** Edits an account (archived ones included). No rename: transactions link to it by name. */
export async function updateAccount(ctx: Ctx, input: UpdateAccountInput): Promise<Account> {
  const accounts = await loadAccounts(ctx);
  const name = matchOne(
    accounts.map((a) => a.name),
    input.name,
    "account",
    "Renaming isn't supported: archive it and add a new one.",
  );
  const account = accounts.find((a) => a.name === name)!;
  const currency = input.currency === undefined ? account.currency : normalizeCurrency(input.currency);

  if (currency !== account.currency) {
    const [{ txs }, { transfers }] = await Promise.all([loadTransactions(ctx), loadTransfers(ctx)]);
    const used =
      txs.filter((t) => sameName(t.account, name)).length +
      transfers.filter((t) => sameName(t.from, name) || sameName(t.to, name)).length;
    if (used) {
      throw new UserError(
        `${name} already has ${used} transaction(s)/transfer(s) in ${account.currency}; changing currency would corrupt its balance. Archive it and add a new account instead.`,
      );
    }
  }

  if (currency !== account.currency && account.opening_balance !== 0 && input.opening_balance === undefined) {
    throw new UserError(
      `${name} has opening_balance ${account.opening_balance} ${account.currency}; pass opening_balance in ${currency} together with the currency change.`,
    );
  }

  const rec = await ctx.vault.read(account.path);
  setFields(rec.note, {
    currency: input.currency === undefined ? undefined : currency,
    opening_balance:
      input.opening_balance === undefined && input.currency === undefined
        ? undefined
        : roundAmount(input.opening_balance ?? account.opening_balance, currency),
    archived: input.archived,
  });
  await ctx.vault.write(account.path, rec.note);
  return (await loadAccounts(ctx)).find((a) => a.path === account.path)!;
}

// ---------- transactions ----------

export interface AddTransactionInput {
  kind: Kind;
  amount: number;
  category: string;
  account: string;
  currency?: string;
  date?: string;
  memo?: string;
  fx_rate?: number;
  /** Subscription name; links the payment to it (does not move its next_due). */
  subscription?: string;
}

/** Canonical subscription name for a transaction link; only expenses can belong to a subscription. */
async function subscriptionLink(ctx: Ctx, kind: Kind, name: string | undefined): Promise<string | undefined> {
  if (!name?.trim()) return undefined;
  if (kind !== "expense") throw new UserError("Only expenses can be linked to a subscription");
  return (await resolveSubscription(ctx, name)).name;
}

export async function addTransaction(ctx: Ctx, input: AddTransactionInput): Promise<Transaction> {
  if (!(input.amount > 0)) throw new UserError("amount must be > 0");
  const date = input.date ? assertIsoDate(input.date) : today(ctx);
  const account = await resolveAccount(ctx, input.account);
  const category = await resolveCategory(ctx, input.kind, input.category);
  const currency = normalizeCurrency(input.currency ?? account.currency);
  const amount = roundAmount(input.amount, currency);
  const fx = await quote(ctx, currency, date, input.fx_rate);
  const memo = input.memo?.trim() || undefined;
  const subscription = await subscriptionLink(ctx, input.kind, input.subscription);

  const [y, m] = date.split("-");
  const slug = slugify(memo ?? category) || "tx";
  const path = await ctx.vault.freePath(
    `${FOLDERS.transactions}/${y}/${m}`,
    `${date}-${localTimeStamp(ctx.now())}-${slug}`,
    "-",
  );
  const note = newNote({
    date,
    kind: input.kind,
    amount,
    currency,
    fx_rate: fx.rate,
    fx_source: fx.source,
    category,
    account: wikiLink(FOLDERS.accounts, account.name),
    memo: memo ?? null,
    subscription: subscription ? wikiLink(FOLDERS.subscriptions, subscription) : undefined,
  });
  await ctx.vault.create(path, note);
  return {
    path,
    date,
    kind: input.kind,
    amount,
    currency,
    fx_rate: fx.rate,
    fx_source: fx.source,
    category,
    account: account.name,
    memo,
    subscription,
    vnd: toVnd(amount, fx.rate),
  };
}

export interface UpdateTransactionInput extends Partial<AddTransactionInput> {
  path: string;
}

/**
 * Updates given fields; keeps body and unknown properties. Re-fetches FX only when currency/date change.
 * `subscription: ""` removes the link.
 */
export async function updateTransaction(ctx: Ctx, input: UpdateTransactionInput): Promise<Transaction> {
  assertTransactionPath(input.path);
  const rec = await ctx.vault.read(input.path);
  const current = toTransaction(rec);
  const prev: Partial<Transaction> = typeof current === "string" ? {} : current;

  const kind = input.kind ?? prev.kind;
  if (!kind) throw new UserError("kind is required (transaction has none)");
  const date = input.date ? assertIsoDate(input.date) : prev.date;
  if (!date) throw new UserError("date is required (transaction has none)");
  const currency = normalizeCurrency(input.currency ?? prev.currency ?? "VND");
  const amountRaw = input.amount ?? prev.amount;
  if (!(amountRaw! > 0)) throw new UserError("amount must be > 0");
  const amount = roundAmount(amountRaw!, currency);
  const categoryRaw = input.category ?? prev.category;
  if (!categoryRaw) throw new UserError("category is required (transaction has none)");
  const category = await resolveCategory(ctx, kind, categoryRaw);
  const accountName = input.account ? (await resolveAccount(ctx, input.account)).name : prev.account;
  // An untouched link is kept as written, even if its subscription note is gone.
  if (input.subscription === undefined && prev.subscription && kind !== "expense") {
    throw new UserError(`Only expenses can be linked to a subscription; pass subscription "" to unlink ${prev.subscription}`);
  }
  const subscription = input.subscription === undefined ? undefined : await subscriptionLink(ctx, kind, input.subscription);

  const fxChanged = input.fx_rate !== undefined || currency !== prev.currency || date !== prev.date;
  const fx = fxChanged
    ? await quote(ctx, currency, date, input.fx_rate)
    : { rate: prev.fx_rate!, source: prev.fx_source ?? "manual" };

  setFields(rec.note, {
    date,
    kind,
    amount,
    currency,
    fx_rate: fx.rate,
    fx_source: fx.source,
    category,
    account: accountName ? wikiLink(FOLDERS.accounts, accountName) : undefined,
    memo: input.memo === undefined ? undefined : input.memo.trim() || null,
    subscription:
      input.subscription === undefined ? undefined : subscription ? wikiLink(FOLDERS.subscriptions, subscription) : null,
  });
  await ctx.vault.write(input.path, rec.note);
  const updated = toTransaction(await ctx.vault.read(input.path));
  if (typeof updated === "string") throw new Error(`Transaction invalid after update: ${updated}`);
  return updated;
}

export async function deleteTransaction(ctx: Ctx, path: string): Promise<{ trashed_to: string }> {
  assertTransactionPath(path);
  return { trashed_to: await ctx.vault.trash(path) };
}

export interface TransactionFilter {
  from?: string;
  to?: string;
  kind?: Kind;
  category?: string;
  account?: string;
  subscription?: string;
  limit?: number;
}

function inRange(t: Transaction, from?: string, to?: string): boolean {
  return (!from || t.date >= from) && (!to || t.date <= to);
}

export async function listTransactions(ctx: Ctx, f: TransactionFilter = {}) {
  if (f.from) assertIsoDate(f.from, "from");
  if (f.to) assertIsoDate(f.to, "to");
  const { txs, incomplete } = await loadTransactions(ctx);
  const eq = (a?: string, b?: string) => !b || a?.toLowerCase() === b.toLowerCase();
  const matched = txs.filter(
    (t) => inRange(t, f.from, f.to) && (!f.kind || t.kind === f.kind) && eq(t.category, f.category) &&
      eq(t.account, f.account) &&
      eq(t.subscription, f.subscription),
  );
  const limit = f.limit ?? 50;
  return {
    total_matched: matched.length,
    transactions: matched.slice(0, limit),
    ...(incomplete.length ? { incomplete } : {}),
  };
}

// ---------- summary ----------

function groupSum<T>(items: T[], key: (t: T) => string, value: (t: T) => number) {
  const map = new Map<string, number>();
  for (const it of items) map.set(key(it), (map.get(key(it)) ?? 0) + value(it));
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

export async function financeSummary(ctx: Ctx, input: { month?: string; from?: string; to?: string } = {}) {
  let from: string;
  let to: string;
  if (input.from || input.to) {
    if (!input.from || !input.to) throw new UserError("Pass both from and to, or month");
    from = assertIsoDate(input.from, "from");
    to = assertIsoDate(input.to, "to");
  } else {
    ({ from, to } = monthRange(input.month ?? today(ctx).slice(0, 7)));
  }

  const { txs, incomplete } = await loadTransactions(ctx);
  const inPeriod = txs.filter((t) => inRange(t, from, to));
  const expenses = inPeriod.filter((t) => t.kind === "expense");
  const incomes = inPeriod.filter((t) => t.kind === "income");
  const sum = (ts: Transaction[]) => ts.reduce((s, t) => s + t.vnd, 0);
  const expenseVnd = sum(expenses);
  const incomeVnd = sum(incomes);
  const share = (v: number, total: number) => (total ? Math.round((v / total) * 1000) / 10 : 0);

  const accounts = new Map<string, { income_vnd: number; expense_vnd: number }>();
  for (const t of inPeriod) {
    const k = t.account ?? "(none)";
    const a = accounts.get(k) ?? { income_vnd: 0, expense_vnd: 0 };
    if (t.kind === "income") a.income_vnd += t.vnd;
    else a.expense_vnd += t.vnd;
    accounts.set(k, a);
  }

  return {
    period: { from, to },
    transaction_count: inPeriod.length,
    income_vnd: incomeVnd,
    expense_vnd: expenseVnd,
    net_vnd: incomeVnd - expenseVnd,
    expense_by_category: groupSum(expenses, (t) => t.category, (t) => t.vnd).map(([category, vnd]) => ({
      category,
      vnd,
      percent: share(vnd, expenseVnd),
    })),
    income_by_category: groupSum(incomes, (t) => t.category, (t) => t.vnd).map(([category, vnd]) => ({ category, vnd })),
    by_account: [...accounts.entries()].map(([account, v]) => ({ account, ...v, net_vnd: v.income_vnd - v.expense_vnd })),
    top_expenses: [...expenses].sort((a, b) => b.vnd - a.vnd).slice(0, 5),
    ...(incomplete.length ? { incomplete } : {}),
  };
}
