/**
 * Session-expiry helpers (design `04` §6.1) used by the router layer.
 *
 * - `loginRedirectUrl`: builds the `/login?next=…[&reason=expired]` target from
 *   the current location. `next` is only attached for internal, non-auth paths
 *   (percent-encoded with `encodeURIComponent`); consumers validate it again
 *   with `safeNext()` before navigating, so neither side can produce an open
 *   redirect.
 * - `startSessionExpiryTimer`: chunked timeout (via `timeoutDelay`) that calls
 *   `onExpire` when the JWT expiry is reached — also for expiries further away
 *   than the 2^31−1 ms `setTimeout` limit.
 * - `useSessionExpiryTimer`: React binding that (re)arms the timer whenever the
 *   auth store's token / `expMs` change and calls `expireSession()` on expiry.
 * - `handleUnauthorized`: body of the `onUnauthorized` store listener — cancel
 *   in-flight queries, clear the cache, then go to login with `reason=expired`
 *   (navigation is skipped while already on `/login` or `/register`).
 */

import { useEffect } from "react"
import { timeoutDelay } from "@/lib/jwt"
import { useAuthStore } from "@/stores/auth.store"

/** Minimal location shape needed to build redirects (`useLocation()`). */
export interface LocationLike {
  pathname: string
  search: string
}

/** `true` for the public auth routes (`/login`, `/register`; trailing slash ok). */
export function isAuthPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname
  return normalized === "/login" || normalized === "/register"
}

/**
 * Current path + query string for the `next` parameter, or `null` when it must
 * not be attached: not an internal path, protocol-relative (`//host`), or an
 * auth page (which would loop back to login).
 */
export function returnPath(location: LocationLike): string | null {
  const { pathname, search } = location
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return null
  if (pathname.startsWith("//")) return null
  if (isAuthPath(pathname)) return null
  return `${pathname}${search}`
}

/**
 * `/login` target for `location`. The raw path + search is percent-encoded as
 * `next` (not normalized with `safeNext` — that happens when `next` is
 * consumed); `reason=expired` is appended last, as in the design:
 * `/login?next=<encoded path+search>&reason=expired`.
 */
export function loginRedirectUrl(
  location: LocationLike,
  options: { expired?: boolean } = {}
): string {
  const next = returnPath(location)
  const params: string[] = []
  if (next !== null) params.push(`next=${encodeURIComponent(next)}`)
  if (options.expired === true) params.push("reason=expired")
  return params.length === 0 ? "/login" : `/login?${params.join("&")}`
}

/**
 * Arms a chunked timeout that calls `onExpire` once when the clock reaches
 * `expMs` (epoch ms). `setTimeout` cannot wait longer than `MAX_TIMEOUT_MS`
 * (~24.8 days), so longer expiries re-arm per chunk and re-read the clock on
 * every chunk (a sleep/clock jump past `expMs` expires on wake-up instead of
 * waiting out the stale chunk). An expiry that has already elapsed calls
 * `onExpire` synchronously. Returns a cleanup that clears the pending timer and
 * guarantees `onExpire` is never called afterwards.
 */
export function startSessionExpiryTimer(
  expMs: number,
  onExpire: () => void,
  now: () => number = Date.now
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false

  const arm = (): void => {
    if (cancelled) return
    const delay = timeoutDelay(expMs - now())
    if (delay <= 0) {
      cancelled = true
      timer = undefined
      onExpire()
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      arm()
    }, delay)
  }

  arm()

  return () => {
    cancelled = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
}

/**
 * Keeps one expiry timer armed for the active session. Re-arms when `token` or
 * `expMs` changes (login, logout, re-login) and cleans up on unmount, so it is
 * safe under StrictMode's double mount. When it fires, the session is expired
 * through the store (`expireSession()`), which notifies the `onUnauthorized`
 * listener (cancel/clear queries + redirect to login with `reason=expired`).
 */
export function useSessionExpiryTimer(): void {
  const token = useAuthStore((state) => state.token)
  const expMs = useAuthStore((state) => state.expMs)

  useEffect(() => {
    if (token === null || expMs === null) return
    return startSessionExpiryTimer(expMs, () => {
      const state = useAuthStore.getState()
      // Only ever expire the exact session this timer was armed for.
      if (state.token === token) state.expireSession()
    })
  }, [token, expMs])
}

/** Dependencies of `handleUnauthorized` (narrowed for easy testing). */
export interface UnauthorizedDeps {
  cancelQueries: () => unknown
  clear: () => void
  navigate: (to: string, options?: { replace?: boolean }) => void
  location: LocationLike
}

/**
 * Body of the `onUnauthorized` store listener. The store notifies it only on
 * `expireSession()` (protected 401 or expiry timer) — never on manual
 * `logout()`. In-flight queries are cancelled and the cache is dropped in every
 * case; navigation to `/login?next=…&reason=expired` (replace) is skipped when
 * the user is already on `/login` or `/register`.
 */
export function handleUnauthorized({
  cancelQueries,
  clear,
  navigate,
  location,
}: UnauthorizedDeps): void {
  void cancelQueries()
  clear()
  if (isAuthPath(location.pathname)) return
  navigate(loginRedirectUrl(location, { expired: true }), { replace: true })
}
