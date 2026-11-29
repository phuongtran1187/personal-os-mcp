import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { Ctx } from "../src/context.js";
import { archiveHabit, createHabit, habitStatus, logHabit } from "../src/habits/service.js";
import { makeCtx } from "./helpers.js";

let ctx: Ctx;
let root: string;
let cleanup: () => Promise<void>;
const read = (rel: string) => fs.readFile(path.join(root, rel), "utf8");

beforeEach(async () => {
  ({ ctx, root, cleanup } = await makeCtx());
});
afterEach(async () => cleanup());

describe("createHabit", () => {
  it("writes the habit and wires template, dashboard and property type", async () => {
    const h = await createHabit(ctx, { name: "Learn English" });
    expect(h).toMatchObject({ path: "Habits/Learn English.md", key: "habit-learn-english", active: true, created: "2026-11-29" });
    expect(h.updated).toEqual(["System/Templates/Daily.md", "Dashboards/Habits.base", ".obsidian/types.json"]);

    const template = await read("System/Templates/Daily.md");
    expect(template).toContain('date: "{{date:YYYY-MM-DD}}"');
    expect(template).toContain("habit-learn-english: false");

    const base = parse(await read("Dashboards/Habits.base"));
    const view = base.views.find((v: { name: string }) => v.name === "Last 30 days");
    expect(view.order).toContain("note.habit-learn-english");
    expect(view.summaries).toEqual({ "note.habit-learn-english": "Checked" });

    const types = JSON.parse(await read(".obsidian/types.json"));
    expect(types.types["habit-learn-english"]).toBe("checkbox");
  });

  it("keeps user edits to the dashboard and is idempotent per key", async () => {
    const baseRel = "Dashboards/Habits.base";
    await fs.writeFile(path.join(root, baseRel), (await read(baseRel)).replace("views:", "# my comment\nviews:"));
    await createHabit(ctx, { name: "Exercise" });
    await expect(createHabit(ctx, { name: "exercise" })).rejects.toThrow(/already exists/);
    const text = await read(baseRel);
    expect(text).toContain("# my comment");
    expect(text.match(/note\.habit-exercise/g)).toHaveLength(2); // order + summaries
  });

  it("recognizes columns Obsidian rewrote without the note. prefix", async () => {
    await createHabit(ctx, { name: "Exercise" });
    await archiveHabit(ctx, { name: "Exercise" });
    const baseRel = "Dashboards/Habits.base";
    await fs.writeFile(path.join(root, baseRel), (await read(baseRel)).replaceAll("note.habit-exercise", "habit-exercise"));
    expect((await createHabit(ctx, { name: "Exercise" })).updated).toEqual([]);
    expect((await read(baseRel)).match(/habit-exercise/g)).toHaveLength(2);
  });

  it("a retry repairs wiring left undone by an interrupted create", async () => {
    await createHabit(ctx, { name: "Exercise" });
    const baseRel = "Dashboards/Habits.base";
    await fs.writeFile(path.join(root, baseRel), (await read(baseRel)).replace(/\n\s+- note\.habit-exercise/, ""));
    expect((await createHabit(ctx, { name: "Exercise" })).updated).toEqual([baseRel]);
  });

  it("leaves an unparseable types.json untouched", async () => {
    await fs.writeFile(path.join(root, ".obsidian/types.json"), "{broken");
    const h = await createHabit(ctx, { name: "Exercise" });
    expect(h.updated).not.toContain(".obsidian/types.json");
    expect(await read(".obsidian/types.json")).toBe("{broken");
  });

  it("skips hand-made habit notes that can't form a key", async () => {
    await fs.writeFile(path.join(root, "Habits/运动.md"), "---\nactive: true\n---\n");
    await createHabit(ctx, { name: "Exercise" });
    expect((await habitStatus(ctx)).habits.map((h) => h.name)).toEqual(["Exercise"]);
  });

  it("reactivates an archived habit instead of duplicating it", async () => {
    await createHabit(ctx, { name: "Exercise" });
    await archiveHabit(ctx, { name: "Exercise" });
    expect((await habitStatus(ctx)).habits).toEqual([]);
    const again = await createHabit(ctx, { name: "Exercise" });
    expect(again).toMatchObject({ active: true, reactivated: true, updated: [] });
  });
});

