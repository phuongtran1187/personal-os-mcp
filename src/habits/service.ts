import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { type Ctx, today } from "../context.js";
import { addDays, assertIsoDate, isIsoDate, toIsoDate } from "../lib/dates.js";
import { UserError } from "../lib/errors.js";
import { computeStreaks } from "../lib/streaks.js";
import { FOLDERS } from "../scaffold/templates.js";
import { newNote, parseNote, setFields } from "../vault/frontmatter.js";
import { safeFileName, slugify } from "../vault/paths.js";

export interface Habit {
  path: string;
  name: string;
  key: string;
  active: boolean;
  created?: string;
}

const DAILY_TEMPLATE = `${FOLDERS.templates}/Daily.md`;
const HABITS_BASE = `${FOLDERS.dashboards}/Habits.base`;
const HABITS_VIEW = "Last 30 days";
const TYPES_JSON = ".obsidian/types.json";

function habitKey(name: string): string {
  const slug = slugify(name);
  if (!slug) throw new UserError(`"${name}" needs at least one letter or digit for its habit key`);
  return `habit-${slug}`;
}

async function loadHabits(ctx: Ctx): Promise<Habit[]> {
  const { records } = await ctx.vault.scan(FOLDERS.habits);
  return records.flatMap((r) => {
    const key = typeof r.data.key === "string" && r.data.key.trim() ? r.data.key.trim() : `habit-${slugify(r.name)}`;
    // A hand-made note whose name has no slug-able characters can't map to a daily key; skip it.
    if (key === "habit-") return [];
    return [{ path: r.path, name: r.name, key, active: r.data.active !== false, created: toIsoDate(r.data.created) }];
  });
}

function findHabit(habits: Habit[], ref: string): Habit | undefined {
  const q = ref.trim().toLowerCase();
  return habits.find((h) => h.name.toLowerCase() === q || h.key === q || h.key === `habit-${slugify(ref)}`);
}

function resolveHabit(habits: Habit[], ref: string): Habit {
  const habit = findHabit(habits, ref);
  if (!habit) {
    const names = habits.filter((h) => h.active).map((h) => h.name);
    const valid = names.length ? `Active habits: ${names.join(", ")}.` : "No habits yet.";
    throw new UserError(`Unknown habit "${ref}". ${valid} Create one with create_habit.`);
  }
  return habit;
}

export function dailyPath(date: string): string {
  return `${FOLDERS.daily}/${date.slice(0, 4)}/${date}.md`;
}

// ---------- vault wiring for new habit keys ----------

/** Adds `key: false` to the daily template so notes made in Obsidian get the checkbox. */
async function addKeyToDailyTemplate(ctx: Ctx, key: string): Promise<boolean> {
  if (!(await ctx.vault.exists(DAILY_TEMPLATE))) return false;
  const rec = await ctx.vault.read(DAILY_TEMPLATE);
  if (key in rec.data) return false;
  setFields(rec.note, { [key]: false });
  await ctx.vault.write(DAILY_TEMPLATE, rec.note);
  return true;
}

/** Adds the habit column and a "Checked" summary to the dashboard view, keeping user edits. */
async function addKeyToHabitsBase(ctx: Ctx, key: string): Promise<boolean> {
  if (!(await ctx.vault.exists(HABITS_BASE))) return false;
  const doc = parseDocument(await ctx.vault.readText(HABITS_BASE));
  if (doc.errors.length) return false;
  const views = doc.get("views");
  if (!isSeq(views)) return false;
  const view = views.items.find((v): v is YAMLMap => isMap(v) && v.get("name") === HABITS_VIEW);
  if (!view) return false;

  const column = `note.${key}`;
  // Obsidian rewrites `note.x` as plain `x` when it saves a base; accept either form.
  const present = (v: unknown) => v === column || v === key;
  let changed = false;
  let order = view.get("order");
  if (!isSeq(order)) {
    order = doc.createNode(["note.date"]);
    view.set("order", order);
    changed = true;
  }
  if (isSeq(order) && !order.items.some((i) => isScalar(i) && present(i.value))) {
    order.add(doc.createNode(column));
    changed = true;
  }
  let summaries = view.get("summaries");
  if (!isMap(summaries)) {
    summaries = doc.createNode({});
    view.set("summaries", summaries);
  }
  if (isMap(summaries) && !summaries.items.some((p) => present(isScalar(p.key) ? p.key.value : p.key))) {
    summaries.set(column, "Checked");
    changed = true;
  }
  if (changed) await ctx.vault.writeText(HABITS_BASE, doc.toString({ lineWidth: 0 }));
  return changed;
}

