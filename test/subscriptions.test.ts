import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { addAccount, addTransaction, listTransactions, updateTransaction } from "../src/finance/service.js";
import {
  addSubscription,
  listSubscriptions,
  nextDueAfter,
  recordSubscriptionPayment,
  updateSubscription,
} from "../src/finance/subscriptions.js";
import { addMonths, daysBetween } from "../src/lib/dates.js";
import { todayOverview } from "../src/overview/service.js";
import { makeCtx } from "./helpers.js";

let ctx: Ctx;
let root: string;
let fxCalls: Array<[string, string]>;
let cleanup: () => Promise<void>;
const read = (rel: string) => fs.readFile(path.join(root, rel), "utf8");

beforeEach(async () => {
  // Clock: 2026-11-29.
  ({ ctx, root, fxCalls, cleanup } = await makeCtx());
  await addAccount(ctx, { name: "Momo" });
  await addAccount(ctx, { name: "VIB Visa Credit" });
});
afterEach(async () => cleanup());

const addFpt = () =>
  addSubscription(ctx, {
    name: "FPT Play",
    amount: 130_000,
    account: "momo",
    category: "entertainment",
    next_due: "2026-12-03",
    started: "2026-11-03",
  });
const addClaude = () =>
  addSubscription(ctx, {
    name: "Claude",
    amount: 111.111,
    currency: "usd",
    account: "VIB Visa Credit",
    category: "Bills",
    next_due: "2026-12-03",
  });

describe("date helpers", () => {
  it("adds months with clamping to the anchor day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1, 31)).toBe("2026-03-31");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-03", 1)).toBe("2027-01-03");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonths("2027-01-03", -1)).toBe("2026-12-03");
    expect(daysBetween("2026-11-29", "2026-12-03")).toBe(4);
    expect(daysBetween("2026-12-03", "2026-11-29")).toBe(-4);
  });

  it("keeps a month-end billing day across short months", () => {
    const sub = { next_due: "2026-01-31", started: "2025-12-31", cycle: "monthly" as const };
    const feb = nextDueAfter(sub);
    expect(feb).toBe("2026-02-28");
    expect(nextDueAfter({ ...sub, next_due: feb })).toBe("2026-03-31");
    // A billing day moved by hand (next_due not at month end) is kept as-is.
    expect(nextDueAfter({ ...sub, next_due: "2026-02-10" })).toBe("2026-03-10");
    expect(nextDueAfter({ next_due: "2026-12-03", cycle: "yearly" })).toBe("2027-12-03");
    expect(nextDueAfter({ next_due: "2026-12-03", cycle: "quarterly" })).toBe("2027-03-03");
  });
});

describe("addSubscription", () => {
  it("writes the note with canonical account/category and the account currency by default", async () => {
    const s = await addFpt();
    expect(s).toMatchObject({
      path: "Finance/Subscriptions/FPT Play.md",
      currency: "VND",
      cycle: "monthly",
      account: "Momo",
      category: "Entertainment",
      active: true,
      monthly_vnd_estimate: 130_000,
      yearly_vnd_estimate: 1_560_000,
    });
    const text = await read(s.path);
    expect(text).toContain('account: "[[Finance/Accounts/Momo|Momo]]"');
    expect(text).toContain("next_due: 2026-12-03");
    expect(fxCalls).toEqual([]);
  });

  it("rounds foreign amounts and estimates VND with today's rate", async () => {
    const s = await addClaude();
    expect(s).toMatchObject({ amount: 111.11, currency: "USD", monthly_vnd_estimate: 2_777_750, fx_rate: 25_000 });
    expect(fxCalls).toEqual([["USD", "2026-11-29"]]);
  });

  it("rejects duplicates, unknown account/category and bad dates", async () => {
    await addFpt();
    await expect(addFpt()).rejects.toThrow(/already exists/);
    const base = { name: "X", amount: 1, account: "Momo", category: "Bills", next_due: "2026-12-01" };
    await expect(addSubscription(ctx, { ...base, account: "ACB" })).rejects.toThrow(/Unknown account/);
    await expect(addSubscription(ctx, { ...base, category: "Salary" })).rejects.toThrow(/Unknown expense category/);
    await expect(addSubscription(ctx, { ...base, next_due: "2026-13-01" })).rejects.toThrow(/next_due must be YYYY-MM-DD/);
  });
});

