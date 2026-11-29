import { CONFIG_NOTE } from "../scaffold/templates.js";
import { UserError } from "../lib/errors.js";
import type { Vault } from "./store.js";

export interface FinanceSettings {
  expenseCategories: string[];
  incomeCategories: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : [];
}

/** Re-read on every call so edits made in Obsidian apply immediately. */
export async function loadFinanceSettings(vault: Vault): Promise<FinanceSettings> {
  if (!(await vault.exists(CONFIG_NOTE))) {
    throw new UserError(`${CONFIG_NOTE} is missing. Run \`pnpm init-vault\` in personal-os-mcp.`);
  }
  const { data } = await vault.read(CONFIG_NOTE);
  return {
    expenseCategories: stringList(data.expense_categories),
    incomeCategories: stringList(data.income_categories),
  };
}
