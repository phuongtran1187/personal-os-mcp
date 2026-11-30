import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { addAccount, addTransaction, financeSummary, listAccounts, updateAccount } from "../src/finance/service.js";
import { addTransfer, deleteTransfer, listTransfers } from "../src/finance/transfers.js";
import { makeCtx } from "./helpers.js";

let ctx: Ctx;
let root: string;
let cleanup: () => Promise<void>;
const balance = async (name: string) => (await listAccounts(ctx, { include_archived: true })).find((a) => a.name === name)?.balance;

beforeEach(async () => {
  ({ ctx, root, cleanup } = await makeCtx());
  await addAccount(ctx, { name: "ACB Debit", opening_balance: 10_000_000 });
  await addAccount(ctx, { name: "VIB Visa Credit", opening_balance: -3_000_000 });
  await addAccount(ctx, { name: "Wise USD", currency: "USD" });
});
afterEach(async () => cleanup());

describe("addTransfer", () => {
  it("moves money between accounts without touching income/expense", async () => {
    await addTransaction(ctx, { kind: "expense", amount: 3_000_000, category: "Shopping", account: "VIB Visa Credit" });
    const t = await addTransfer(ctx, { from: "acb debit", to: "vib visa credit", amount: 5_000_000, memo: "Trả thẻ VIB" });
    expect(t).toMatchObject({
      path: "Finance/Transfers/2026/11/2026-11-29-143205-tra-the-vib.md",
      from: "ACB Debit",
      to: "VIB Visa Credit",
      currency: "VND",
    });
    expect(t.to_amount).toBeUndefined();
    const text = await fs.readFile(path.join(root, t.path), "utf8");
    expect(text).toContain('from_account: "[[Finance/Accounts/ACB Debit|ACB Debit]]"');
    expect(text).not.toContain("to_amount");

    expect(await balance("ACB Debit")).toBe(5_000_000);
    expect(await balance("VIB Visa Credit")).toBe(-1_000_000);
    const s = await financeSummary(ctx);
    expect(s).toMatchObject({ expense_vnd: 3_000_000, income_vnd: 0, transaction_count: 1 });
  });

  it("requires to_amount only across currencies", async () => {
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "Wise USD", amount: 2_600_000 })).rejects.toThrow(/pass to_amount/);
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "VIB Visa Credit", amount: 1, to_amount: 1 })).rejects.toThrow(
      /only for cross-currency/,
    );
    await addTransfer(ctx, { from: "ACB Debit", to: "Wise USD", amount: 2_600_000, to_amount: 99.999 });
    expect(await balance("ACB Debit")).toBe(7_400_000);
    expect(await balance("Wise USD")).toBe(100);
  });

  it("rejects same, unknown and archived accounts and bad dates", async () => {
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "acb debit", amount: 1 })).rejects.toThrow(/different/);
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "Momo", amount: 1 })).rejects.toThrow(/Unknown account "Momo"/);
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "Wise USD", amount: 1, to_amount: 1, date: "2026-02-30" })).rejects.toThrow(
      /YYYY-MM-DD/,
    );
    await updateAccount(ctx, { name: "VIB Visa Credit", archived: true });
    await expect(addTransfer(ctx, { from: "ACB Debit", to: "VIB Visa Credit", amount: 1 })).rejects.toThrow(/"VIB Visa Credit" is archived/);
  });
});

