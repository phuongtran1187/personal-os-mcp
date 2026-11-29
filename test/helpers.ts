import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Ctx } from "../src/context.js";
import type { RateToVnd } from "../src/fx/rates.js";
import { initVault } from "../src/scaffold/init-vault.js";
import { Vault } from "../src/vault/store.js";

/** Scaffolded temp vault with a fixed clock and a rate stub (USD = 25,000 VND unless overridden). */
export async function makeCtx(opts: { now?: string; rateToVnd?: RateToVnd } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pos-test-"));
  await initVault(root);
  const fxCalls: Array<[string, string]> = [];
  const ctx: Ctx = {
    vault: new Vault(root),
    now: () => new Date(opts.now ?? "2026-11-29T14:32:05"),
    rateToVnd:
      opts.rateToVnd ??
      (async (cur, date) => {
        fxCalls.push([cur, date]);
        return { rate: cur === "USD" ? 25_000 : 1, source: `stub ${date}` };
      }),
  };
  return { ctx, root, fxCalls, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}