/** Registers the key as a checkbox property so Obsidian (incl. mobile) shows a toggle. */
async function addKeyToPropertyTypes(ctx: Ctx, key: string): Promise<boolean> {
  let json: Record<string, unknown> = {};
  if (await ctx.vault.exists(TYPES_JSON)) {
    try {
      json = JSON.parse(await ctx.vault.readText(TYPES_JSON)) as Record<string, unknown>;
    } catch {
      return false; // Obsidian owns this file; never overwrite one we can't parse.
    }
  }
  const types = (json.types ?? {}) as Record<string, unknown>;
  if (key in types) return false;
  json.types = { ...types, [key]: "checkbox" };
  await ctx.vault.writeText(TYPES_JSON, JSON.stringify(json, null, 2) + "\n");
  return true;
}

// ---------- habits ----------

export async function createHabit(ctx: Ctx, input: { name: string }) {
  const name = safeFileName(input.name);
  const key = habitKey(name);
  const habits = await loadHabits(ctx);
  const existing = habits.find((h) => h.name.toLowerCase() === name.toLowerCase() || h.key === key);

  let habit: Habit;
  let reactivated = false;
  if (existing?.active) {
    // Still (re)wire the key, so a create interrupted after writing the habit file can be retried.
    habit = existing;
  } else if (existing) {
    const rec = await ctx.vault.read(existing.path);
    setFields(rec.note, { active: true });
    await ctx.vault.write(existing.path, rec.note);
    habit = { ...existing, active: true };
    reactivated = true;
  } else {
    const path = `${FOLDERS.habits}/${name}.md`;
    const created = today(ctx);
    await ctx.vault.create(path, newNote({ key, active: true, created }));
    habit = { path, name, key, active: true, created };
  }

  const updated: string[] = [];
  if (await addKeyToDailyTemplate(ctx, habit.key)) updated.push(DAILY_TEMPLATE);
  if (await addKeyToHabitsBase(ctx, habit.key)) updated.push(HABITS_BASE);
  if (await addKeyToPropertyTypes(ctx, habit.key)) updated.push(TYPES_JSON);
  if (existing?.active && !updated.length) {
    throw new UserError(`Habit "${existing.name}" already exists (key ${existing.key})`);
  }
  return { ...habit, ...(reactivated ? { reactivated } : {}), updated };
}

export async function archiveHabit(ctx: Ctx, input: { name: string }): Promise<Habit> {
  const habit = resolveHabit(await loadHabits(ctx), input.name);
  if (habit.active) {
    const rec = await ctx.vault.read(habit.path);
    setFields(rec.note, { active: false });
    await ctx.vault.write(habit.path, rec.note);
  }
  return { ...habit, active: false };
}

// ---------- daily check-ins ----------

/** New daily note from System/Templates/Daily.md, with core Templates date/title tokens filled. */
async function dailyFromTemplate(ctx: Ctx, date: string) {
  if (!(await ctx.vault.exists(DAILY_TEMPLATE))) return newNote({ date });
  const text = (await ctx.vault.readText(DAILY_TEMPLATE)).replace(/\{\{(?:date(?::YYYY-MM-DD)?|title)\}\}/g, date);
  const note = parseNote(text);
  setFields(note, { date });
  return note;
}

