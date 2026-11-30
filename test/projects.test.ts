import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { addAccount, addTransaction } from "../src/finance/service.js";
import { createHabit, logHabit } from "../src/habits/service.js";
import { todayOverview } from "../src/overview/service.js";
import { addTask, createProject, listProjects, listTasks, updateProject, updateTask } from "../src/projects/service.js";
import { makeCtx } from "./helpers.js";

let ctx: Ctx;
let root: string;
let cleanup: () => Promise<void>;
const read = (rel: string) => fs.readFile(path.join(root, rel), "utf8");

beforeEach(async () => {
  ({ ctx, root, cleanup } = await makeCtx());
  await createProject(ctx, { name: "Personal OS", area: "Learning", due: "2026-12-31" });
});
afterEach(async () => cleanup());

describe("projects", () => {
  it("creates with start date, rejects duplicates, updates and clears fields", async () => {
    expect(await read("Projects/Personal OS.md")).toBe("---\nstatus: active\narea: Learning\nstart: 2026-11-29\ndue: 2026-12-31\n---\n");
    await expect(createProject(ctx, { name: "personal os" })).rejects.toThrow(/already exists/);
    const p = await updateProject(ctx, { name: "personal os", status: "paused", due: "" });
    expect(p).toMatchObject({ status: "paused", area: "Learning", due: undefined });
    await expect(updateProject(ctx, { name: "Nope" })).rejects.toThrow(/Projects: Personal OS/);
  });

  it("lists with task counts", async () => {
    await addTask(ctx, { title: "Write README", project: "Personal OS" });
    const t = await addTask(ctx, { title: "Register MCP", project: "personal os" });
    await updateTask(ctx, { task: t.path, status: "done" });
    expect(await listProjects(ctx)).toMatchObject([{ name: "Personal OS", open_tasks: 1, done_tasks: 1 }]);
    expect(await listProjects(ctx, { status: "done" })).toEqual([]);
  });
});

