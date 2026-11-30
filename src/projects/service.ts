import { posix } from "node:path";
import { type Ctx, today } from "../context.js";
import { assertIsoDate, toIsoDate } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { FOLDERS } from "../scaffold/templates.js";
import { newNote, setFields } from "../vault/frontmatter.js";
import { linkTarget, safeFileName, wikiLink } from "../vault/paths.js";

export const PROJECT_STATUSES = ["active", "paused", "done", "archived"] as const;
export const TASK_STATUSES = ["todo", "doing", "done"] as const;
export const PRIORITIES = ["low", "med", "high"] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];

export interface Project {
  path: string;
  name: string;
  status: ProjectStatus;
  area?: string;
  start?: string;
  due?: string;
}

export interface Task {
  path: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  due?: string;
  project?: string;
  created?: string;
  done_at?: string;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Case-insensitive match against allowed values (hand-typed "Doing" → "doing"), else fallback. */
function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return options.find((o) => o === v) ?? fallback;
}

/** Optional date input: undefined = unchanged, "" = clear (null), else validated. */
function dateField(value: string | undefined, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  return value.trim() ? assertIsoDate(value.trim(), field) : null;
}

// ---------- loading ----------

async function loadProjects(ctx: Ctx): Promise<Project[]> {
  const { records } = await ctx.vault.scan(FOLDERS.projects);
  return records.map((r) => ({
    path: r.path,
    name: r.name,
    status: oneOf(PROJECT_STATUSES, r.data.status, "active"),
    area: str(r.data.area),
    start: toIsoDate(r.data.start),
    due: toIsoDate(r.data.due),
  }));
}

async function loadTasks(ctx: Ctx): Promise<Task[]> {
  const { records } = await ctx.vault.scan(FOLDERS.tasks);
  return records.map((r) => ({
    path: r.path,
    title: r.name,
    status: oneOf(TASK_STATUSES, r.data.status, "todo"),
    priority: oneOf(PRIORITIES, r.data.priority, "med"),
    due: toIsoDate(r.data.due),
    project: linkTarget(r.data.project),
    created: toIsoDate(r.data.created),
    done_at: toIsoDate(r.data.done_at),
  }));
}

function findProject(projects: Project[], name: string): Project {
  const hit = projects.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!hit) {
    const names = projects.filter((p) => p.status !== "archived").map((p) => p.name);
    const valid = names.length ? `Projects: ${names.join(", ")}.` : "No projects yet.";
    throw new UserError(`Unknown project "${name}". ${valid} Create one with create_project.`);
  }
  return hit;
}

/** Project a task may be attached to: archived ones are hidden from the board, so new tasks there get lost. */
function taskProject(projects: Project[], name: string): Project {
  const project = findProject(projects, name);
  if (project.status === "archived") {
    throw new UserError(`Project "${project.name}" is archived. Unarchive it with update_project first.`);
  }
  return project;
}

/** Task by vault path, else exact title (case-insensitive), else unique title substring. */
function findTask(tasks: Task[], ref: string): Task {
  const q = ref.trim();
  if (!q) throw new UserError("task is empty; pass a task path or title");
  const byPath = tasks.find((t) => t.path === q);
  if (byPath) return byPath;
  const lower = q.toLowerCase();
  const exact = tasks.filter((t) => t.title.toLowerCase() === lower);
  const candidates = exact.length ? exact : tasks.filter((t) => t.title.toLowerCase().includes(lower));
  if (candidates.length === 1) return candidates[0]!;
  if (!candidates.length) throw new UserError(`No task matches "${q}". Use list_tasks to find it.`);
  const list = candidates.map((t) => `${t.title} (${t.path}, ${t.status})`).join("; ");
  throw new UserError(`"${q}" matches ${candidates.length} tasks: ${list}. Pass the path instead.`);
}

// ---------- projects ----------

export async function createProject(
  ctx: Ctx,
  input: { name: string; area?: string; due?: string; status?: ProjectStatus },
): Promise<Project> {
  const name = safeFileName(input.name);
  const projects = await loadProjects(ctx);
  if (projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new UserError(`Project "${name}" already exists`);
  }
  const path = `${FOLDERS.projects}/${name}.md`;
  const project: Project = {
    path,
    name,
    status: input.status ?? "active",
    area: str(input.area),
    start: today(ctx),
    due: dateField(input.due, "due") ?? undefined,
  };
  await ctx.vault.create(
    path,
    newNote({ status: project.status, area: project.area ?? null, start: project.start, due: project.due ?? null }),
  );
  return project;
}

