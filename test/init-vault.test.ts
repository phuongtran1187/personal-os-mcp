import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { initVault } from "../src/scaffold/init-vault.js";
import { VAULT_FILES } from "../src/scaffold/templates.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "pos-vault-"));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("initVault", () => {
  it("creates scaffold, then is a no-op on re-run", async () => {
    const first = await initVault(root);
    expect(first.created).toHaveLength(Object.keys(VAULT_FILES).length);

    const second = await initVault(root);
    expect(second.created).toEqual([]);
    expect(second.updated).toEqual([]);
  });

  it("scaffolds subscriptions: folder, dashboard, template and date property types", async () => {
    await initVault(root);
    await expect(fs.stat(path.join(root, "Finance/Subscriptions"))).resolves.toBeTruthy();
    const base = await fs.readFile(path.join(root, "Dashboards/Subscriptions.base"), "utf8");
    expect(base).toContain('file.inFolder("Finance/Subscriptions")');
    expect(await fs.readFile(path.join(root, "Home.md"), "utf8")).toContain("![[Dashboards/Subscriptions.base#Active]]");
    expect(await fs.readFile(path.join(root, "System/Templates/Subscription.md"), "utf8")).toContain("cycle: monthly");
    const types = JSON.parse(await fs.readFile(path.join(root, ".obsidian/types.json"), "utf8"));
    expect(types.types).toMatchObject({ next_due: "date", started: "date", cancelled_at: "date" });
  });

  it("never overwrites user files and keeps existing config values", async () => {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, "Home.md"), "mine");
    await fs.writeFile(
      path.join(root, ".obsidian/core-plugins.json"),
      JSON.stringify({ graph: true, templates: false }),
    );

    await initVault(root);

    expect(await fs.readFile(path.join(root, "Home.md"), "utf8")).toBe("mine");
    const plugins = JSON.parse(await fs.readFile(path.join(root, ".obsidian/core-plugins.json"), "utf8"));
    expect(plugins).toMatchObject({ graph: true, templates: false, bases: true });
  });

  it("writes valid YAML for every base file", async () => {
    for (const [rel, content] of Object.entries(VAULT_FILES)) {
      if (rel.endsWith(".base")) expect(() => parse(content), rel).not.toThrow();
    }
  });

  it("fails clearly when the vault folder is missing", async () => {
    await expect(initVault(path.join(root, "nope"))).rejects.toThrow(/Create the vault/);
  });
});
