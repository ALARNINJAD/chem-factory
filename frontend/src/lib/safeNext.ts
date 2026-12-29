/**
 * Validates the `next` redirect parameter used by the auth flow.
 *
 * Only the play route is ever a post-login destination, so anything that is
 * not `/play` with an optional query string (e.g. `?mode=2d`) falls back to
 * `/play`. This rejects open redirects (`//evil.com`, `https://…`,
 * `/\evil.com`), control characters, and `/login`/`/register` loops.
 */

export const DEFAULT_NEXT = "/play"

/** `/play` optionally followed by a query of URL-safe characters. */
const SAFE_NEXT_PATTERN = /^\/play(\?[A-Za-z0-9_=&%-]*)?$/

/** Returns `raw` when it is a safe play destination, otherwise `/play`. */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_NEXT
  return SAFE_NEXT_PATTERN.test(raw) ? raw : DEFAULT_NEXT
}
