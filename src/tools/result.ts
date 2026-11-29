import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { UserError } from "../lib/errors.js";

/** Runs a tool body; returns JSON text, or an isError result with an actionable message. */
export async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await fn();
    return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!(err instanceof UserError)) console.error("[personal-os] unexpected error:", err);
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}
