import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { UserError } from "../lib/errors.js";
import { type Note, noteData, parseNote, stringifyNote } from "./frontmatter.js";
import { resolveInVault, toVaultRel } from "./paths.js";

// iCloud may have evicted a file; reading it triggers a download that can stall.
const READ_TIMEOUT_MS = 10_000;

export interface VaultRecord {
  path: string;
  name: string;
  note: Note;
  data: Record<string, unknown>;
}

export interface ScanResult {
  records: VaultRecord[];
  skipped: Array<{ path: string; reason: string }>;
}

export class Vault {
  constructor(readonly root: string) {}

  abs(rel: string): string {
    return resolveInVault(this.root, rel);
  }

  async exists(rel: string): Promise<boolean> {
    return fs.access(this.abs(rel)).then(
      () => true,
      () => false,
    );
  }

  async read(rel: string): Promise<VaultRecord> {
    let text: string;
    try {
      text = await fs.readFile(this.abs(rel), { encoding: "utf8", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new UserError(`Not found: ${rel}`);
      throw err;
    }
    const note = parseNote(text);
    return { path: rel, name: path.posix.basename(rel, ".md"), note, data: noteData(note) };
  }

  /** Atomic write: temp file in the same folder, then rename over the target. */
  async write(rel: string, note: Note): Promise<void> {
    const abs = this.abs(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${randomBytes(4).toString("hex")}.tmp`);
    await fs.writeFile(tmp, stringifyNote(note), "utf8");
    try {
      await fs.rename(tmp, abs);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  /** Writes a new note; fails instead of overwriting. */
  async create(rel: string, note: Note): Promise<void> {
    if (await this.exists(rel)) throw new UserError(`Already exists: ${rel}`);
    await this.write(rel, note);
  }

  /** First free path among "<base>.md", "<base> 2.md", ... */
  async freePath(dir: string, base: string, sep = " "): Promise<string> {
    for (let i = 1; ; i++) {
      const rel = `${dir}/${i === 1 ? base : `${base}${sep}${i}`}.md`;
      if (!(await this.exists(rel))) return rel;
    }
  }

  /** Moves a note into the vault's .trash folder (Obsidian's "move to vault trash"). */
  async trash(rel: string): Promise<string> {
    const src = this.abs(rel);
    await fs.access(src).catch(() => {
      throw new UserError(`Not found: ${rel}`);
    });
    const name = path.posix.basename(rel, ".md");
    const dest = await this.freePath(".trash", name);
    await fs.mkdir(path.dirname(this.abs(dest)), { recursive: true });
    await fs.rename(src, this.abs(dest));
    return dest;
  }

  /** Recursively lists .md notes under a folder (vault-relative paths, sorted). */
  async listNotes(folder: string): Promise<string[]> {
    const dir = this.abs(folder);
    let entries: string[];
    try {
      entries = await fs.readdir(dir, { recursive: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return entries
      .filter((e) => e.endsWith(".md") && !path.basename(e).startsWith("."))
      .map((e) => toVaultRel(this.root, path.join(dir, e)))
      .sort();
  }

  /** Reads every note in a folder; unreadable/invalid notes are reported, not fatal. */
  async scan(folder: string): Promise<ScanResult> {
    const result: ScanResult = { records: [], skipped: [] };
    const paths = await this.listNotes(folder);
    const settled = await Promise.allSettled(paths.map((p) => this.read(p)));
    settled.forEach((s, i) => {
      if (s.status === "fulfilled") result.records.push(s.value);
      else result.skipped.push({ path: paths[i]!, reason: s.reason instanceof Error ? s.reason.message : String(s.reason) });
    });
    return result;
  }
}
