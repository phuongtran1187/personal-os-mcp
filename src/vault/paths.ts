import path from "node:path";
import { UserError } from "../lib/errors.js";

/** Resolves a vault-relative path; rejects anything that escapes the vault root. */
export function resolveInVault(root: string, rel: string): string {
  if (path.isAbsolute(rel)) throw new UserError(`Path must be relative to the vault: ${rel}`);
  const abs = path.resolve(root, rel);
  const back = path.relative(root, abs);
  if (back === "" || back.startsWith("..") || path.isAbsolute(back)) {
    throw new UserError(`Path is outside the vault: ${rel}`);
  }
  return abs;
}

/** True when a vault-relative path names a .md note inside `folder` (".." segments resolved first). */
export function isNoteIn(rel: string, folder: string): boolean {
  const norm = path.posix.normalize(rel.replaceAll("\\", "/"));
  return norm === rel && norm.startsWith(`${folder}/`) && norm.endsWith(".md");
}

/** Vault-relative path with forward slashes (stable across platforms). */
export function toVaultRel(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join("/");
}

/** Readable file name: keeps Vietnamese and spaces, drops characters Obsidian/iCloud reject. */
export function safeFileName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120)
    .trim();
  if (!clean) throw new UserError(`"${name}" is not a usable name`);
  return clean;
}

/** ASCII slug for keys and file-name suffixes ("Đọc sách" → "doc-sach"). */
export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** Wikilink stored in frontmatter: "[[Folder/Name|Name]]". */
export function wikiLink(folder: string, name: string): string {
  return `[[${folder}/${name}|${name}]]`;
}

/** Extracts the note name from "[[Folder/Name|Alias]]", "[[Name]]" or a plain "Name". */
export function linkTarget(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const m = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(value.trim());
  const target = m ? m[1]! : value.trim();
  return path.posix.basename(target).replace(/\.md$/, "");
}
