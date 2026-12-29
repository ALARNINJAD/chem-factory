/**
 * Auth session store (Zustand v5) — design §6.1.
 *
 * State: token + userId, username and expMs (decoded from the JWT payload),
 * `hydrated` (the persisted session is read synchronously when the store is
 * created) and `expired` (the last session ended through expiry rather than a
 * manual logout — lets the router add `reason=expired`).
 *
 * Persistence: `localStorage['chem-factory.session.v1'] = {token, userId, expMs}`.
 * Only the bearer token and the minimal user fields are stored — never a
 * password, never anything else. The token is never logged and never placed in
 * a URL. Storage helpers never throw, so the store is safe during SSR and when
 * localStorage is blocked.
 *
 * Wiring (kept outside this file to avoid circular imports):
 * - `router.tsx` registers `onUnauthorized(handler)` → cancel/clear queries and
 *   navigate to `/login?next=…&reason=expired`.
 * - `api/http.ts` sends `Authorization: Bearer ${getAuthToken()}` and calls
 *   `useAuthStore.getState().expireSession()` on a protected 401.
 * - Manual logout callers (player menu) call `logout()`, then
 *   `queryClient.clear()` and `resetClock()`.
 * - The expiry timer (`expMs` / `msUntilExpiry` + `timeoutDelay` from
 *   `lib/jwt.ts`) lives in the router/guard layer and calls `expireSession()`.
 */

import { create } from "zustand"
import { decodeJwtPayload, isTokenExpired } from "@/lib/jwt"
import { readJson, removeKey, storageKey, writeJson } from "@/lib/storage"

/** Persisted session key: `chem-factory.session.v1`. */
export const SESSION_STORAGE_KEY = storageKey("session", 1)

/** Shape written to localStorage. Never add sensitive or derived fields. */
export interface PersistedSession {
  token: string
  userId: number
  /** JWT `exp` in epoch milliseconds (equals `exp * 1000`). */
  expMs: number
}

/** Input for `setSession`: the login response `{token, user_id}`. */
export interface SessionInput {
  token: string
  userId: number
}

export interface AuthState {
  token: string | null
  userId: number | null
  username: string | null
  /** Session expiry in epoch milliseconds (JWT `exp * 1000`). */
  expMs: number | null
  /** Always `true` once created: localStorage is read synchronously. */
  hydrated: boolean
  /** `true` when the session ended through expiry; reset on login/logout. */
  expired: boolean
  /**
   * Establishes a session from a login/register response. `username` and
   * `expMs` are decoded from the JWT payload; `userId` comes from the caller
   * (the login response `user_id`). A malformed, un-decodable or already
   * expired token, or an invalid `userId`, never establishes a session: any
   * existing session and persisted data are cleared and `expired` stays
   * `false`.
   */
  setSession(session: SessionInput): void
  /**
   * Manual logout: clears state + persisted session. Does NOT mark the
   * session expired and does NOT notify `onUnauthorized` listeners.
   * Callers also clear the query cache and reset the server clock.
   */
  logout(): void
  /**
   * Expiry / protected-401 handler: clears state + persisted session, sets
   * `expired = true` and notifies `onUnauthorized` listeners — only when a
   * session was active (so repeated or concurrent 401s notify once).
   */
  expireSession(): void
  /**
   * Re-reads the persisted session and replaces the in-memory state. Called
   * at store creation; exposed for tests and explicit re-syncs. An expired
   * persisted session is removed and sets `expired = true`; missing or
   * malformed data logs out with `expired = false`.
   */
  hydrate(): void
  /** `true` when a session has an `expMs` at or before `now`. */
  isExpired(now?: number): boolean
}

/** Notified by `expireSession()`; registered from the router layer. */
export type UnauthorizedHandler = () => void

const unauthorizedHandlers = new Set<UnauthorizedHandler>()

/**
 * Subscribes to session expiry (`expireSession()`). Returns an unsubscribe
 * function. Registering multiple handlers is allowed; manual `logout()` does
 * not notify them.
 */
export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedHandlers.add(handler)
  return () => {
    unauthorizedHandlers.delete(handler)
  }
}

function notifyUnauthorized(): void {
  for (const handler of [...unauthorizedHandlers]) {
    try {
      handler()
    } catch (error) {
      console.error("[auth] unauthorized handler failed", error)
    }
  }
}

type SessionFields = Pick<AuthState, "token" | "userId" | "username" | "expMs">

