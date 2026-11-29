import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newNote, noteData, parseNote, setFields, stringifyNote } from "../src/vault/frontmatter.js";
import { linkTarget, resolveInVault, safeFileName, slugify } from "../src/vault/paths.js";
import { makeCtx } from "./helpers.js";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => cleanup?.());

describe("paths", () => {
  it("rejects paths escaping the vault", () => {
    expect(() => resolveInVault("/v", "../x.md")).toThrow(/outside/);
    expect(() => resolveInVault("/v", "a/../../x.md")).toThrow(/outside/);
    expect(() => resolveInVault("/v", "/etc/passwd")).toThrow(/relative/);
    expect(resolveInVault("/v", "Tasks/a.md")).toBe("/v/Tasks/a.md");
  });

  it("slugifies Vietnamese and sanitizes file names", () => {
    expect(slugify("Đọc sách mỗi ngày")).toBe("doc-sach-moi-ngay");
    expect(safeFileName('Fix: a/b "c" #1')).toBe("Fix a b c 1");
    expect(safeFileName("Tập thể dục")).toBe("Tập thể dục");
    expect(() => safeFileName(" / ")).toThrow();
  });

  it("reads link targets in all shapes", () => {
    expect(linkTarget("[[Finance/Accounts/Cash|Cash]]")).toBe("Cash");
    expect(linkTarget("[[Cash]]")).toBe("Cash");
    expect(linkTarget("Cash")).toBe("Cash");
    expect(linkTarget(null)).toBeUndefined();
  });
});

describe("frontmatter", () => {
  it("round-trips unknown keys, comments and body", () => {
    const text = "---\n# mine\nfoo: 1\ntags:\n  - a\n---\n\nBody text\n";
    const note = parseNote(text);
    setFields(note, { amount: 5, skip: undefined });
    const out = stringifyNote(note);
    expect(out).toContain("# mine");
    expect(out).toContain("foo: 1");
    expect(out).toContain("amount: 5");
    expect(out).not.toContain("skip");
    expect(out.endsWith("\nBody text\n")).toBe(true);
    expect(noteData(parseNote(out))).toMatchObject({ foo: 1, tags: ["a"], amount: 5 });
  });

  it("handles empty and missing frontmatter", () => {
    const empty = parseNote("---\n---\nhello");
    setFields(empty, { a: 1 });
    expect(stringifyNote(empty)).toBe("---\na: 1\n---\nhello");
    expect(parseNote("no fm").body).toBe("no fm");
  });

  it("keeps dates as plain strings and quotes wikilinks", () => {
    const out = stringifyNote(newNote({ date: "2026-11-29", account: "[[A|A]]" }));
    const data = noteData(parseNote(out));
    expect(data.date).toBe("2026-11-29");
    expect(data.account).toBe("[[A|A]]");
  });
});

describe("Vault", () => {
  it("writes atomically, refuses overwrite on create, trashes", async () => {
    const t = await makeCtx();
    cleanup = t.cleanup;
    const { vault } = t.ctx;
    await vault.create("Tasks/a.md", newNote({ status: "todo" }));
    await expect(vault.create("Tasks/a.md", newNote({}))).rejects.toThrow(/Already exists/);
    const files = await fs.readdir(path.join(t.root, "Tasks"));
    expect(files).toEqual(["a.md"]); // no temp files left behind

    expect(await vault.freePath("Tasks", "a")).toBe("Tasks/a 2.md");
    const dest = await vault.trash("Tasks/a.md");
    expect(dest).toBe(".trash/a.md");
    expect(await vault.exists("Tasks/a.md")).toBe(false);
  });

  it("scan reports invalid notes instead of failing", async () => {
    const t = await makeCtx();
    cleanup = t.cleanup;
    await fs.writeFile(path.join(t.root, "Tasks/bad.md"), "---\nfoo: [unclosed\n---\n");
    await fs.writeFile(path.join(t.root, "Tasks/good.md"), "---\nstatus: todo\n---\n");
    const { records, skipped } = await t.ctx.vault.scan("Tasks");
    expect(records.map((r) => r.name)).toEqual(["good"]);
    expect(skipped[0]?.path).toBe("Tasks/bad.md");
  });
});