describe("logHabit", () => {
  beforeEach(async () => {
    await createHabit(ctx, { name: "Exercise" });
    await createHabit(ctx, { name: "Learn English" });
  });

  it("creates the daily note from the template with all habit keys", async () => {
    const r = await logHabit(ctx, { habit: "exercise" });
    expect(r).toMatchObject({ path: "Daily/2026/2026-11-29.md", created: true, changed: true });
    const data = parse((await read(r.path)).split("---")[1]!);
    expect(data).toEqual({ date: "2026-11-29", "habit-exercise": true, "habit-learn-english": false });
  });

  it("re-logging is a no-op diff, and user body/props are preserved", async () => {
    const { path: rel } = await logHabit(ctx, { habit: "Exercise", date: "2026-11-28" });
    const abs = path.join(root, rel);
    await fs.writeFile(abs, (await read(rel)).replace("---\n", "---\nmood: good\n") + "Ran 5km\n");
    const before = await fs.stat(abs);
    const before_text = await read(rel);

    const again = await logHabit(ctx, { habit: "Exercise", date: "2026-11-28" });
    expect(again.changed).toBe(false);
    expect(await read(rel)).toBe(before_text);
    expect((await fs.stat(abs)).mtimeMs).toBe(before.mtimeMs);

    await logHabit(ctx, { habits: ["Learn English"], date: "2026-11-28" });
    const text = await read(rel);
    expect(text).toContain("mood: good");
    expect(text).toContain("Ran 5km");
    expect(text).toContain("habit-learn-english: true");
  });

  it("rejects unknown, archived and future habits/dates", async () => {
    await expect(logHabit(ctx, { habit: "Read" })).rejects.toThrow(/Active habits: Exercise, Learn English/);
    await expect(logHabit(ctx, { habit: "Exercise", date: "2026-11-30" })).rejects.toThrow(/future/);
    await archiveHabit(ctx, { name: "Exercise" });
    await expect(logHabit(ctx, { habit: "Exercise" })).rejects.toThrow(/Archived/);
    await expect(logHabit(ctx, {})).rejects.toThrow(/habit or habits/);
  });
});

describe("habitStatus", () => {
  it("computes streaks and completion, counting a missing daily file as not done", async () => {
    await createHabit(ctx, { name: "Exercise" });
    for (const date of ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-27", "2026-11-28"]) {
      await logHabit(ctx, { habit: "Exercise", date });
    }
    await logHabit(ctx, { habit: "Exercise", date: "2026-11-26", done: false });
    // A hand-made note on the phone also counts.
    await fs.mkdir(path.join(root, "Daily/2026"), { recursive: true });
    await fs.writeFile(path.join(root, "Daily/2026/2026-11-19.md"), "---\nhabit-exercise: true\n---\n");

    const s = await habitStatus(ctx, { from: "2026-11-20", to: "2026-11-29" });
    expect(s.habits).toEqual([
      {
        name: "Exercise",
        key: "habit-exercise",
        current_streak: 2,
        longest_streak: 4,
        done_in_range: 5,
        days_in_range: 10,
        completion_percent: 50,
        done_today: false,
      },
    ]);
  });

  it("does not count days before the habit was created", async () => {
    await createHabit(ctx, { name: "Exercise" });
    await logHabit(ctx, { habit: "Exercise" });
    const s = await habitStatus(ctx);
    expect(s.period).toEqual({ from: "2026-10-31", to: "2026-11-29" });
    expect(s.habits[0]).toMatchObject({ days_in_range: 1, completion_percent: 100, done_today: true, current_streak: 1 });
  });
});
