import { type Ctx, today } from "../context.js";
import { addDays, addMonths, assertIsoDate, daysBetween } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { normalizeCurrency, roundAmount } from "../lib/money.js";
import { FOLDERS } from "../scaffold/templates.js";
import { newNote, setFields } from "../vault/frontmatter.js";
import { safeFileName, wikiLink } from "../vault/paths.js";
import {
  CYCLE_MONTHS,
  type Cycle,
  loadSubscriptions,
  resolveAccount,
  resolveCategory,
  resolveSubscription,
  sameName,
  type Subscription,
} from "./common.js";
import { addTransaction, loadTransactions, type Transaction } from "./service.js";

export type { Cycle, Subscription } from "./common.js";

/**
 * Day of month the cycle keeps. Normally next_due's own day; when next_due was clamped to a month's
 * last day (31 Jan → 28 Feb), the larger day of `started` wins so the date returns to the 31st.
 */
function anchorDay(sub: Pick<Subscription, "next_due" | "started">): number {
  const day = Number(sub.next_due.slice(8));
  const startDay = sub.started ? Number(sub.started.slice(8)) : 0;
  const monthEnd = addDays(sub.next_due, 1).endsWith("-01");
  return monthEnd && startDay > day ? startDay : day;
}

export function nextDueAfter(sub: Pick<Subscription, "next_due" | "started" | "cycle">): string {
  return addMonths(sub.next_due, CYCLE_MONTHS[sub.cycle], anchorDay(sub));
}

interface Estimate {
  monthly_vnd_estimate: number | null;
  yearly_vnd_estimate: number | null;
  fx_rate?: number;
  fx_source?: string;
  fx_error?: string;
}

/**
 * Cost per month/year in VND. Non-VND subscriptions use the rate of the latest linked payment,
 * else today's rate; a failed fetch leaves the estimate null instead of failing the tool.
 */
async function estimate(ctx: Ctx, sub: Subscription, lastPaid?: Transaction): Promise<Estimate> {
  let rate = 1;
  let source: string | undefined;
  if (sub.currency !== "VND") {
    if (lastPaid && lastPaid.currency === sub.currency) {
      rate = lastPaid.fx_rate;
      source = `last payment ${lastPaid.date}`;
    } else {
      try {
        ({ rate, source } = await ctx.rateToVnd(sub.currency, today(ctx)));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { monthly_vnd_estimate: null, yearly_vnd_estimate: null, fx_error: msg };
      }
    }
  }
  const months = CYCLE_MONTHS[sub.cycle];
  return {
    monthly_vnd_estimate: Math.round((sub.amount / months) * rate),
    yearly_vnd_estimate: Math.round((sub.amount * 12 * rate) / months),
    ...(source ? { fx_rate: rate, fx_source: source } : {}),
  };
}

// ---------- add / update ----------

export interface AddSubscriptionInput {
  name: string;
  amount: number;
  account: string;
  category: string;
  next_due: string;
  currency?: string;
  cycle?: Cycle;
  started?: string;
}

export async function addSubscription(ctx: Ctx, input: AddSubscriptionInput) {
  if (!(input.amount > 0)) throw new UserError("amount must be > 0");
  const name = safeFileName(input.name);
  const nextDue = assertIsoDate(input.next_due, "next_due");
  const started = input.started ? assertIsoDate(input.started, "started") : undefined;
  const account = await resolveAccount(ctx, input.account);
  const category = await resolveCategory(ctx, "expense", input.category);
  const currency = normalizeCurrency(input.currency ?? account.currency);
  const amount = roundAmount(input.amount, currency);
  const cycle = input.cycle ?? "monthly";

  const { subs } = await loadSubscriptions(ctx);
  if (subs.some((s) => sameName(s.name, name))) throw new UserError(`Subscription "${name}" already exists`);

  const path = `${FOLDERS.subscriptions}/${name}.md`;
  await ctx.vault.create(
    path,
    newNote({
      amount,
      currency,
      cycle,
      next_due: nextDue,
      account: wikiLink(FOLDERS.accounts, account.name),
      category,
      active: true,
      started: started ?? null,
      cancelled_at: null,
    }),
  );
  const sub: Subscription = {
    path,
    name,
    amount,
    currency,
    cycle,
    next_due: nextDue,
    account: account.name,
    category,
    active: true,
    started,
  };
  return { ...sub, ...(await estimate(ctx, sub)) };
}

