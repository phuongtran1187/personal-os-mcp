# Code Standards

Last updated: 2026-11-29.

## Layout

- Domain logic lives in `src/<domain>/service.ts` and takes `Ctx` as its first argument.
- MCP wiring lives in `src/tools/<domain>.ts`. It only declares tools (snake_case name, description, zod schema) and calls the service through `run()`.
- A new tool group gets a `register<Domain>Tools(server, ctx)` call in `src/index.ts`.
- Services use `Vault` (`src/vault/store.ts`) for file access. Do not call `fs` directly from a service.

## Errors

- Throw `UserError` (`src/lib/errors.ts`) for input the user or Claude can fix: unknown account, bad date, ambiguous task title, missing FX rate.
- Write messages that say what to do next, such as "Create one with add_account" or "Pass fx_rate". Claude shows them to the user.
- Other errors are logged to stderr by `run()` and returned with the same message shape.

## Dates and time

- Read the current time only through `ctx.now()` and `today(ctx)`. Do not call `Date.now()` or `new Date()` in services.
- Use `localDate()` or `today(ctx)` for the day. Never derive "today" from `toISOString()`: it gives the UTC date, which is the previous day before 07:00 in Vietnam (UTC+7).
- Date fields are `YYYY-MM-DD` strings. Validate input with `assertIsoDate()`. Compare dates as strings.

## Vault data

- Frontmatter keys are flat and snake_case (`opening_balance`, `done_at`). Nested objects are not allowed, because Obsidian's Properties UI cannot edit them.
- Update notes with `setFields()`. Leave unknown keys and the body untouched.
- Never delete user files. Move them with `Vault.trash()`.
- Writes are atomic. Create operations must fail, not overwrite.
- Scaffold names in `src/scaffold/templates.ts` (folders, property names, dashboard filters) are a data contract shared with the services. Change both together.
- File names keep spaces and Vietnamese letters (`safeFileName()`). Habit keys and transaction file-name suffixes use the ASCII `slugify()`.

## Output

- Stdout is reserved for MCP JSON-RPC. Server code logs with `console.error`. `init-vault` is a CLI and prints with `console.log`.
- Tool results are JSON text from `run()`. Keep result fields in snake_case, and money in VND as integers.

## TypeScript

- `strict` and `noUncheckedIndexedAccess` are on. Use `!` only after a check.
- Use ES modules with `.js` suffixes in relative imports (NodeNext).
- No linter is configured. `pnpm typecheck` is the static gate.

## Testing

- Tests use vitest (`pnpm test`) and run with no network. Put new tests in `test/<domain>.test.ts`.
- Build a context with `makeCtx()` from `test/helpers.ts`. It gives a temp vault scaffolded by `initVault`, a fixed clock (`2026-11-29T14:32:05` by default), and an FX stub (USD = 25,000 VND). Pass `now` or `rateToVnd` to override.
- Test the service, not the MCP wiring. Cover the failure paths that return `UserError`.
- Test names describe behavior, not tickets or phases.

## Commits and gates

- Use conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`). Do not mention AI tools in messages.
- Before committing: `pnpm typecheck && pnpm test`. Run `pnpm build` too when the change affects `dist/` behavior, because Claude runs the built server.
- Never commit `.env` files, tokens or personal vault content.