const SIGNED_OUT: SessionFields = {
  token: null,
  userId: null,
  username: null,
  expMs: null,
}

type StoredSession =
  | { status: "valid"; fields: SessionFields & { token: string } }
  | { status: "expired" }
  | { status: "invalid" }

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/**
 * Validates a parsed localStorage value as `PersistedSession` and checks the
 * token. `expMs` must match the token's own `exp * 1000`; a mismatch counts as
 * malformed storage (the token is the source of truth for expiry).
 */
function parseStoredSession(raw: unknown, nowMs: number): StoredSession {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { status: "invalid" }
  }
  const { token, userId, expMs } = raw as Record<string, unknown>
  if (typeof token !== "string" || token.length === 0) {
    return { status: "invalid" }
  }
  if (!isPositiveSafeInteger(userId)) return { status: "invalid" }
  if (!isPositiveSafeInteger(expMs)) return { status: "invalid" }

  const payload = decodeJwtPayload(token)
  if (!payload) return { status: "invalid" }
  const tokenExpMs = payload.exp * 1000
  if (!Number.isFinite(tokenExpMs) || tokenExpMs !== expMs) {
    return { status: "invalid" }
  }
  if (isTokenExpired(token, nowMs)) return { status: "expired" }

  return {
    status: "valid",
    fields: { token, userId, username: payload.username, expMs: tokenExpMs },
  }
}

/** Distinguishes a missing/unparseable entry from a stored JSON `null`. */
const MISSING_SESSION = Symbol("missing-session")

/** Reads localStorage and returns the fields + expiry flag; cleans bad data. */
function loadSession(nowMs: number): {
  fields: SessionFields
  expired: boolean
} {
  const raw = readJson<unknown>(SESSION_STORAGE_KEY, MISSING_SESSION)
  if (raw === MISSING_SESSION) {
    // Missing (no-op) or corrupt JSON (removed): there is no session to read.
    removeKey(SESSION_STORAGE_KEY)
    return { fields: { ...SIGNED_OUT }, expired: false }
  }

  const stored = parseStoredSession(raw, nowMs)
  if (stored.status === "valid") {
    return { fields: stored.fields, expired: false }
  }
  removeKey(SESSION_STORAGE_KEY)
  return { fields: { ...SIGNED_OUT }, expired: stored.status === "expired" }
}

const boot = loadSession(Date.now())

export const useAuthStore = create<AuthState>()((set, get) => ({
  ...boot.fields,
  hydrated: true,
  expired: boot.expired,

  setSession: ({ token, userId }) => {
    const payload = decodeJwtPayload(token)
    const expMs = payload ? payload.exp * 1000 : Number.NaN
    if (
      !payload ||
      !Number.isFinite(expMs) ||
      expMs <= Date.now() ||
      !isPositiveSafeInteger(userId)
    ) {
      removeKey(SESSION_STORAGE_KEY)
      set({ ...SIGNED_OUT, hydrated: true, expired: false })
      return
    }

    const persisted: PersistedSession = { token, userId, expMs }
    writeJson(SESSION_STORAGE_KEY, persisted)
    set({
      token,
      userId,
      username: payload.username,
      expMs,
      hydrated: true,
      expired: false,
    })
  },

  logout: () => {
    removeKey(SESSION_STORAGE_KEY)
    set({ ...SIGNED_OUT, hydrated: true, expired: false })
  },

  expireSession: () => {
    const hadSession = get().token !== null
    removeKey(SESSION_STORAGE_KEY)
    set({
      ...SIGNED_OUT,
      hydrated: true,
      expired: hadSession ? true : get().expired,
    })
    if (hadSession) notifyUnauthorized()
  },

  hydrate: () => {
    const next = loadSession(Date.now())
    set({ ...next.fields, hydrated: true, expired: next.expired })
  },

  isExpired: (now) => {
    const { expMs } = get()
    return expMs !== null && expMs <= (now ?? Date.now())
  },
}))

/** Selector: `true` when a bearer token is present (expiry tracked separately). */
export const selectIsAuthenticated = (state: AuthState): boolean =>
  state.token !== null

/** Selector: bearer token or `null`. */
export const selectAccessToken = (state: AuthState): string | null =>
  state.token

/** Non-reactive token read for `api/http.ts` (`getAuthToken()`). */
export function getAuthToken(): string | null {
  return useAuthStore.getState().token
}
