import { type Ctx, today } from "../context.js";
import { assertIsoDate, localTimeStamp, toIsoDate } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { roundAmount } from "../lib/money.js";
import { FOLDERS } from "../scaffold/templates.js";
import { newNote } from "../vault/frontmatter.js";
import { isNoteIn, linkTarget, slugify, wikiLink } from "../vault/paths.js";
import type { VaultRecord } from "../vault/store.js";
import { resolveAccount, sameName, str } from "./common.js";

/**
 * Money moved between own accounts (card payment, e-wallet top-up). Lives outside
 * Finance/Transactions, so it never counts as income or expense; it only moves balances.
 */
export interface Transfer {
  path: string;
  date: string;
  from: string;
  to: string;
  amount: number;
  currency: string;
  /** Amount received, in the destination account's currency; only for cross-currency transfers. */
  to_amount?: number;
  memo?: string;
}

interface Incomplete {
  path: string;
  reason: string;
}

function toTransfer(r: VaultRecord): Transfer | string {
  const d = r.data;
  const date = toIsoDate(d.date);
  if (!date) return "missing or invalid date";
  const from = linkTarget(d.from_account);
  const to = linkTarget(d.to_account);
  if (!from || !to) return "missing from_account or to_account";
  const amount = Number(d.amount);
  if (!(amount > 0)) return "missing or invalid amount";
  const toAmount = d.to_amount == null || d.to_amount === "" ? undefined : Number(d.to_amount);
  if (toAmount !== undefined && !(toAmount > 0)) return "invalid to_amount";
  return {
    path: r.path,
    date,
    from,
    to,
    amount,
    currency: str(d.currency)?.toUpperCase() ?? "VND",
    ...(toAmount !== undefined ? { to_amount: toAmount } : {}),
    memo: str(d.memo),
  };
}

export async function loadTransfers(ctx: Ctx): Promise<{ transfers: Transfer[]; incomplete: Incomplete[] }> {
  const { records, skipped } = await ctx.vault.scan(FOLDERS.transfers);
  const transfers: Transfer[] = [];
  const incomplete: Incomplete[] = [...skipped];
  for (const r of records) {
    const t = toTransfer(r);
    if (typeof t === "string") incomplete.push({ path: r.path, reason: t });
    else transfers.push(t);
  }
  transfers.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));
  return { transfers, incomplete };
}

export interface AddTransferInput {
  from: string;
  to: string;
  amount: number;
  date?: string;
  memo?: string;
  to_amount?: number;
}

export async function addTransfer(ctx: Ctx, input: AddTransferInput): Promise<Transfer> {
  if (!(input.amount > 0)) throw new UserError("amount must be > 0");
  const date = input.date ? assertIsoDate(input.date) : today(ctx);
  const from = await resolveAccount(ctx, input.from);
  const to = await resolveAccount(ctx, input.to);
  if (from.name === to.name) throw new UserError("from and to must be different accounts");

  const crossCurrency = from.currency !== to.currency;
  if (crossCurrency && input.to_amount === undefined) {
    throw new UserError(
      `${from.name} is ${from.currency} but ${to.name} is ${to.currency}: pass to_amount (how much ${to.currency} arrived).`,
    );
  }
  if (!crossCurrency && input.to_amount !== undefined) {
    throw new UserError(`Both accounts are ${from.currency}; to_amount is only for cross-currency transfers.`);
  }
  if (input.to_amount !== undefined && !(input.to_amount > 0)) throw new UserError("to_amount must be > 0");

  const amount = roundAmount(input.amount, from.currency);
  const toAmount = input.to_amount === undefined ? undefined : roundAmount(input.to_amount, to.currency);
  const memo = input.memo?.trim() || undefined;

  const [y, m] = date.split("-");
  const slug = slugify(memo ?? `${from.name} to ${to.name}`) || "transfer";
  const path = await ctx.vault.freePath(
    `${FOLDERS.transfers}/${y}/${m}`,
    `${date}-${localTimeStamp(ctx.now())}-${slug}`,
    "-",
  );
  await ctx.vault.create(
    path,
    newNote({
      date,
      from_account: wikiLink(FOLDERS.accounts, from.name),
      to_account: wikiLink(FOLDERS.accounts, to.name),
      amount,
      currency: from.currency,
      to_amount: toAmount,
      memo: memo ?? null,
    }),
  );
  return {
    path,
    date,
    from: from.name,
    to: to.name,
    amount,
    currency: from.currency,
    ...(toAmount !== undefined ? { to_amount: toAmount } : {}),
    memo,
  };
}

export interface TransferFilter {
  from?: string;
  to?: string;
  account?: string;
  limit?: number;
}

/** `from`/`to` are dates (like list_transactions); `account` matches either side. */
export async function listTransfers(ctx: Ctx, f: TransferFilter = {}) {
  if (f.from) assertIsoDate(f.from, "from");
  if (f.to) assertIsoDate(f.to, "to");
  const { transfers, incomplete } = await loadTransfers(ctx);
  const matched = transfers.filter(
    (t) =>
      (!f.from || t.date >= f.from) &&
      (!f.to || t.date <= f.to) &&
      (!f.account || sameName(t.from, f.account) || sameName(t.to, f.account)),
  );
  return {
    total_matched: matched.length,
    transfers: matched.slice(0, f.limit ?? 50),
    ...(incomplete.length ? { incomplete } : {}),
  };
}

export async function deleteTransfer(ctx: Ctx, path: string): Promise<{ trashed_to: string }> {
  if (!isNoteIn(path, FOLDERS.transfers)) {
    throw new UserError(`Not a transfer path: ${path}`);
  }
  return { trashed_to: await ctx.vault.trash(path) };
}