export async function logHabit(
  ctx: Ctx,
  input: { habit?: string; habits?: string[]; date?: string; done?: boolean },
) {
  const refs = [...(input.habit ? [input.habit] : []), ...(input.habits ?? [])];
  if (!refs.length) throw new UserError("Pass habit or habits");
  const date = input.date ? assertIsoDate(input.date) : today(ctx);
  if (date > today(ctx)) throw new UserError(`Cannot log a future date (${date})`);
  const done = input.done ?? true;

  const all = await loadHabits(ctx);
  const targets = refs.map((r) => resolveHabit(all, r));
  const archived = targets.filter((h) => !h.active);
  if (archived.length) {
    throw new UserError(`Archived habit(s): ${archived.map((h) => h.name).join(", ")}. Re-create to reactivate.`);
  }

  const path = dailyPath(date);
  const created = !(await ctx.vault.exists(path));
  const rec = created ? { note: await dailyFromTemplate(ctx, date), data: {} as Record<string, unknown> } : await ctx.vault.read(path);
  const changes = targets.filter((h) => rec.data[h.key] !== done);
  setFields(rec.note, Object.fromEntries(changes.map((h) => [h.key, done])));
  if (created || changes.length) await ctx.vault.write(path, rec.note);

  return {
    path,
    date,
    done,
    habits: targets.map((h) => h.name),
    created,
    changed: created || changes.length > 0,
  };
}

/** Per-date set of habit keys marked true. Daily file name wins over its `date` property. */
async function loadDoneByKey(ctx: Ctx): Promise<Map<string, Set<string>>> {
  const { records } = await ctx.vault.scan(FOLDERS.daily);
  const byKey = new Map<string, Set<string>>();
  for (const r of records) {
    const date = isIsoDate(r.name) ? r.name : toIsoDate(r.data.date);
    if (!date) continue;
    for (const [k, v] of Object.entries(r.data)) {
      if (!k.startsWith("habit-") || v !== true) continue;
      const set = byKey.get(k) ?? new Set<string>();
      set.add(date);
      byKey.set(k, set);
    }
  }
  return byKey;
}

export interface HabitStatus {
  name: string;
  key: string;
  current_streak: number;
  longest_streak: number;
  done_in_range: number;
  days_in_range: number;
  completion_percent: number;
  done_today: boolean;
}

/** Streaks and completion for active habits. `to` defaults to today, `from` to 29 days before `to`. */
export async function habitStatus(ctx: Ctx, input: { from?: string; to?: string } = {}) {
  const to = input.to ? assertIsoDate(input.to, "to") : today(ctx);
  const from = input.from ? assertIsoDate(input.from, "from") : addDays(to, -29);
  if (from > to) throw new UserError("from must be on or before to");

  const [habits, doneByKey] = await Promise.all([loadHabits(ctx), loadDoneByKey(ctx)]);
  const statuses: HabitStatus[] = habits
    .filter((h) => h.active)
    .map((h) => {
      const done = doneByKey.get(h.key) ?? new Set<string>();
      // Days before the habit existed don't count against completion; backfilled check-ins move its start earlier.
      const first = [h.created, ...done].filter((d): d is string => !!d).sort()[0];
      const start = first && first > from ? first : from;
      let days = 0;
      let hits = 0;
      for (let d = start; d <= to; d = addDays(d, 1)) {
        days++;
        if (done.has(d)) hits++;
      }
      const { current, longest } = computeStreaks(done, to);
      return {
        name: h.name,
        key: h.key,
        current_streak: current,
        longest_streak: longest,
        done_in_range: hits,
        days_in_range: days,
        completion_percent: days ? Math.round((hits / days) * 1000) / 10 : 0,
        done_today: done.has(to),
      };
    });
  return { period: { from, to }, habits: statuses };
}