export async function updateProject(
  ctx: Ctx,
  input: { name: string; status?: ProjectStatus; area?: string; start?: string; due?: string },
): Promise<Project> {
  const project = findProject(await loadProjects(ctx), input.name);
  const rec = await ctx.vault.read(project.path);
  setFields(rec.note, {
    status: input.status,
    area: input.area === undefined ? undefined : input.area.trim() || null,
    start: dateField(input.start, "start"),
    due: dateField(input.due, "due"),
  });
  await ctx.vault.write(project.path, rec.note);
  return findProject(await loadProjects(ctx), project.name);
}

export async function listProjects(ctx: Ctx, input: { status?: ProjectStatus } = {}) {
  const [projects, tasks] = await Promise.all([loadProjects(ctx), loadTasks(ctx)]);
  return projects
    .filter((p) => !input.status || p.status === input.status)
    .map((p) => {
      const own = tasks.filter((t) => t.project?.toLowerCase() === p.name.toLowerCase());
      const done = own.filter((t) => t.status === "done").length;
      return { ...p, open_tasks: own.length - done, done_tasks: done };
    });
}

// ---------- tasks ----------

export async function addTask(
  ctx: Ctx,
  input: { title: string; project?: string; due?: string; priority?: Priority },
): Promise<Task> {
  const title = safeFileName(input.title);
  const project = input.project ? taskProject(await loadProjects(ctx), input.project).name : undefined;
  const due = dateField(input.due, "due") ?? undefined;
  // Title is the file name; a duplicate title gets a " 2" suffix rather than failing.
  const path = await ctx.vault.freePath(FOLDERS.tasks, title);
  const task: Task = {
    path,
    title: path.slice(FOLDERS.tasks.length + 1, -3),
    status: "todo",
    priority: input.priority ?? "med",
    due,
    project,
    created: today(ctx),
  };
  await ctx.vault.create(
    path,
    newNote({
      status: task.status,
      priority: task.priority,
      due: due ?? null,
      project: project ? wikiLink(FOLDERS.projects, project) : null,
      created: task.created,
      done_at: null,
    }),
  );
  return task;
}

export async function updateTask(
  ctx: Ctx,
  input: { task: string; status?: TaskStatus; due?: string; priority?: Priority; title?: string; project?: string },
): Promise<Task> {
  const tasks = await loadTasks(ctx);
  const task = findTask(tasks, input.task);
  let project: string | null | undefined;
  if (input.project !== undefined) {
    project = input.project.trim() ? wikiLink(FOLDERS.projects, taskProject(await loadProjects(ctx), input.project).name) : null;
  }

  const title = input.title === undefined ? task.title : safeFileName(input.title);
  const path = title === task.title ? task.path : `${posix.dirname(task.path)}/${title}.md`;
  // Rename first: a clash fails before any field is written.
  if (path !== task.path) await ctx.vault.rename(task.path, path);

  const rec = await ctx.vault.read(path);
  const doneAt =
    input.status === undefined || input.status === task.status
      ? undefined
      : input.status === "done"
        ? today(ctx)
        : null;
  setFields(rec.note, {
    status: input.status,
    priority: input.priority,
    due: dateField(input.due, "due"),
    project,
    done_at: doneAt,
  });
  await ctx.vault.write(path, rec.note);
  return findTask(await loadTasks(ctx), path);
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, med: 1, low: 2 };

/** Due date first (undated last), then priority high → low, then title. */
function compareTasks(a: Task, b: Task): number {
  if (a.due !== b.due) return !a.due ? 1 : !b.due ? -1 : a.due.localeCompare(b.due);
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.title.localeCompare(b.title);
}

export interface TaskFilter {
  status?: TaskStatus | "open" | "all";
  project?: string;
  due_before?: string;
  overdue?: boolean;
}

/** Default status is "open" (todo + doing). */
export async function listTasks(ctx: Ctx, f: TaskFilter = {}): Promise<Task[]> {
  const dueBefore = f.due_before ? assertIsoDate(f.due_before, "due_before") : undefined;
  const now = today(ctx);
  const status = f.status ?? "open";
  return (await loadTasks(ctx))
    .filter((t) => status === "all" || (status === "open" ? t.status !== "done" : t.status === status))
    .filter((t) => !f.project || t.project?.toLowerCase() === f.project.trim().toLowerCase())
    .filter((t) => !dueBefore || (t.due !== undefined && t.due < dueBefore))
    .filter((t) => !f.overdue || (t.status !== "done" && t.due !== undefined && t.due < now))
    .sort(compareTasks);
}
