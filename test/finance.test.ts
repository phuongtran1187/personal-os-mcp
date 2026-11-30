import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import {
  addAccount,
  addTransaction,
  deleteTransaction,
  financeSummary,
  listAccounts,
  listTransactions,
  updateTransaction,
} from "../src/finance/service.js";
import { makeCtx } from "./helpers.js";

let ctx: Ctx;
let root: string;
let fxCalls: Array<[string, string]>;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ ctx, root, fxCalls, cleanup } = await makeCtx());
  await addAccount(ctx, { name: "Cash" });
  await addAccount(ctx, { name: "Visa", currency: "usd", opening_balance: 100 });
});
afterEach(async () => cleanup());

describe("accounts", () => {
  it("rejects duplicates case-insensitively", async () => {
    await expect(addAccount(ctx, { name: "cash" })).rejects.toThrow(/already exists/);
  });
});

describe("addTransaction", () => {
  it("writes a VND expense with canonical category/account and no FX fetch", async () => {
    const t = await addTransaction(ctx, { kind: "expense", amount: 85_000, category: "food", account: "cash", memo: "Ăn trưa" });
    expect(t).toMatchObject({ date: "2026-11-29", category: "Food", account: "Cash", fx_rate: 1, vnd: 85_000 });
    expect(t.path).toBe("Finance/Transactions/2026/11/2026-11-29-143205-an-trua.md");
    expect(fxCalls).toEqual([]);
    const text = await fs.readFile(path.join(root, t.path), "utf8");
    expect(text).toContain('account: "[[Finance/Accounts/Cash|Cash]]"');
  });

  it("uses account currency and fetches FX for the transaction date", async () => {
    const t = await addTransaction(ctx, { kind: "expense", amount: 12.499, category: "Entertainment", account: "Visa", date: "2026-11-02" });
    expect(t).toMatchObject({ currency: "USD", amount: 12.5, fx_rate: 25_000, fx_source: "stub 2026-11-02", vnd: 312_500 });
    expect(fxCalls).toEqual([["USD", "2026-11-02"]]);
  });

  it("respects a manual fx_rate", async () => {
    const t = await addTransaction(ctx, { kind: "income", amount: 10, currency: "USD", category: "Freelance", account: "Cash", fx_rate: 26_000 });
    expect(t).toMatchObject({ fx_source: "manual", vnd: 260_000 });
    expect(fxCalls).toEqual([]);
  });

  it("validates category per kind and account existence", async () => {
    await expect(addTransaction(ctx, { kind: "income", amount: 1, category: "Food", account: "Cash" })).rejects.toThrow(/Valid: Salary/);
    await expect(addTransaction(ctx, { kind: "expense", amount: 1, category: "Food", account: "Momo" })).rejects.toThrow(/Valid: Cash, Visa/);
    await expect(addTransaction(ctx, { kind: "expense", amount: 1, category: "Food", account: "Cash", date: "2026-13-01" })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it("does not collide when two transactions share a second", async () => {
    const a = await addTransaction(ctx, { kind: "expense", amount: 1, category: "Food", account: "Cash" });
    const b = await addTransaction(ctx, { kind: "expense", amount: 2, category: "Food", account: "Cash" });
    expect(a.path).not.toBe(b.path);
  });
});

describe("updateTransaction", () => {
  it("keeps user edits and only refetches FX when currency/date change", async () => {
    const t = await addTransaction(ctx, { kind: "expense", amount: 10, category: "Food", account: "Visa" });
    const abs = path.join(root, t.path);
    await fs.writeFile(abs, (await fs.readFile(abs, "utf8")).replace("---\n", "---\nmood: happy\n") + "My notes\n");

    fxCalls.length = 0;
    const u1 = await updateTransaction(ctx, { path: t.path, amount: 20 });
    expect(u1.vnd).toBe(500_000);
    expect(fxCalls).toEqual([]);

    const u2 = await updateTransaction(ctx, { path: t.path, date: "2026-11-01", memo: "" });
    expect(fxCalls).toEqual([["USD", "2026-11-01"]]);
    expect(u2.memo).toBeUndefined();

    const text = await fs.readFile(abs, "utf8");
    expect(text).toContain("mood: happy");
    expect(text).toContain("My notes");
  });

  it("rejects paths outside the transactions folder", async () => {
    await expect(updateTransaction(ctx, { path: "System/Config.md", amount: 1 })).rejects.toThrow(/Not a transaction/);
    await expect(deleteTransaction(ctx, "Finance/Transactions/../Accounts/Cash.md")).rejects.toThrow(/Not a transaction/);
  });
});

describe("queries", () => {
  beforeEach(async () => {
    await addTransaction(ctx, { kind: "income", amount: 20_000_000, category: "Salary", account: "Cash", date: "2026-11-05" });
    await addTransaction(ctx, { kind: "expense", amount: 85_000, category: "Food", account: "Cash", date: "2026-11-10" });
    await addTransaction(ctx, { kind: "expense", amount: 15, category: "Entertainment", account: "Visa", date: "2026-11-12" });
    await addTransaction(ctx, { kind: "expense", amount: 50_000, category: "Food", account: "Cash", date: "2026-10-31" });
  });

  it("summarizes a month in VND", async () => {
    const s = await financeSummary(ctx, { month: "2026-11" });
    expect(s).toMatchObject({
      period: { from: "2026-11-01", to: "2026-11-30" },
      transaction_count: 3,
      income_vnd: 20_000_000,
      expense_vnd: 460_000,
      net_vnd: 19_540_000,
    });
    expect(s.expense_by_category[0]).toEqual({ category: "Entertainment", vnd: 375_000, percent: 81.5 });
    expect(s.top_expenses).toHaveLength(2);
  });

  it("defaults to the current month and reports incomplete manual notes", async () => {
    await fs.writeFile(path.join(root, "Finance/Transactions/manual.md"), "---\ndate: 2026-11-20\nkind: expense\namount:\n---\n");
    const s = await financeSummary(ctx);
    expect(s.period.from).toBe("2026-11-01");
    expect(s.incomplete).toEqual([{ path: "Finance/Transactions/manual.md", reason: "missing or invalid amount" }]);
  });

  it("lists with filters, newest first", async () => {
    const r = await listTransactions(ctx, { category: "food" });
    expect(r.transactions.map((t) => t.date)).toEqual(["2026-11-10", "2026-10-31"]);
  });

  it("computes balances per account currency", async () => {
    const accounts = await listAccounts(ctx);
    expect(accounts.find((a) => a.name === "Cash")?.balance).toBe(20_000_000 - 85_000 - 50_000);
    expect(accounts.find((a) => a.name === "Visa")?.balance).toBe(85);
  });

  it("delete moves to .trash and drops from summaries", async () => {
    const { transactions } = await listTransactions(ctx, { category: "Entertainment" });
    const res = await deleteTransaction(ctx, transactions[0]!.path);
    expect(res.trashed_to.startsWith(".trash/")).toBe(true);
    expect((await financeSummary(ctx, { month: "2026-11" })).expense_vnd).toBe(85_000);
  });
});
