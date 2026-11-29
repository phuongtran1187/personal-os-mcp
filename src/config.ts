import os from "node:os";
import path from "node:path";

export const DEFAULT_VAULT = path.join(
  os.homedir(),
  "Library/Mobile Documents/iCloud~md~obsidian/Documents/Phuong OS",
);

/** Vault root from PERSONAL_OS_VAULT (supports leading ~), else the iCloud default. */
export function resolveVaultRoot(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.PERSONAL_OS_VAULT?.trim() || DEFAULT_VAULT;
  const expanded =
    raw === "~" ? os.homedir() : raw.startsWith("~/") ? path.join(os.homedir(), raw.slice(2)) : raw;
  return path.resolve(expanded);
}
