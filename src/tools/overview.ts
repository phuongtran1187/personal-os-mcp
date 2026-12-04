import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Ctx } from "../context.js";
import { todayOverview } from "../overview/service.js";
import { run } from "./result.js";

export function registerOverviewTools(server: McpServer, ctx: Ctx): void {
  server.registerTool(
    "today_overview",
    {
      description:
        "Daily briefing: overdue and due-today tasks, habits not yet done today (with streaks), " +
        "subscriptions overdue or due within 3 days, month-to-date income/expense/net in VND.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(() => todayOverview(ctx)),
  );
}
