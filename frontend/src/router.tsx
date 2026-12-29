import { useEffect, useLayoutEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom"

import { LoginPage } from "@/features/auth/LoginPage"
import { RegisterPage } from "@/features/auth/RegisterPage"
import { RequireAuth } from "@/features/auth/RequireAuth"
import {
  handleUnauthorized,
  useSessionExpiryTimer,
} from "@/features/auth/sessionExpiry"
import { PlayPage } from "@/features/hub/PlayPage"
import { LandingPage } from "@/features/landing/LandingPage"
import { onUnauthorized } from "@/stores/auth.store"

/**
 * Mounted once inside the router by `App.tsx` (design `04` §6.1):
 *
 * - keeps the session-expiry timer armed (`useSessionExpiryTimer`), and
 * - registers the `onUnauthorized` store listener. The store fires it only on
 *   `expireSession()` (protected 401 or expiry timer), never on manual
 *   `logout()`. The listener cancels in-flight queries, clears the query cache
 *   and navigates to `/login?next=<encoded path+search>&reason=expired`
 *   (replace) unless already on `/login` or `/register`.
 */
export function SessionExpiryListener() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()

  // Latest committed location for the long-lived subscription below (layout
  // effects run before paint, so the listener always sees the current URL).
  const locationRef = useRef(location)
  useLayoutEffect(() => {
    locationRef.current = location
  })

  // Subscribe before arming the timer: effects run in declaration order, so an
  // expiry that has already elapsed when the timer arms still reaches us.
  useEffect(
    () =>
      onUnauthorized(() => {
        handleUnauthorized({
          cancelQueries: () => queryClient.cancelQueries(),
          clear: () => queryClient.clear(),
          navigate,
          location: locationRef.current,
        })
      }),
    [queryClient, navigate]
  )

  useSessionExpiryTimer()

  return null
}

/** Route table (design `04` §4.1). Rendered inside a router by `App.tsx`. */
export function AppRoutes() {
  return (
    <Routes>
      {/* FE-1f: real landing page (logged-in players may stay and log out). */}
      <Route path="/" element={<LandingPage />} />
      {/* FE-1g: real auth pages (public; signed-in visitors → safeNext(next)). */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      {/* Protected route: RequireAuth renders <Outlet /> for valid sessions. */}
      <Route path="/play" element={<RequireAuth />}>
        {/* FE-2h: real play page (boot gate + 3D hub / 2D workbench live there) */}
        <Route index element={<PlayPage />} />
      </Route>
      {/* Unknown paths (including unknown /play sub-paths) → landing. */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