describe("recordSubscriptionPayment", () => {
  it("creates a pre-filled, linked expense and moves next_due one cycle", async () => {
    await addFpt();
    const r = await recordSubscriptionPayment(ctx, { name: "fpt play", date: "2026-12-03" });
    expect(r.transaction).toMatchObject({
      kind: "expense",
      amount: 130_000,
      currency: "VND",
      account: "Momo",
      category: "Entertainment",
      memo: "Subscription FPT Play",
      subscription: "FPT Play",
      vnd: 130_000,
    });
    expect(r).toMatchObject({ previous_next_due: "2026-12-03", next_due: "2027-01-03" });
    expect(r.warnings).toBeUndefined();
    expect(await read(r.transaction.path)).toContain('subscription: "[[Finance/Subscriptions/FPT Play|FPT Play]]"');
    expect(await read("Finance/Subscriptions/FPT Play.md")).toContain("next_due: 2027-01-03");
  });

  it("fetches FX for USD on the payment date and accepts overrides", async () => {
    await addClaude();
    const r = await recordSubscriptionPayment(ctx, { name: "Claude", date: "2026-12-03" });
    expect(r.transaction).toMatchObject({ amount: 111.11, currency: "USD", fx_rate: 25_000, vnd: 2_777_750, account: "VIB Visa Credit" });
    expect(fxCalls.at(-1)).toEqual(["USD", "2026-12-03"]);

    const r2 = await recordSubscriptionPayment(ctx, { name: "Claude", date: "2027-01-03", fx_rate: 26_000, advance: false });
    expect(r2.transaction).toMatchObject({ fx_rate: 26_000, fx_source: "manual", vnd: 2_888_860 });
    expect(r2.next_due).toBe("2027-01-03");

    const r3 = await recordSubscriptionPayment(ctx, { name: "Claude", date: "2027-01-04", amount: 2_950_000, currency: "VND" });
    expect(r3.transaction).toMatchObject({ amount: 2_950_000, currency: "VND", vnd: 2_950_000 });
    await expect(recordSubscriptionPayment(ctx, { name: "Claude", currency: "VND" })).rejects.toThrow(/pass amount/);
  });

  it("warns when the period looks already paid", async () => {
    await addFpt();
    await recordSubscriptionPayment(ctx, { name: "FPT Play", date: "2026-12-03" });
    const again = await recordSubscriptionPayment(ctx, { name: "FPT Play", date: "2026-12-03" });
    expect(again.warnings).toHaveLength(2);
    expect(again.next_due).toBe("2027-02-03");
  });

  it("rejects cancelled and unknown subscriptions", async () => {
    await addFpt();
    await updateSubscription(ctx, { name: "FPT Play", active: false });
    await expect(recordSubscriptionPayment(ctx, { name: "FPT Play" })).rejects.toThrow(/is cancelled. Reactivate/);
    await expect(recordSubscriptionPayment(ctx, { name: "Netflix" })).rejects.toThrow(/Unknown subscription "Netflix"/);
  });
});

