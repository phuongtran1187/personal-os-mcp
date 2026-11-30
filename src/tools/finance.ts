import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Ctx } from "../context.js";
import {
  addAccount,
  addTransaction,
  deleteTransaction,
  financeSummary,
  listAccounts,
  listTransactions,
  updateAccount,
  updateTransaction,
} from "../finance/service.js";
import { addTransfer, deleteTransfer, listTransfers } from "../finance/transfers.js";
import { run } from "./result.js";

const date = z.string().describe("YYYY-MM-DD");
const kind = z.enum(["expense", "income"]);

export function registerFinanceTools(server: McpServer, ctx: Ctx): void {
  server.registerTool(
    "add_account",
    {
      description: "Create a money account (cash, bank, card, e-wallet). Transactions must reference an account.",
      inputSchema: {
        name: z.string().describe('Display name, e.g. "Cash", "Vietcombank", "Visa"'),
        currency: z.string().optional().describe("ISO code, default VND"),
        opening_balance: z.number().optional().describe("Balance before tracking started, in the account currency"),
      },
    },
    (args) => run(() => addAccount(ctx, args)),
  );

  server.registerTool(
    "list_accounts",
    {
      description:
        "List accounts with current balance (opening balance + income − expenses ± transfers). " +
        "A negative credit-card balance is the amount owed. Archived accounts are hidden unless include_archived.",
      inputSchema: { include_archived: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listAccounts(ctx, args)),
  );

  server.registerTool(
    "update_account",
    {
      description:
        "Edit an account: opening balance (credit card owed at start = negative), archive/unarchive, or currency " +
        "(only while it has no transactions/transfers). Accounts can't be renamed: archive and add a new one.",
      inputSchema: {
        name: z.string(),
        opening_balance: z.number().optional().describe("In the account currency"),
        archived: z.boolean().optional(),
        currency: z.string().optional().describe("ISO code"),
      },
    },
    (args) => run(() => updateAccount(ctx, args)),
  );

  server.registerTool(
    "add_transaction",
    {
      description:
        "Record an expense or income. Non-VND amounts get the day's FX rate to VND fetched and stored automatically. " +
        "Vietnamese shorthand: 85k = 85000, 1tr/1m = 1000000. Category must be one from System/Config.md; " +
        "if unsure, call with a best guess and the error lists valid categories. " +
        "Moving money between own accounts (paying a credit card, topping up Momo, 'trả thẻ', 'nạp ví') is NOT an expense: use add_transfer.",
      inputSchema: {
        kind,
        amount: z.number().positive().describe("In the transaction currency"),
        category: z.string(),
        account: z.string().describe("Account name"),
        currency: z.string().optional().describe("ISO code; defaults to the account currency"),
        date: date.optional().describe("YYYY-MM-DD, default today"),
        memo: z.string().optional().describe("Short description, e.g. 'lunch with team'"),
        fx_rate: z.number().positive().optional().describe("Manual VND per 1 unit; skips fetching"),
      },
    },
    (args) => run(() => addTransaction(ctx, args)),
  );

  server.registerTool(
    "update_transaction",
    {
      description:
        "Change fields of a transaction (path from add/list). Only given fields change; notes and extra properties are kept. " +
        "Changing currency or date re-fetches the FX rate unless fx_rate is given. Pass memo '' to clear it.",
      inputSchema: {
        path: z.string(),
        kind: kind.optional(),
        amount: z.number().positive().optional(),
        category: z.string().optional(),
        account: z.string().optional(),
        currency: z.string().optional(),
        date: date.optional(),
        memo: z.string().optional(),
        fx_rate: z.number().positive().optional(),
      },
    },
    (args) => run(() => updateTransaction(ctx, args)),
  );

  server.registerTool(
    "delete_transaction",
    {
      description: "Move a transaction to the vault's .trash folder (recoverable).",
      inputSchema: { path: z.string() },
      annotations: { destructiveHint: true },
    },
    ({ path }) => run(() => deleteTransaction(ctx, path)),
  );

  server.registerTool(
    "list_transactions",
    {
      description: "List transactions, newest first, with VND value. Filters are optional and combine with AND.",
      inputSchema: {
        from: date.optional(),
        to: date.optional(),
        kind: kind.optional(),
        category: z.string().optional(),
        account: z.string().optional(),
        limit: z.number().int().positive().max(500).optional().describe("Default 50"),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listTransactions(ctx, args)),
  );

  server.registerTool(
    "finance_summary",
    {
      description:
        "Income, expenses and net in VND for a month (default: current) or a from/to range, " +
        "broken down by category and account, plus the top 5 expenses.",
      inputSchema: {
        month: z.string().optional().describe("YYYY-MM"),
        from: date.optional(),
        to: date.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => financeSummary(ctx, args)),
  );

  server.registerTool(
    "add_transfer",
    {
      description:
        "Move money between own accounts: credit-card payment ('trả thẻ VIB 2tr từ ACB'), e-wallet top-up ('nạp Momo 500k'), " +
        "cash withdrawal. Changes both balances; never counted as income or expense. " +
        "Amount is in the source account currency; if the accounts' currencies differ, pass to_amount (amount received).",
      inputSchema: {
        from: z.string().describe("Source account name"),
        to: z.string().describe("Destination account name"),
        amount: z.number().positive(),
        date: date.optional().describe("YYYY-MM-DD, default today"),
        memo: z.string().optional(),
        to_amount: z.number().positive().optional().describe("Only for cross-currency transfers, in the destination currency"),
      },
    },
    (args) => run(() => addTransfer(ctx, args)),
  );

  server.registerTool(
    "list_transfers",
    {
      description: "List transfers between accounts, newest first. from/to are dates; account matches either side.",
      inputSchema: {
        from: date.optional(),
        to: date.optional(),
        account: z.string().optional(),
        limit: z.number().int().positive().max(500).optional().describe("Default 50"),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listTransfers(ctx, args)),
  );

  server.registerTool(
    "delete_transfer",
    {
      description: "Move a transfer (path from add/list) to the vault's .trash folder (recoverable).",
      inputSchema: { path: z.string() },
      annotations: { destructiveHint: true },
    },
    ({ path }) => run(() => deleteTransfer(ctx, path)),
  );
}