describe("listTransfers / deleteTransfer", () => {
  it("filters by date and either side, reports incomplete manual notes, deletes to trash", async () => {
    await addTransfer(ctx, { from: "ACB Debit", to: "VIB Visa Credit", amount: 1_000_000, date: "2026-11-01" });
    const t2 = await addTransfer(ctx, { from: "VIB Visa Credit", to: "ACB Debit", amount: 200_000, date: "2026-11-20" });
    await fs.writeFile(path.join(root, "Finance/Transfers/manual.md"), "---\ndate: 2026-11-21\namount: 5\n---\n");

    const all = await listTransfers(ctx, { account: "vib visa credit" });
    expect(all.transfers.map((t) => t.date)).toEqual(["2026-11-20", "2026-11-01"]);
    expect(all.incomplete).toEqual([{ path: "Finance/Transfers/manual.md", reason: "missing from_account or to_account" }]);
    expect((await listTransfers(ctx, { from: "2026-11-10" })).total_matched).toBe(1);

    await expect(deleteTransfer(ctx, "Finance/Transactions/x.md")).rejects.toThrow(/Not a transfer/);
    await expect(deleteTransfer(ctx, "Finance/Transfers/../Accounts/ACB Debit.md")).rejects.toThrow(/Not a transfer/);
    expect((await deleteTransfer(ctx, t2.path)).trashed_to.startsWith(".trash/")).toBe(true);
    expect(await balance("ACB Debit")).toBe(9_000_000);
  });

  it("counts a hand-made phone transfer written with plain [[links]]", async () => {
    await fs.mkdir(path.join(root, "Finance/Transfers/2026/11"), { recursive: true });
    await fs.writeFile(
      path.join(root, "Finance/Transfers/2026/11/phone.md"),
      '---\ndate: "2026-11-15"\nfrom_account: "[[ACB Debit]]"\nto_account: "[[VIB Visa Credit]]"\namount: 500000\ncurrency: VND\nto_amount:\nmemo:\n---\n',
    );
    expect(await balance("ACB Debit")).toBe(9_500_000);
    expect(await balance("VIB Visa Credit")).toBe(-2_500_000);
  });
});

describe("updateAccount", () => {
  it("sets opening balance, archives (hidden by default) and unarchives", async () => {
    const a = await updateAccount(ctx, { name: "acb debit", opening_balance: 1_234_567.4 });
    expect(a.opening_balance).toBe(1_234_567);
    await updateAccount(ctx, { name: "Wise USD", archived: true });
    expect((await listAccounts(ctx)).map((x) => x.name)).toEqual(["ACB Debit", "VIB Visa Credit"]);
    expect((await listAccounts(ctx, { include_archived: true })).find((x) => x.name === "Wise USD")?.archived).toBe(true);
    expect((await updateAccount(ctx, { name: "Wise USD", archived: false })).archived).toBe(false);
  });

  it("changes currency only while the account is unused, and keeps user edits", async () => {
    const abs = path.join(root, "Finance/Accounts/Wise USD.md");
    await fs.appendFile(abs, "Opened 2025\n");
    expect(await updateAccount(ctx, { name: "Wise USD", currency: "eur" })).toMatchObject({ currency: "EUR", opening_balance: 0 });
    expect(await fs.readFile(abs, "utf8")).toContain("Opened 2025");

    await addTransfer(ctx, { from: "ACB Debit", to: "VIB Visa Credit", amount: 1 });
    await expect(updateAccount(ctx, { name: "ACB Debit", currency: "USD" })).rejects.toThrow(/1 transaction\(s\)\/transfer\(s\)/);
    await expect(updateAccount(ctx, { name: "Nope" })).rejects.toThrow(/Renaming isn't supported/);
  });

  it("requires an explicit opening balance when changing currency of a funded account", async () => {
    await updateAccount(ctx, { name: "Wise USD", opening_balance: 100 });
    await expect(updateAccount(ctx, { name: "Wise USD", currency: "EUR" })).rejects.toThrow(/pass opening_balance in EUR/);
    expect(await updateAccount(ctx, { name: "Wise USD", currency: "EUR", opening_balance: 92 })).toMatchObject({
      currency: "EUR",
      opening_balance: 92,
    });
  });

  it("excludes a cross-currency phone transfer without to_amount instead of corrupting the balance", async () => {
    await fs.mkdir(path.join(root, "Finance/Transfers"), { recursive: true });
    await fs.writeFile(
      path.join(root, "Finance/Transfers/x.md"),
      '---\ndate: "2026-11-15"\nfrom_account: "[[ACB Debit]]"\nto_account: "[[Wise USD]]"\namount: 2600000\ncurrency: VND\n---\n',
    );
    const wise = (await listAccounts(ctx)).find((a) => a.name === "Wise USD");
    expect(wise).toMatchObject({ balance: 0, excluded_other_currency_transfers: 1 });
    expect(await balance("ACB Debit")).toBe(7_400_000);
  });
});
