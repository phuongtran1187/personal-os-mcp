// Vault scaffold content. Folder layout and property names here are the data
// contract shared with the MCP tools — change both together.

export const FOLDERS = {
  accounts: "Finance/Accounts",
  transactions: "Finance/Transactions",
  transfers: "Finance/Transfers",
  subscriptions: "Finance/Subscriptions",
  habits: "Habits",
  daily: "Daily",
  projects: "Projects",
  tasks: "Tasks",
  templates: "System/Templates",
  dashboards: "Dashboards",
} as const;

export const CONFIG_NOTE = "System/Config.md";

const config = `---
base_currency: VND
expense_categories:
  - Food
  - Transport
  - Housing
  - Bills
  - Shopping
  - Health
  - Entertainment
  - Education
  - Gifts
  - Other
income_categories:
  - Salary
  - Freelance
  - Bonus
  - Investment
  - Other
---
# Config

Categories used by the finance tools. Add or rename freely; transactions are
validated against these lists.
`;

const home = `# Phuong OS

## Tasks
![[Dashboards/Tasks.base#Open]]

## Habits
![[Dashboards/Habits.base#Last 30 days]]

## Finance
![[Dashboards/Finance.base#Expenses this month]]

## Transfers
![[Dashboards/Transfers.base#Recent]]

## Subscriptions
![[Dashboards/Subscriptions.base#Active]]

## Projects
![[Dashboards/Projects.base#Board]]
`;

const financeBase = `filters:
  and:
    - file.inFolder("${FOLDERS.transactions}")
formulas:
  vnd: '(amount * if(fx_rate, fx_rate, 1)).round()'
  signed_vnd: 'if(kind == "income", formula.vnd, -formula.vnd)'
  month: 'note.date.format("YYYY-MM")'
properties:
  formula.vnd:
    displayName: VND
  formula.signed_vnd:
    displayName: Net VND
views:
  - type: table
    name: Expenses this month
    filters:
      and:
        - 'kind == "expense"'
        - 'formula.month == today().format("YYYY-MM")'
    groupBy:
      property: note.category
      direction: ASC
    order:
      - note.date
      - note.memo
      - note.amount
      - note.currency
      - formula.vnd
      - note.account
    sort:
      - property: note.date
        direction: DESC
    summaries:
      formula.vnd: Sum
  - type: table
    name: Income this month
    filters:
      and:
        - 'kind == "income"'
        - 'formula.month == today().format("YYYY-MM")'
    order:
      - note.date
      - note.memo
      - note.category
      - note.amount
      - note.currency
      - formula.vnd
      - note.account
    sort:
      - property: note.date
        direction: DESC
    summaries:
      formula.vnd: Sum
  - type: table
    name: By month
    groupBy:
      property: formula.month
      direction: DESC
    order:
      - note.date
      - note.kind
      - note.category
      - note.memo
      - formula.signed_vnd
    sort:
      - property: note.date
        direction: DESC
    summaries:
      formula.signed_vnd: Sum
  - type: table
    name: By account
    groupBy:
      property: note.account
      direction: ASC
    order:
      - note.date
      - note.kind
      - note.category
      - note.memo
      - note.amount
      - note.currency
      - formula.signed_vnd
    sort:
      - property: note.date
        direction: DESC
`;

const habitsBase = `views:
  - type: table
    name: Last 30 days
    filters:
      and:
        - file.inFolder("${FOLDERS.daily}")
        - 'note.date >= today() - "30d"'
    order:
      - note.date
    sort:
      - property: note.date
        direction: DESC
  - type: table
    name: Habits
    filters:
      and:
        - file.inFolder("${FOLDERS.habits}")
    order:
      - file.name
      - note.active
      - note.created
`;

const tasksBase = `filters:
  and:
    - file.inFolder("${FOLDERS.tasks}")
views:
  - type: kanban
    name: Board
    groupBy:
      property: note.status
      direction: ASC
    groupOrder:
      - todo
      - doing
      - done
    order:
      - file.name
      - note.project
      - note.due
      - note.priority
  - type: table
    name: Open
    filters: 'status != "done"'
    order:
      - file.name
      - note.project
      - note.due
      - note.priority
      - note.status
    sort:
      - property: note.due
        direction: ASC
  - type: table
    name: Overdue
    filters:
      and:
        - 'status != "done"'
        - 'due < today()'
    order:
      - file.name
      - note.project
      - note.due
      - note.priority
  - type: table
    name: Done
    filters: 'status == "done"'
    order:
      - file.name
      - note.project
      - note.done_at
    sort:
      - property: note.done_at
        direction: DESC
`;

// Transfers move money between own accounts; kept out of Finance.base so they never count as income/expense.
const transfersBase = `filters:
  and:
    - file.inFolder("${FOLDERS.transfers}")
views:
  - type: table
    name: Recent
    order:
      - note.date
      - note.from_account
      - note.to_account
      - note.amount
      - note.currency
      - note.to_amount
      - note.memo
    sort:
      - property: note.date
        direction: DESC
  - type: table
    name: By source account
    groupBy:
      property: note.from_account
      direction: ASC
    order:
      - note.date
      - note.to_account
      - note.amount
      - note.memo
    sort:
      - property: note.date
        direction: DESC
    summaries:
      note.amount: Sum
`;

