import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Ctx } from "../context.js";
import {
  addTask,
  createProject,
  listProjects,
  listTasks,
  PRIORITIES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  updateProject,
  updateTask,
} from "../projects/service.js";
import { run } from "./result.js";

const date = z.string().describe("YYYY-MM-DD");
const clearableDate = z.string().describe("YYYY-MM-DD, or '' to clear");
const projectStatus = z.enum(PROJECT_STATUSES);
const taskStatus = z.enum(TASK_STATUSES);
const priority = z.enum(PRIORITIES);

export function registerProjectTools(server: McpServer, ctx: Ctx): void {
  server.registerTool(
    "create_project",
    {
      description: "Create a project (Projects/<name>.md). Tasks can then be attached to it by name.",
      inputSchema: {
        name: z.string(),
        area: z.string().optional().describe('Life area, e.g. "Work", "Health", "Learning"'),
        due: date.optional(),
        status: projectStatus.optional().describe("Default active"),
      },
    },
    (args) => run(() => createProject(ctx, args)),
  );

  server.registerTool(
    "update_project",
    {
      description: "Change a project's status, area or dates. Only given fields change; notes are kept.",
      inputSchema: {
        name: z.string(),
        status: projectStatus.optional(),
        area: z.string().optional().describe("'' to clear"),
        start: clearableDate.optional(),
        due: clearableDate.optional(),
      },
    },
    (args) => run(() => updateProject(ctx, args)),
  );

  server.registerTool(
    "list_projects",
    {
      description: "List projects with open and done task counts.",
      inputSchema: { status: projectStatus.optional() },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listProjects(ctx, args)),
  );

  server.registerTool(
    "add_task",
    {
      description: "Add a task (Tasks/<title>.md, status todo). Resolve relative dates like 'Friday' to YYYY-MM-DD first.",
      inputSchema: {
        title: z.string(),
        project: z.string().optional().describe("Existing, non-archived project name"),
        due: date.optional(),
        priority: priority.optional().describe("Default med"),
      },
    },
    (args) => run(() => addTask(ctx, args)),
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Change a task: status (done records done_at), due, priority, project or title (renames the file). " +
        "`task` is a path or a title; an ambiguous title returns the candidates.",
      inputSchema: {
        task: z.string().describe("Task path or title"),
        status: taskStatus.optional(),
        due: clearableDate.optional(),
        priority: priority.optional(),
        project: z.string().optional().describe("Non-archived project name, or '' to detach"),
        title: z.string().optional().describe("New title"),
      },
    },
    (args) => run(() => updateTask(ctx, args)),
  );

  server.registerTool(
    "list_tasks",
    {
      description: "List tasks sorted by due date then priority. Default status 'open' (todo + doing). Filters combine with AND.",
      inputSchema: {
        status: z.enum([...TASK_STATUSES, "open", "all"]).optional(),
        project: z.string().optional(),
        due_before: date.optional().describe("Due strictly before this date"),
        overdue: z.boolean().optional().describe("Only open tasks due before today"),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listTasks(ctx, args)),
  );
}