describe("updateSubscription", () => {
  it("cancels with today's date, reactivates and clears it", async () => {
    await addFpt();
    expect(await updateSubscription(ctx, { name: "FPT Play", active: false })).toMatchObject({
      active: false,
      cancelled_at: "2026-11-29",
    });
    const back = await updateSubscription(ctx, { name: "FPT Play", active: true });
    expect(back.active).toBe(true);
    expect(back.cancelled_at).toBeUndefined();
    expect(
      await updateSubscription(ctx, { name: "FPT Play", active: false, cancelled_at: "2026-11-20" }),
    ).toMatchObject({ cancelled_at: "2026-11-20" });
  });

  it("changes price, cycle and due date; keeps unknown properties", async () => {
    await addFpt();
    const p = "Finance/Subscriptions/FPT Play.md";
    await fs.writeFile(path.join(root, p), (await read(p)).replace("cycle:", "plan: Max\ncycle:") + "Notes\n");
    const s = await updateSubscription(ctx, { name: "FPT Play", amount: 1_200_000, cycle: "yearly", next_due: "2027-06-01" });
    expect(s).toMatchObject({ amount: 1_200_000, cycle: "yearly", next_due: "2027-06-01" });
    const text = await read(p);
    expect(text).toContain("plan: Max");
    expect(text).toContain("Notes");
  });

  it("rejects cancelled_at on an active subscription", async () => {
    await addFpt();
    await expect(updateSubscription(ctx, { name: "FPT Play", cancelled_at: "2026-11-20" })).rejects.toThrow(/pass active: false/);
  });
});

describe("listSubscriptions", () => {
  it("totals active subscriptions in VND and summarizes payments", async () => {
    await addFpt();
    await addClaude();
    await addSubscription(ctx, { name: "iCloud", amount: 1_200_000, cycle: "yearly", account: "Momo", category: "Bills", next_due: "2027-03-01" });
    const paid = await recordSubscriptionPayment(ctx, { name: "Claude", date: "2026-11-03", fx_rate: 26_000 });
    expect(paid.warnings).toHaveLength(1); // a full cycle before next_due

    const l = await listSubscriptions(ctx);
    expect(l.active_count).toBe(3);
    // Claude uses its last payment's rate (26,000), not the stub's 25,000.
    expect(l.monthly_total_vnd).toBe(130_000 + 2_888_860 + 100_000);
    expect(l.yearly_total_vnd).toBe(1_560_000 + 34_666_320 + 1_200_000);
    const claude = l.subscriptions.find((s) => s.name === "Claude")!;
    expect(claude).toMatchObject({
      next_due: "2027-01-03",
      days_until_due: 35,
      paid_count: 1,
      paid_total_vnd: 2_888_860,
      last_paid: "2026-11-03",
      fx_source: "last payment 2026-11-03",
    });
    expect(l.due_soon.map((d) => d.name)).toEqual(["FPT Play"]);
    expect(l.subscriptions.map((s) => s.name)).toEqual(["FPT Play", "Claude", "iCloud"]);
  });

  it("reports overdue, hides cancelled from lists and totals", async () => {
    await addFpt();
    await addSubscription(ctx, { name: "Old", amount: 50_000, account: "Momo", category: "Bills", next_due: "2026-11-20" });
    let l = await listSubscriptions(ctx, { due_within_days: 7 });
    expect(l.overdue).toMatchObject([{ name: "Old", days_until_due: -9 }]);
    expect(l.due_soon.map((d) => d.name)).toEqual(["FPT Play"]);

    await updateSubscription(ctx, { name: "Old", active: false });
    l = await listSubscriptions(ctx);
    expect(l.subscriptions.map((s) => s.name)).toEqual(["FPT Play"]);
    expect(l.monthly_total_vnd).toBe(130_000);
    expect(l.overdue).toEqual([]);
    const all = await listSubscriptions(ctx, { include_cancelled: true });
    expect(all.subscriptions.map((s) => s.name)).toEqual(["FPT Play", "Old"]);
    expect(all.monthly_total_vnd).toBe(130_000);
  });

  it("flags payments linked to a missing subscription", async () => {
    await addFpt();
    const t = await addTransaction(ctx, { kind: "expense", amount: 1, category: "Bills", account: "Momo", subscription: "FPT Play" });
    await fs.rm(path.join(root, "Finance/Subscriptions/FPT Play.md"));
    const l = await listSubscriptions(ctx);
    expect(l.incomplete).toEqual([{ path: t.path, reason: 'links to unknown subscription "FPT Play"' }]);
  });

  it("leaves the estimate empty when FX fails", async () => {
    await addAccount(ctx, { name: "Wise", currency: "EUR" });
    ctx.rateToVnd = async () => {
      throw new Error("offline");
    };
    const s = await addSubscription(ctx, { name: "Spotify", amount: 10, account: "Wise", category: "Entertainment", next_due: "2026-12-10" });
    expect(s).toMatchObject({ monthly_vnd_estimate: null, fx_error: "offline" });
    expect((await listSubscriptions(ctx)).monthly_total_vnd).toBe(0);
  });
});

