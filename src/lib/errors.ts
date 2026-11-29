/** Expected, user-fixable failure. Its message is returned to Claude as-is. */
export class UserError extends Error {
  override name = "UserError";
}
