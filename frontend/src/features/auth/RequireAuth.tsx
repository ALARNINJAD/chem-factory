import { useLayoutEffect } from "react"
import { Navigate, Outlet, useLocation } from "react-router-dom"

import { loginRedirectUrl } from "@/features/auth/sessionExpiry"
import { useAuthStore } from "@/stores/auth.store"

/**
 * Route guard for protected routes (design `04` §4.1, §6.1). Wrap the route
 * element (`<Route path="/play" element={<RequireAuth />}>` with the page as
 * the index child) — it renders `<Outlet />` only for an active session.
 *
 * - No token: `<Navigate replace>` to `/login?next=<encoded path+search>`, or
 *   `…&reason=expired` when the session ended through expiry (`store.expired`).
 *   Auth pages never receive a `next`, and only internal paths are encoded.
 * - Token present but already past `expMs` (e.g. the tab slept and the expiry
 *   timer is late): `expireSession()` runs in a layout effect, flipping the
 *   store to `expired` so the redirect below carries `reason=expired` before
 *   the browser paints.
 * - `hydrated === false`: renders nothing — neither protected content nor a
 *   redirect — so there is never a flash of protected UI.
 */
export function RequireAuth() {
  const token = useAuthStore((state) => state.token)
  const expMs = useAuthStore((state) => state.expMs)
  const expired = useAuthStore((state) => state.expired)
  const hydrated = useAuthStore((state) => state.hydrated)
  const location = useLocation()

  useLayoutEffect(() => {
    if (token === null || expMs === null) return
    if (expMs <= Date.now()) useAuthStore.getState().expireSession()
  }, [token, expMs])

  if (!hydrated) return null
  if (token === null) {
    return <Navigate to={loginRedirectUrl(location, { expired })} replace />
  }
  return <Outlet />
}
