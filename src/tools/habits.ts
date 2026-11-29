import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { archiveHabit, createHabit, habitStatus, logHabit } from "../habits/service.js";
import { run } from "./result.js";

const date = z.string().describe("YYYY-MM-DD");

export function registerHabitTools(server: McpServer, ctx: Ctx): void {
  server.registerTool(
    "create_habit",
    {
      description:
        "Start tracking a daily habit. Adds a checkbox to the daily note template and a column to the Habits dashboard. " +
        "Re-creating an archived habit reactivates it with its history. Habits can't be renamed: archive and create a new one.",
      inputSchema: { name: z.string().describe('e.g. "Exercise", "Learn English"') },
    },
    (args) => run(() => createHabit(ctx, args)),
  );

  server.registerTool(
    "archive_habit",
    {
      description: "Stop tracking a habit (active: false). Its check-in history in daily notes is kept.",
      inputSchema: { name: z.string() },
    },
    (args) => run(() => archiveHabit(ctx, args)),
  );

  server.registerTool(
    "log_habit",
    {
      description:
        "Mark one or more habits done (or not done) for a day in Daily/YYYY/YYYY-MM-DD.md, creating the note if needed. " +
        "Only habit checkboxes are touched; repeating the same log changes nothing.",
      inputSchema: {
        habit: z.string().optional().describe("Habit name"),
        habits: z.array(z.string()).optional().describe("Several habit names at once"),
        date: date.optional().describe("YYYY-MM-DD, default today"),
        done: z.boolean().optional().describe("Default true; false un-checks"),
      },
    },
    (args) => run(() => logHabit(ctx, args)),
  );

  server.registerTool(
    "habit_status",
    {
      description:
        "Per active habit: current and longest streak, completion % over a range (default last 30 days), and whether it's done today. " +
        "Today not yet done doesn't break the streak.",
      inputSchema: { from: date.optional(), to: date.optional().describe("Default today") },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => habitStatus(ctx, args)),
  );
}