describe("tasks", () => {
  it("rejects attaching tasks to archived projects, allows done ones", async () => {
    const t = await addTask(ctx, { title: "Old task", project: "Personal OS" });
    await updateProject(ctx, { name: "Personal OS", status: "archived" });
    await expect(addTask(ctx, { title: "New", project: "Personal OS" })).rejects.toThrow(/archived.*update_project/);
    await createProject(ctx, { name: "Side" });
    const moved = await addTask(ctx, { title: "Move me", project: "Side" });
    await expect(updateTask(ctx, { task: moved.path, project: "Personal OS" })).rejects.toThrow(/archived/);
    // Tasks already on an archived project can still be edited.
    expect(await updateTask(ctx, { task: t.path, status: "done" })).toMatchObject({ status: "done", project: "Personal OS" });

    await updateProject(ctx, { name: "Side", status: "done" });
    expect(await addTask(ctx, { title: "Follow-up", project: "Side" })).toMatchObject({ project: "Side" });
  });

  it("adds a task linked to an existing project", async () => {
    const t = await addTask(ctx, { title: "Write README", project: "personal os", due: "2026-12-04" });
    expect(t).toMatchObject({ path: "Tasks/Write README.md", status: "todo", priority: "med", project: "Personal OS" });
    expect(await read(t.path)).toContain('project: "[[Projects/Personal OS|Personal OS]]"');
    await expect(addTask(ctx, { title: "x", project: "Unknown" })).rejects.toThrow(/Unknown project/);
    expect((await addTask(ctx, { title: "Write README" })).path).toBe("Tasks/Write README 2.md");
  });

  it("done writes done_at, reopening clears it, user notes survive", async () => {
    const t = await addTask(ctx, { title: "Write README" });
    await fs.appendFile(path.join(root, t.path), "Draft outline\n");
    expect(await updateTask(ctx, { task: "write readme", status: "done" })).toMatchObject({ status: "done", done_at: "2026-11-29" });
    const reopened = await updateTask(ctx, { task: "Write README", status: "doing" });
    expect(reopened.done_at).toBeUndefined();
    expect(await read(t.path)).toContain("Draft outline");
  });

  it("errors on ambiguous titles with candidate paths, accepts unique substrings", async () => {
    await addTask(ctx, { title: "Write README" });
    await addTask(ctx, { title: "Write docs" });
    await expect(updateTask(ctx, { task: "write", priority: "high" })).rejects.toThrow(
      /matches 2 tasks: .*Tasks\/Write README\.md.*Tasks\/Write docs\.md/,
    );
    expect(await updateTask(ctx, { task: "docs", priority: "high" })).toMatchObject({ title: "Write docs", priority: "high" });
    await expect(updateTask(ctx, { task: "nothing" })).rejects.toThrow(/No task matches/);
  });

  it("renames on title change without clobbering another task", async () => {
    await addTask(ctx, { title: "A" });
    await addTask(ctx, { title: "B" });
    expect((await updateTask(ctx, { task: "A", title: "A2", due: "2026-12-01" })).path).toBe("Tasks/A2.md");
    await expect(updateTask(ctx, { task: "A2", title: "B", status: "done" })).rejects.toThrow(/Already exists/);
    expect((await listTasks(ctx, { status: "all" })).find((t) => t.title === "A2")?.status).toBe("todo");
  });

  it("allows case-only renames and keeps nested tasks in their folder", async () => {
    await addTask(ctx, { title: "Do x" });
    expect((await updateTask(ctx, { task: "Do x", title: "Do X" })).path).toBe("Tasks/Do X.md");
    expect(await fs.readdir(path.join(root, "Tasks"))).toEqual(["Do X.md"]);

    await fs.mkdir(path.join(root, "Tasks/Work"));
    await fs.writeFile(path.join(root, "Tasks/Work/Deploy.md"), "---\nstatus: todo\n---\n");
    expect((await updateTask(ctx, { task: "Deploy", title: "Deploy v2" })).path).toBe("Tasks/Work/Deploy v2.md");
  });

  it("rejects an empty task ref and resolves titles ending in .md", async () => {
    await addTask(ctx, { title: "Read spec.md" });
    await expect(updateTask(ctx, { task: "  ", priority: "high" })).rejects.toThrow(/empty/);
    expect((await updateTask(ctx, { task: "Read spec.md", priority: "high" })).priority).toBe("high");
  });

  it("filters and sorts by due then priority", async () => {
    await addTask(ctx, { title: "No due", priority: "high" });
    await addTask(ctx, { title: "Late low", due: "2026-11-20", priority: "low" });
    await addTask(ctx, { title: "Late high", due: "2026-11-20", priority: "high" });
    await addTask(ctx, { title: "Tomorrow", due: "2026-11-30", project: "Personal OS" });
    const done = await addTask(ctx, { title: "Old done", due: "2026-11-01" });
    await updateTask(ctx, { task: done.path, status: "done" });
    // Manual phone note without status/priority defaults to todo/med.
    await fs.writeFile(path.join(root, "Tasks/Manual.md"), "---\ndue: 2026-11-25\n---\n");
    await fs.writeFile(path.join(root, "Tasks/Typed.md"), "---\nstatus: Done\n---\n");

    expect((await listTasks(ctx)).map((t) => t.title)).toEqual(["Late high", "Late low", "Manual", "Tomorrow", "No due"]);
    expect((await listTasks(ctx, { overdue: true })).map((t) => t.title)).toEqual(["Late high", "Late low", "Manual"]);
    expect((await listTasks(ctx, { due_before: "2026-11-25" })).map((t) => t.title)).toEqual(["Late high", "Late low"]);
    expect((await listTasks(ctx, { project: "personal os" })).map((t) => t.title)).toEqual(["Tomorrow"]);
    expect((await listTasks(ctx, { status: "done" })).map((t) => t.title)).toEqual(["Old done", "Typed"]);
  });
});

describe("todayOverview", () => {
  it("combines tasks, pending habits and month-to-date money", async () => {
    await addTask(ctx, { title: "Overdue", due: "2026-11-28" });
    await addTask(ctx, { title: "Today", due: "2026-11-29" });
    await addTask(ctx, { title: "Later", due: "2026-12-05" });
    await createHabit(ctx, { name: "Exercise" });
    await createHabit(ctx, { name: "Learn English" });
    await logHabit(ctx, { habit: "Exercise" });
    await addAccount(ctx, { name: "Cash" });
    await addTransaction(ctx, { kind: "expense", amount: 85_000, category: "Food", account: "Cash" });
    await addTransaction(ctx, { kind: "income", amount: 1_000_000, category: "Salary", account: "Cash", date: "2026-11-01" });
    await addTransaction(ctx, { kind: "expense", amount: 50_000, category: "Food", account: "Cash", date: "2026-10-31" });

    const o = await todayOverview(ctx);
    expect(o.tasks_overdue.map((t) => t.title)).toEqual(["Overdue"]);
    expect(o.tasks_due_today.map((t) => t.title)).toEqual(["Today"]);
    expect(o.habits_pending).toEqual([{ name: "Learn English", current_streak: 0 }]);
    expect(o.habits_done).toEqual(["Exercise"]);
    expect(o.month_to_date).toEqual({ from: "2026-11-01", to: "2026-11-29", income_vnd: 1_000_000, expense_vnd: 85_000, net_vnd: 915_000 });
  });
});
