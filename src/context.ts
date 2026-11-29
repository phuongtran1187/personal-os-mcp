import type { RateToVnd } from "./fx/rates.js";
import { localDate } from "./lib/dates.js";
import type { Vault } from "./vault/store.js";

/** Dependencies shared by all tools; injectable for tests. */
export interface Ctx {
  vault: Vault;
  rateToVnd: RateToVnd;
  now: () => Date;
}

export function today(ctx: Ctx): string {
  return localDate(ctx.now());
}
