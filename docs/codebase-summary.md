# Codebase Summary

Module map for `personal-os-mcp`, a TypeScript stdio MCP server over an Obsidian vault. Last updated: 2026-12-04.

## Root

| Path | Purpose |
|---|---|
| `package.json` | Scripts (`build`, `dev`, `typecheck`, `test`, `init-vault`), `bin` → `dist/index.js`, Node `>=24`. |
| `tsconfig.json` | Strict TS, NodeNext modules; covers `src` and `test`. |
| `tsconfig.build.json` | Build config: `src` → `dist`. |
| `pnpm-lock.yaml` | Lockfile. |
| `.gitignore` | Ignores `node_modules/`, `dist/`, `.DS_Store`. |

## `src/`

| File | Purpose |
|---|---|
| `index.ts` | Entry point. Resolves vault, builds `Ctx`, registers tool groups, connects stdio. |
| `config.ts` | `resolveVaultRoot()` from `PERSONAL_OS_VAULT` (supports `~`); `DEFAULT_VAULT` (iCloud). |
| `context.ts` | `Ctx` type (`vault`, `rateToVnd`, `now`) and `today(ctx)`. |
| `tools/result.ts` | `run()`: wraps a tool body into JSON text, or an `isError` result carrying the message. |
| `tools/finance.ts` | MCP registration for 15 finance tools: accounts, transactions, transfers, subscriptions (zod schemas, descriptions). |
| `tools/habits.ts` | MCP registration for 4 habit tools. |
| `tools/projects.ts` | MCP registration for 6 project and task tools. |
| `tools/overview.ts` | MCP registration for `today_overview`. |
| `finance/common.ts` | Shared loading/matching: accounts (`loadAccounts`, `resolveAccount`), categories (`resolveCategory`), subscription model (`loadSubscriptions`, `resolveSubscription`, `CYCLES`), `matchOne`. |
| `finance/service.ts` | Accounts (add/update/list with balances), transactions (add/update/trash/list), `financeSummary`. |
| `finance/subscriptions.ts` | Subscriptions: add/update/list, `recordSubscriptionPayment` (linked expense + next_due advance), `dueSubscriptions`, VND cost estimates. |
| `finance/transfers.ts` | Transfers between own accounts (add/list/trash); excluded from income/expense. |
| `habits/service.ts` | Habit create/archive, `logHabit`, `habitStatus`; wires Daily template, Habits.base and `types.json`. |
| `projects/service.ts` | Projects and tasks: create/update, list, status and priority constants. |
| `overview/service.ts` | `todayOverview`: combines tasks, habits, due subscriptions and month-to-date finance. |
| `fx/rates.ts` | `createRateToVnd()`: dated FX sources with fallback, 5 s timeout, in-memory cache. |
| `vault/paths.ts` | Vault path guard, file-name sanitizing, ASCII slugs, wikilink helpers. |
| `vault/frontmatter.ts` | Parse and stringify notes (YAML `Document` plus body); `setFields`. |
| `vault/store.ts` | `Vault` class: read/write/create/rename/trash, atomic writes, folder scan. |
| `vault/settings.ts` | `loadFinanceSettings()`: category lists from `System/Config.md`. |
| `lib/dates.ts` | Local-time date helpers, ISO validation, month ranges, `addDays`, `addMonths` (clamped), `daysBetween`. |
| `lib/money.ts` | Currency code normalizing, rounding by ISO decimals, `toVnd`. |
| `lib/streaks.ts` | `computeStreaks()` for habit current and longest streaks. |
| `lib/errors.ts` | `UserError`: user-fixable errors returned to Claude as-is. |
| `scaffold/templates.ts` | Folder constants, vault file contents, Obsidian config, property types. |
| `scaffold/init-vault.ts` | `init-vault` CLI: idempotent scaffold of the vault. |

## `test/`

| File | Covers |
|---|---|
| `helpers.ts` | `makeCtx()`: temp vault, fixed clock, FX stub. |
| `vault.test.ts` | Path guard, frontmatter round-trip, atomic writes, trash. |
| `init-vault.test.ts` | Scaffold creation and idempotency. |
| `finance.test.ts` | Accounts, transactions, summaries. |
| `subscriptions.test.ts` | Subscriptions, payments, next_due cycles, transaction links, totals, overview. |
| `transfers.test.ts` | Transfers, balances, `updateAccount`. |
| `fx.test.ts` | FX source fallback, cache, failure messages. |
| `habits.test.ts` | Habit lifecycle, check-ins, dashboard and template wiring. |
| `projects.test.ts` | Projects, tasks, filters. |
| `streaks.test.ts` | Streak edge cases across month and year boundaries. |

## Generated, not tracked

- `dist/`: build output used by the MCP registration.
- `node_modules/`: installed by `pnpm install`.