describe("transaction link", () => {
  it("links on add without moving next_due, filters, and unlinks on update", async () => {
    await addFpt();
    const t = await addTransaction(ctx, {
      kind: "expense",
      amount: 130_000,
      category: "Entertainment",
      account: "Momo",
      subscription: "fpt play",
    });
    expect(t.subscription).toBe("FPT Play");
    expect((await listSubscriptions(ctx)).subscriptions[0]).toMatchObject({ next_due: "2026-12-03", paid_count: 1 });
    await addTransaction(ctx, { kind: "expense", amount: 1, category: "Food", account: "Momo" });

    expect((await listTransactions(ctx, { subscription: "FPT PLAY" })).total_matched).toBe(1);
    const unlinked = await updateTransaction(ctx, { path: t.path, subscription: "" });
    expect(unlinked.subscription).toBeUndefined();
    expect(await read(t.path)).toContain("subscription: null");
    expect((await listTransactions(ctx, { subscription: "FPT Play" })).total_matched).toBe(0);

    const relinked = await updateTransaction(ctx, { path: t.path, subscription: "FPT Play" });
    expect(relinked.subscription).toBe("FPT Play");
  });

  it("links existing transactions to cancelled subscriptions (backfill)", async () => {
    await addFpt();
    await updateSubscription(ctx, { name: "FPT Play", active: false });
    const t = await addTransaction(ctx, { kind: "expense", amount: 1, category: "Entertainment", account: "Momo" });
    expect((await updateTransaction(ctx, { path: t.path, subscription: "FPT Play" })).subscription).toBe("FPT Play");
  });

  it("only allows expenses to link", async () => {
    await addFpt();
    await expect(
      addTransaction(ctx, { kind: "income", amount: 1, category: "Salary", account: "Momo", subscription: "FPT Play" }),
    ).rejects.toThrow(/Only expenses/);
    const t = await addTransaction(ctx, { kind: "expense", amount: 1, category: "Bills", account: "Momo", subscription: "FPT Play" });
    await expect(updateTransaction(ctx, { path: t.path, kind: "income", category: "Salary" })).rejects.toThrow(/Only expenses/);
    await expect(updateTransaction(ctx, { path: t.path, subscription: "Netflix" })).rejects.toThrow(/Unknown subscription/);
  });

  it("keeps an untouched link when its subscription note is gone", async () => {
    await addFpt();
    const t = await addTransaction(ctx, { kind: "expense", amount: 1, category: "Bills", account: "Momo", subscription: "FPT Play" });
    await fs.rm(path.join(root, "Finance/Subscriptions/FPT Play.md"));
    expect((await updateTransaction(ctx, { path: t.path, amount: 2 })).subscription).toBe("FPT Play");
  });
});

describe("todayOverview subscriptions", () => {
  it("lists overdue and due within 3 days, not later ones or cancelled", async () => {
    await addSubscription(ctx, { name: "Soon", amount: 1, account: "Momo", category: "Bills", next_due: "2026-12-02" });
    await addSubscription(ctx, { name: "Late", amount: 1, account: "Momo", category: "Bills", next_due: "2026-11-28" });
    await addSubscription(ctx, { name: "Later", amount: 1, account: "Momo", category: "Bills", next_due: "2026-12-03" });
    await addSubscription(ctx, { name: "Gone", amount: 1, account: "Momo", category: "Bills", next_due: "2026-11-01" });
    await updateSubscription(ctx, { name: "Gone", active: false });
    const o = await todayOverview(ctx);
    expect(o.subscriptions_due.map((s) => [s.name, s.days_until_due])).toEqual([
      ["Late", -1],
      ["Soon", 3],
    ]);
  });
});
