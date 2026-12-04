# System Architecture

Last updated: 2026-12-04.

## Overview

The vault is the database: plain markdown files in an iCloud-synced folder, read and rendered by Obsidian. The MCP server is the only writer that enforces rules (validation, FX, derived fields, streaks). Claude talks to it over stdio.

```
Claude Code ──stdio (JSON-RPC)──▶ personal-os-mcp (src/index.ts)
                                   │ registerXTools(server, ctx)
                                   ▼
                    src/tools/*.ts     zod input schemas, run() wrapper
                                   │
                                   ▼
                    src/<domain>/service.ts   business rules
                       │                    │
                       ▼                    ▼
              vault layer (src/vault)   fx/rates.ts (HTTPS, cache)
                       │
                       ▼
     iCloud folder "Phuong OS" ──sync──▶ Obsidian (Mac, iPhone)
                                         └─ Bases dashboards (Dashboards/*.base)
```

## Startup

`src/index.ts`:

1. `resolveVaultRoot()` reads `PERSONAL_OS_VAULT` (or the iCloud default). If the folder is missing, it logs to stderr and exits 1.
2. Builds `Ctx = { vault: new Vault(root), rateToVnd: createRateToVnd(), now: () => new Date() }`.
3. Registers four tool groups on one `McpServer` named `personal-os`.
4. Connects `StdioServerTransport`. Stdout carries only MCP messages; logs go to stderr.

## Request flow

1. Tool handler (`src/tools/*.ts`) validates arguments with zod.
2. It calls a service function, wrapped by `run()` (`src/tools/result.ts`).
3. The service reads the vault, applies rules, and writes through `Vault`.
4. `run()` returns pretty-printed JSON. A `UserError` becomes an `isError` result with its message; any other error is also returned as a message, and logged to stderr.

## Vault layer (`src/vault/`)

- **Path guard** (`paths.ts`): `resolveInVault()` rejects absolute paths and anything resolving outside the vault root.
- **Frontmatter** (`frontmatter.ts`): the `---` block is parsed with the `yaml` library into a `Document`, which keeps comments, key order and unknown keys. The body is kept verbatim. `setFields()` ignores `undefined` (leave unchanged) and writes `null` as an empty property.
- **Atomic writes** (`store.ts`): `writeText` writes `.<name>.<hex>.tmp` in the same folder, then renames it over the target. `create()` fails if the file exists. `rename()` fails instead of overwriting, and handles case-only renames on macOS.
- **Trash, not delete**: `trash()` moves a note to `.trash/`.
- **iCloud reads**: each read has a 10 s `AbortSignal` timeout, because evicted iCloud files download on access and can stall.
- **Scans**: `scan(folder)` reads with `Promise.allSettled`. A broken note is reported under `incomplete` or `skipped`, and does not fail the tool.
- **Settings** (`settings.ts`): category lists come from `System/Config.md`, re-read on every call so edits in Obsidian apply immediately.

## Money and dates

- `rateToVnd` is injected through `Ctx`. Production uses `createRateToVnd()` (`src/fx/rates.ts`): dated sources, then latest, each with a 5 s timeout, with an in-memory cache keyed by currency and date. VND returns 1 with no fetch.
- VND values are computed, never stored: `toVnd = round(amount × fx_rate)`, matching the Bases formula `formula.vnd`.
- "Today" comes from `ctx.now()` in the system's local time (`lib/dates.ts`), so tests can fix the clock.

## Dashboards

Dashboards are Obsidian Bases files (`Dashboards/*.base`) written by `init-vault` from `src/scaffold/templates.ts`. Each base filters on a folder and computes columns; the Finance base defines `formula.vnd`, which the server mirrors. Tools only edit a dashboard when wiring a new habit (below).

`Subscriptions.base` spans two folders: its `Active` and `All` views read `Finance/Subscriptions`, and its `Payments` view reads `Finance/Transactions` filtered to notes with a `subscription` link, grouped by it, with its own copy of `formula.vnd`. `init-vault` only creates missing files, so on an existing vault the Home embed for it is added by hand.

## Subscriptions

A subscription note holds the plan (amount per cycle, next due date, default account and category); payments are ordinary expense transactions with a `subscription` wikilink, so balances, `finance_summary` and the Finance dashboard need no special case. `record_subscription_payment` creates that transaction through `addTransaction` (same FX path) and then writes the new `next_due`; if the second write fails the error names the created transaction. `list_subscriptions` estimates VND cost with the FX rate of the latest linked payment, falling back to today's rate, and returns a null estimate instead of failing when FX is unavailable. `today_overview` uses `dueSubscriptions()`, which never fetches FX.

## Habit wiring (`create_habit`)

`createHabit()` in `src/habits/service.ts` does this, in order. Each step is idempotent, so a retry repairs a half-finished create:

1. Creates `Habits/<Name>.md` with `key: habit-<slug>`, `active: true`, `created`. An archived habit with the same name is reactivated instead.
2. Adds `habit-<slug>: false` to `System/Templates/Daily.md`, so Daily notes created from the template get the key.
3. Adds the column `note.habit-<slug>` to the `order` list and a `Checked` summary to the `Last 30 days` view in `Dashboards/Habits.base`. The check accepts the plain key too, because Obsidian rewrites `note.x` as `x` on save.
4. Adds `habit-<slug>: checkbox` to `.obsidian/types.json`, so Obsidian shows a toggle on mobile.

Steps 2 to 4 report what they changed in the tool result (`updated`). If `.obsidian/types.json` cannot be parsed, step 4 is skipped and the file is left alone.

Daily notes are written by `log_habit`, which creates them from the Daily template when missing. Its `date` and `title` placeholders are filled in.

## Test seam

Services take `Ctx`, so tests need no mocks of the file system or network. `test/helpers.ts#makeCtx()` creates a temp vault with `initVault`, a fixed clock, and an FX stub. The production wiring lives only in `src/index.ts`.

## Limits

- Single user, single machine. One server process per Claude Code session.
- No locking. Obsidian and the server can write the same file; the last write wins.
- Renames do not rewrite links.
