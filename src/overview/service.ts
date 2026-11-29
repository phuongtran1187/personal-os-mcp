import { type Ctx, today } from "../context.js";
import { financeSummary } from "../finance/service.js";
import { habitStatus } from "../habits/service.js";
import { listTasks } from "../projects/service.js";

/** One-call daily briefing: open tasks due/overdue, habits left today, month-to-date money. */
export async function todayOverview(ctx: Ctx) {
  const date = today(ctx);
  const [open, habits, money] = await Promise.all([
    listTasks(ctx, { status: "open" }),
    habitStatus(ctx, { from: date, to: date }),
    financeSummary(ctx, { from: `${date.slice(0, 7)}-01`, to: date }),
  ]);
  return {
    date,
    tasks_overdue: open.filter((t) => t.due && t.due < date),
    tasks_due_today: open.filter((t) => t.due === date),
    habits_pending: habits.habits.filter((h) => !h.done_today).map((h) => ({ name: h.name, current_streak: h.current_streak })),
    habits_done: habits.habits.filter((h) => h.done_today).map((h) => h.name),
    month_to_date: {
      from: money.period.from,
      to: money.period.to,
      income_vnd: money.income_vnd,
      expense_vnd: money.expense_vnd,
      net_vnd: money.net_vnd,
    },
  };
}
