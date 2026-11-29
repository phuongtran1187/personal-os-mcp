import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveVaultRoot } from "../config.js";
import { FOLDERS, OBSIDIAN_CONFIG, PROPERTY_TYPES, VAULT_FILES } from "./templates.js";

export interface InitResult {
  created: string[];
  skipped: string[];
  updated: string[];
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}

async function readJson(p: string): Promise<Record<string, unknown>> {
  if (!(await exists(p))) return {};
  return JSON.parse(await fs.readFile(p, "utf8")) as Record<string, unknown>;
}

/** Adds keys that are absent; returns true when something changed. */
function mergeMissing(target: Record<string, unknown>, defaults: Record<string, unknown>): boolean {
  let changed = false;
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in target)) {
      target[key] = value;
      changed = true;
    }
  }
  return changed;
}

/** Idempotent: creates missing folders/files, merges missing Obsidian config keys, never overwrites. */
export async function initVault(root: string): Promise<InitResult> {
  if (!(await exists(root))) {
    throw new Error(`Vault folder not found: ${root}. Create the vault in Obsidian first.`);
  }
  const result: InitResult = { created: [], skipped: [], updated: [] };

  for (const folder of Object.values(FOLDERS)) {
    await fs.mkdir(path.join(root, folder), { recursive: true });
  }

  for (const [rel, content] of Object.entries(VAULT_FILES)) {
    const abs = path.join(root, rel);
    if (await exists(abs)) {
      result.skipped.push(rel);
      continue;
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, { flag: "wx" });
    result.created.push(rel);
  }

  const obsidianDir = path.join(root, ".obsidian");
  await fs.mkdir(obsidianDir, { recursive: true });

  const configs: Array<[string, (json: Record<string, unknown>) => boolean]> = [
    ...Object.entries(OBSIDIAN_CONFIG).map(
      ([file, defaults]) => [file, (json: Record<string, unknown>) => mergeMissing(json, defaults)] as [
        string,
        (json: Record<string, unknown>) => boolean,
      ],
    ),
    [
      "types.json",
      (json) => {
        const types = (json.types ?? {}) as Record<string, unknown>;
        const changed = mergeMissing(types, PROPERTY_TYPES);
        json.types = types;
        return changed;
      },
    ],
  ];

  for (const [file, apply] of configs) {
    const abs = path.join(obsidianDir, file);
    const json = await readJson(abs);
    const rel = `.obsidian/${file}`;
    if (apply(json)) {
      await fs.writeFile(abs, JSON.stringify(json, null, 2) + "\n");
      result.updated.push(rel);
    } else {
      result.skipped.push(rel);
    }
  }

  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : resolveVaultRoot();
  initVault(root)
    .then((r) => {
      console.log(`Vault: ${root}`);
      for (const f of r.created) console.log(`  created  ${f}`);
      for (const f of r.updated) console.log(`  updated  ${f}`);
      for (const f of r.skipped) console.log(`  skipped  ${f}`);
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