export interface UpdateSubscriptionInput {
  name: string;
  amount?: number;
  currency?: string;
  cycle?: Cycle;
  next_due?: string;
  account?: string;
  category?: string;
  started?: string;
  active?: boolean;
  cancelled_at?: string;
}

/** Edits given fields. No rename: payments link by name. Cancelling stamps cancelled_at (default today). */
export async function updateSubscription(ctx: Ctx, input: UpdateSubscriptionInput): Promise<Subscription> {
  const sub = await resolveSubscription(ctx, input.name);
  if (input.amount !== undefined && !(input.amount > 0)) throw new UserError("amount must be > 0");
  const nextDue = input.next_due === undefined ? undefined : assertIsoDate(input.next_due, "next_due");
  const started = input.started === undefined ? undefined : assertIsoDate(input.started, "started");
  const currency = input.currency === undefined ? undefined : normalizeCurrency(input.currency);
  const account = input.account === undefined ? undefined : (await resolveAccount(ctx, input.account)).name;
  const category = input.category === undefined ? undefined : await resolveCategory(ctx, "expense", input.category);

  const active = input.active ?? sub.active;
  let cancelledAt: string | null | undefined;
  if (input.cancelled_at !== undefined) {
    if (active) throw new UserError("cancelled_at only applies to a cancelled subscription; pass active: false with it");
    cancelledAt = assertIsoDate(input.cancelled_at, "cancelled_at");
  } else if (input.active === false && sub.active) {
    cancelledAt = today(ctx);
  } else if (input.active === true && !sub.active) {
    cancelledAt = null;
  }

  const rec = await ctx.vault.read(sub.path);
  setFields(rec.note, {
    amount:
      input.amount === undefined && currency === undefined
        ? undefined
        : roundAmount(input.amount ?? sub.amount, currency ?? sub.currency),
    currency,
    cycle: input.cycle,
    next_due: nextDue,
    account: account ? wikiLink(FOLDERS.accounts, account) : undefined,
    category,
    started,
    active: input.active,
    cancelled_at: cancelledAt,
  });
  await ctx.vault.write(sub.path, rec.note);
  return resolveSubscription(ctx, sub.name);
}

// ---------- list / due ----------

export interface DueSubscription {
  name: string;
  next_due: string;
  days_until_due: number;
  amount: number;
  currency: string;
  account?: string;
}

/** Active subscriptions due within `withinDays` (overdue included), soonest first. No FX lookups. */
export async function dueSubscriptions(ctx: Ctx, withinDays: number): Promise<DueSubscription[]> {
  const date = today(ctx);
  const { subs } = await loadSubscriptions(ctx);
  return subs
    .filter((s) => s.active && daysBetween(date, s.next_due) <= withinDays)
    .sort((a, b) => a.next_due.localeCompare(b.next_due) || a.name.localeCompare(b.name))
    .map((s) => ({
      name: s.name,
      next_due: s.next_due,
      days_until_due: daysBetween(date, s.next_due),
      amount: s.amount,
      currency: s.currency,
      account: s.account,
    }));
}

