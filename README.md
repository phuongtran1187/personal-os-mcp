# personal-os-mcp

Local stdio MCP server that lets Claude read and write a personal OS Obsidian vault: **finance, habits, projects and tasks**.

The vault is plain markdown with YAML frontmatter, one file per record. Obsidian core **Bases** views render the dashboards. The server is the write/query layer: it validates input, fetches FX rates, computes summaries and streaks, and writes files atomically.

## Requirements

- Node.js 24+ (`engines` in `package.json`)
- pnpm
- Obsidian with the core **Bases** plugin (enabled by `init-vault`)

## Setup

```bash
pnpm install
pnpm build
pnpm init-vault [path]    # optional path; default is the iCloud vault below
```

`init-vault` is idempotent. It creates missing folders, notes, dashboards and templates, merges missing keys into `.obsidian/*.json`, and never overwrites existing files. The vault folder itself must already exist (create it in Obsidian first).

Register with Claude Code (user scope):

```bash
claude mcp add personal-os --scope user -e PERSONAL_OS_VAULT="$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Phuong OS" -- node ~/Working/AnhPhuong/personal-os-mcp/dist/index.js
claude mcp list
```

After code changes, run `pnpm build` and restart the Claude Code session. The server runs from `dist/`, so it does not pick up source edits on its own.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PERSONAL_OS_VAULT` | `~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Phuong OS` | Absolute path or `~`-prefixed. The server exits at startup if the folder is missing. |

## Tools

**Finance**

| Tool | Purpose |
|---|---|
| `add_account` | Create an account (cash, bank, card, e-wallet) with currency and opening balance. |
| `list_accounts` | List accounts with current balance (transfers included). Archived accounts hidden unless `include_archived`. |
| `update_account` | Set opening balance, archive/unarchive, or change currency while unused. No rename. |
| `add_transaction` | Record an expense or income. Non-VND amounts get an FX rate stored automatically. |
| `update_transaction` | Change fields of a transaction; notes and extra properties are kept. |
| `delete_transaction` | Move a transaction to the vault `.trash` folder (recoverable). |
| `list_transactions` | List transactions, newest first, with VND value. |
| `finance_summary` | Income, expenses and net in VND for a month or range, by category and account. |
| `add_transfer` | Move money between own accounts (card payment, e-wallet top-up). Changes balances only, never income/expense. |
| `list_transfers` | List transfers, newest first; filter by date range or account. |
| `delete_transfer` | Move a transfer to the vault `.trash` folder (recoverable). |
| `add_subscription` | Track a recurring expense: amount per cycle (monthly, quarterly, yearly), next due date, default account and category. |
| `update_subscription` | Change price, cycle, next due, defaults; `active: false` cancels (keeps history), `active: true` reactivates. No rename. |
| `list_subscriptions` | Subscriptions with estimated monthly/yearly VND cost, payments so far, totals, overdue and due-soon lists. |
| `record_subscription_payment` | Create the expense pre-filled from a subscription, linked to it, and move its next due date one cycle. |

**Habits**

| Tool | Purpose |
|---|---|
| `create_habit` | Start tracking a daily habit and wire it into the template and dashboard. |
| `archive_habit` | Stop tracking a habit; check-in history is kept. |
| `log_habit` | Mark one or more habits done (or not done) for a day. |
| `habit_status` | Current and longest streak, completion %, and whether done today. |

**Projects & tasks**

| Tool | Purpose |
|---|---|
| `create_project` | Create a project. |
| `update_project` | Change a project's status, area or dates. |
| `list_projects` | List projects with open and done task counts. |
| `add_task` | Add a task, optionally attached to a project. |
| `update_task` | Change status, due, priority, project or title. |
| `list_tasks` | List tasks by due date then priority; default is open tasks. |

**Overview**

| Tool | Purpose |
|---|---|
| `today_overview` | Overdue and due-today tasks, habits not yet done (with streaks), subscriptions due within 3 days or overdue, month-to-date money. |

## Vault layout

```
Phuong OS/
├── Home.md                       links to dashboards
├── System/Config.md              expense/income category lists
├── System/Templates/             Transaction, Transfer, Subscription, Task, Project, Daily
├── Dashboards/                   Finance, Transfers, Subscriptions, Habits, Tasks, Projects (.base)
├── Finance/Accounts/<name>.md
├── Finance/Subscriptions/<name>.md
├── Finance/Transactions/YYYY/MM/YYYY-MM-DD-HHmmss-<slug>.md
├── Finance/Transfers/YYYY/MM/YYYY-MM-DD-HHmmss-<slug>.md
├── Habits/<name>.md
├── Daily/YYYY/YYYY-MM-DD.md      habit checkboxes
├── Projects/<name>.md
└── Tasks/<title>.md
```

Data model rules:

- **Record kind = folder**, not a `type` key. Notes made by hand in these folders are included.
- **Title = file name** for accounts, habits, projects and tasks.
- **VND is derived**: `round(amount × fx_rate)`. It is computed by the Bases formula `formula.vnd` and by the same rule in the server, and never stored, so manual phone entries still total correctly.
- **Transfers** (`from_account`, `to_account`, `amount` in the source currency, `to_amount` only when currencies differ) live outside `Finance/Transactions`, so they never count as income or expense. A credit card is a normal account; a negative balance is what you owe, and paying it is a transfer.
- **Subscriptions** (`amount` per `cycle`, `currency`, `next_due`, `account`, `category`, `active`, `started`, `cancelled_at`) are notes, not transactions. A payment is a normal expense with `subscription: "[[Finance/Subscriptions/<name>|<name>]]"`, so it shows in the subscription's backlinks and in the Finance totals by its category. Only `record_subscription_payment` moves `next_due` (one cycle from the old due date; a month-end billing day comes back after short months); linking with `add_transaction`/`update_transaction` does not. Cancelled subscriptions leave totals and due lists but keep their payments.
- Habit daily keys are `habit-<slug>: true | false` (ASCII slug, Vietnamese diacritics stripped).
- Frontmatter keys are flat. Unknown keys and note bodies are preserved on update.

Full field list: `src/scaffold/templates.ts` (dashboards and property types) and `src/*/service.ts`.

## Example prompts

- "add account Cash VND and Visa USD"
- "ăn trưa 85k tiền mặt"
- "paid 12.5 USD Netflix with Visa"
- "trả thẻ VIB 2tr từ ACB" / "nạp Momo 500k từ ACB" (transfers)
- "add subscription Claude 111.11 USD monthly on VIB Visa Credit, Bills, due Jan 3" / "trả Claude tháng này" / "subscription nào sắp đến hạn?" / "hủy FPT Play"
- "set VIB Visa Credit opening balance -3tr"
- "create habit Exercise" / "I did exercise today"
- "new project Personal OS, add task 'write README' due Friday"
- "how am I doing today?"

## Notes

- **Habits can't be renamed.** Archive the old one and create a new one. Re-creating an archived habit reactivates it with its history.
- **Archived projects** don't accept new tasks (`add_task`, or `update_task` moving a task there). Unarchive with `update_project` first. Done and paused projects still accept tasks.
- **Subscriptions can't be renamed** (payments link by name). Cancel the old one and add a new one.
- **Existing vaults:** `init-vault` adds the Subscriptions folder, dashboard, template and property types, but never edits an existing `Home.md`. Add `![[Dashboards/Subscriptions.base#Active]]` to it by hand.
- **Renaming a task** (`update_task` with `title`) renames its file, but does not rewrite `[[links]]` in other notes.
- **FX rates** for non-VND transactions, in order: `@fawazahmed0/currency-api` on jsDelivr for the transaction date, the same API on the `pages.dev` mirror, then `open.er-api.com` latest. The last one is not date-specific and its source label says so. Rates are cached in memory per process. If all fail, pass `fx_rate` (VND per 1 unit) to set it manually. See `src/fx/rates.ts`.
- **Backups:** iCloud syncs changes; it is not a backup, so a deleted or overwritten file propagates to every device. `scripts/backup-vault.sh` copies the vault into a local git repo outside iCloud (`PERSONAL_OS_BACKUP`, default `~/Backups/phuong-os`) and commits when something changed. It skips the run if the vault looks empty or has files iCloud hasn't downloaded, so a sync glitch is never recorded as mass deletion. Restore with `git -C ~/Backups/phuong-os log -- <file>` and `git checkout`.
  - To schedule it, macOS privacy rules block launchd scripts from reading iCloud Drive. Wrap it in a small app (`osacompile -o ~/Applications/PersonalOSBackup.app -e 'do shell script "/bin/bash <repo>/scripts/backup-vault.sh"'`), run that app from a launchd agent with `StartCalendarInterval`, and allow its iCloud Drive access once when macOS asks.
  - With "Optimize Mac Storage" on, iCloud evicts files the job then can't read, and it skips the run. Right-click the vault folder in Finder → **Keep Downloaded**.

## Development

```bash
pnpm test         # vitest, temp vaults, no network
pnpm typecheck    # tsc --noEmit
pnpm build        # compile src/ to dist/
pnpm dev          # run the server from source over stdio (for debugging; it waits for MCP messages)
```

## Docs

- `docs/codebase-summary.md`: module map
- `docs/system-architecture.md`: runtime flow, vault layer, dashboard wiring
- `docs/code-standards.md`: conventions and testing