// Payments are transactions whose `subscription` property links to a note in Finance/Subscriptions.
const subscriptionsBase = `formulas:
  vnd: '(amount * if(fx_rate, fx_rate, 1)).round()'
properties:
  formula.vnd:
    displayName: VND
views:
  - type: table
    name: Active
    filters:
      and:
        - file.inFolder("${FOLDERS.subscriptions}")
        - 'active == true'
    order:
      - file.name
      - note.next_due
      - note.amount
      - note.currency
      - note.cycle
      - note.account
      - note.category
    sort:
      - property: note.next_due
        direction: ASC
  - type: table
    name: All
    filters:
      and:
        - file.inFolder("${FOLDERS.subscriptions}")
    order:
      - file.name
      - note.active
      - note.amount
      - note.currency
      - note.cycle
      - note.next_due
      - note.started
      - note.cancelled_at
  - type: table
    name: Payments
    filters:
      and:
        - file.inFolder("${FOLDERS.transactions}")
        - '!subscription.isEmpty()'
    groupBy:
      property: note.subscription
      direction: ASC
    order:
      - note.date
      - note.amount
      - note.currency
      - formula.vnd
      - note.account
    sort:
      - property: note.date
        direction: DESC
    summaries:
      formula.vnd: Sum
`;

const projectsBase = `filters:
  and:
    - file.inFolder("${FOLDERS.projects}")
views:
  - type: kanban
    name: Board
    groupBy:
      property: note.status
      direction: ASC
    groupOrder:
      - active
      - paused
      - done
      - archived
    order:
      - file.name
      - note.area
      - note.due
  - type: table
    name: All
    order:
      - file.name
      - note.status
      - note.area
      - note.start
      - note.due
    sort:
      - property: note.due
        direction: ASC
`;

// Templates use Obsidian core Templates syntax, for manual entry on the phone.
const transactionTemplate = `---
date: "{{date:YYYY-MM-DD}}"
kind: expense
amount:
currency: VND
fx_rate: 1
fx_source: manual
category:
account:
memo:
---
`;

// to_amount only when the two accounts use different currencies (amount received).
const transferTemplate = `---
date: "{{date:YYYY-MM-DD}}"
from_account:
to_account:
amount:
currency: VND
to_amount:
memo:
---
`;

// cycle: monthly | quarterly | yearly. Record payments with the record_subscription_payment tool.
const subscriptionTemplate = `---
amount:
currency: VND
cycle: monthly
next_due:
account:
category:
active: true
started: "{{date:YYYY-MM-DD}}"
cancelled_at:
---
`;

const taskTemplate = `---
status: todo
priority: med
due:
project:
created: "{{date:YYYY-MM-DD}}"
done_at:
---
`;

const projectTemplate = `---
status: active
area:
start: "{{date:YYYY-MM-DD}}"
due:
---
`;

// Habit keys (habit-<slug>: false) are appended here by the create_habit tool.
const dailyTemplate = `---
date: "{{date:YYYY-MM-DD}}"
---
`;

/** Files created only when missing; never overwritten. */
export const VAULT_FILES: Record<string, string> = {
  "Home.md": home,
  [CONFIG_NOTE]: config,
  [`${FOLDERS.dashboards}/Finance.base`]: financeBase,
  [`${FOLDERS.dashboards}/Transfers.base`]: transfersBase,
  [`${FOLDERS.dashboards}/Subscriptions.base`]: subscriptionsBase,
  [`${FOLDERS.dashboards}/Habits.base`]: habitsBase,
  [`${FOLDERS.dashboards}/Tasks.base`]: tasksBase,
  [`${FOLDERS.dashboards}/Projects.base`]: projectsBase,
  [`${FOLDERS.templates}/Transaction.md`]: transactionTemplate,
  [`${FOLDERS.templates}/Transfer.md`]: transferTemplate,
  [`${FOLDERS.templates}/Subscription.md`]: subscriptionTemplate,
  [`${FOLDERS.templates}/Task.md`]: taskTemplate,
  [`${FOLDERS.templates}/Project.md`]: projectTemplate,
  [`${FOLDERS.templates}/Daily.md`]: dailyTemplate,
};

/** Keys merged into .obsidian/*.json only when the key is absent. */
export const OBSIDIAN_CONFIG: Record<string, Record<string, unknown>> = {
  "core-plugins.json": { bases: true, templates: true, "daily-notes": true, properties: true },
  "templates.json": { folder: FOLDERS.templates },
  "daily-notes.json": {
    folder: FOLDERS.daily,
    format: "YYYY/YYYY-MM-DD",
    template: `${FOLDERS.templates}/Daily`,
  },
};

/** Property types so Bases treats dates/numbers correctly. Merged into .obsidian/types.json. */
export const PROPERTY_TYPES: Record<string, string> = {
  date: "date",
  due: "date",
  start: "date",
  created: "date",
  done_at: "date",
  next_due: "date",
  started: "date",
  cancelled_at: "date",
  amount: "number",
  fx_rate: "number",
  to_amount: "number",
  opening_balance: "number",
  active: "checkbox",
  archived: "checkbox",
};
