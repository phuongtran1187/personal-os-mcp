#!/usr/bin/env node
import fs from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveVaultRoot } from "./config.js";
import type { Ctx } from "./context.js";
import { createRateToVnd } from "./fx/rates.js";
import { registerFinanceTools } from "./tools/finance.js";
import { registerHabitTools } from "./tools/habits.js";
import { registerOverviewTools } from "./tools/overview.js";
import { registerProjectTools } from "./tools/projects.js";
import { Vault } from "./vault/store.js";

const root = resolveVaultRoot();
if (!fs.existsSync(root)) {
  // stdout is the MCP channel; diagnostics go to stderr.
  console.error(`[personal-os] vault not found: ${root} (set PERSONAL_OS_VAULT)`);
  process.exit(1);
}

const ctx: Ctx = { vault: new Vault(root), rateToVnd: createRateToVnd(), now: () => new Date() };

const server = new McpServer({ name: "personal-os", version: "0.1.0" });
registerFinanceTools(server, ctx);
registerHabitTools(server, ctx);
registerProjectTools(server, ctx);
registerOverviewTools(server, ctx);

await server.connect(new StdioServerTransport());
console.error(`[personal-os] ready, vault: ${root}`);