export async function listSubscriptions(ctx: Ctx, input: { include_cancelled?: boolean; due_within_days?: number } = {}) {
  const date = today(ctx);
  const withinDays = input.due_within_days ?? 30;
  const [{ subs, incomplete }, { txs }] = await Promise.all([loadSubscriptions(ctx), loadTransactions(ctx)]);

  // Payments per subscription, newest first (loadTransactions sorts that way).
  const payments = new Map<string, Transaction[]>();
  for (const t of txs) {
    if (!t.subscription) continue;
    const sub = subs.find((s) => sameName(s.name, t.subscription!));
    if (!sub) {
      incomplete.push({ path: t.path, reason: `links to unknown subscription "${t.subscription}"` });
      continue;
    }
    payments.set(sub.name, [...(payments.get(sub.name) ?? []), t]);
  }

  const shown = subs
    .filter((s) => input.include_cancelled || s.active)
    .sort((a, b) => Number(b.active) - Number(a.active) || a.next_due.localeCompare(b.next_due) || a.name.localeCompare(b.name));
  const subscriptions = await Promise.all(
    shown.map(async (s) => {
      const paid = payments.get(s.name) ?? [];
      return {
        ...s,
        ...(s.active ? { days_until_due: daysBetween(date, s.next_due) } : {}),
        ...(await estimate(ctx, s, paid[0])),
        paid_count: paid.length,
        paid_total_vnd: paid.reduce((sum, t) => sum + t.vnd, 0),
        last_paid: paid[0]?.date ?? null,
      };
    }),
  );

  const active = subscriptions.filter((s) => s.active);
  const due = await dueSubscriptions(ctx, withinDays);
  return {
    date,
    active_count: active.length,
    monthly_total_vnd: active.reduce((sum, s) => sum + (s.monthly_vnd_estimate ?? 0), 0),
    yearly_total_vnd: active.reduce((sum, s) => sum + (s.yearly_vnd_estimate ?? 0), 0),
    overdue: due.filter((d) => d.days_until_due < 0),
    due_soon: due.filter((d) => d.days_until_due >= 0),
    subscriptions,
    ...(incomplete.length ? { incomplete } : {}),
  };
}

// ---------- payments ----------

export interface RecordPaymentInput {
  name: string;
  date?: string;
  amount?: number;
  currency?: string;
  account?: string;
  fx_rate?: number;
  memo?: string;
  /** Default true: move next_due forward one cycle. */
  advance?: boolean;
}

/**
 * Creates the expense from the subscription's defaults (linked to it), then moves next_due one cycle
 * forward from its current value. Pay several missed periods by recording each one.
 */
export async function recordSubscriptionPayment(ctx: Ctx, input: RecordPaymentInput) {
  const sub = await resolveSubscription(ctx, input.name, { activeOnly: true });
  const date = input.date ? assertIsoDate(input.date) : today(ctx);
  const currency = input.currency === undefined ? sub.currency : normalizeCurrency(input.currency);
  if (currency !== sub.currency && input.amount === undefined) {
    throw new UserError(`${sub.name} is billed in ${sub.currency}; pass amount together with currency ${currency}.`);
  }
  const account = input.account ?? sub.account;
  if (!account) throw new UserError(`${sub.name} has no default account; pass account.`);

  const warnings: string[] = [];
  const { txs } = await loadTransactions(ctx);
  if (txs.some((t) => t.date === date && sameName(t.subscription, sub.name))) {
    warnings.push(`A payment for ${sub.name} on ${date} already exists; delete one with delete_transaction if it is a duplicate.`);
  }
  if (date <= addMonths(sub.next_due, -CYCLE_MONTHS[sub.cycle])) {
    warnings.push(
      `next_due was ${sub.next_due}, a full cycle after ${date}: this period may already be paid. Check list_transactions with subscription "${sub.name}".`,
    );
  }

  const transaction = await addTransaction(ctx, {
    kind: "expense",
    amount: input.amount ?? sub.amount,
    currency,
    category: sub.category,
    account,
    date,
    memo: input.memo ?? `Subscription ${sub.name}`,
    fx_rate: input.fx_rate,
    subscription: sub.name,
  });

  let nextDue = sub.next_due;
  if (input.advance !== false) {
    nextDue = nextDueAfter(sub);
    try {
      const rec = await ctx.vault.read(sub.path);
      setFields(rec.note, { next_due: nextDue });
      await ctx.vault.write(sub.path, rec.note);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new UserError(
        `Recorded ${transaction.path}, but could not move next_due of ${sub.name} (${msg}). Set it with update_subscription next_due ${nextDue}.`,
      );
    }
  }

  return {
    transaction,
    subscription: sub.name,
    previous_next_due: sub.next_due,
    next_due: nextDue,
    ...(warnings.length ? { warnings } : {}),
  };
}
