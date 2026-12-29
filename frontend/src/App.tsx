import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { BrowserRouter } from "react-router-dom"

import { configureHttp } from "@/api/http"
import { useSfxBridge } from "@/audio"
import { Toaster } from "@/components/ui/toast"
import { observeHttpDate } from "@/lib/clock"
import { shouldRetryQuery } from "@/queries/queries"
import { AppRoutes, SessionExpiryListener } from "@/router"
import { getAuthToken, useAuthStore } from "@/stores/auth.store"

/**
 * App-wide TanStack Query client (design `04` §5.5, §6):
 * - queries retry once via `shouldRetryQuery` (network/5xx only, never 4xx);
 *   the query hooks pass the same predicate explicitly,
 * - mutations never retry (`retry: 0`) — unknown outcomes refetch instead,
 * - window-focus refetch stays on, background polling stays off.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        refetchOnWindowFocus: true,
        refetchIntervalInBackground: false,
      },
      mutations: {
        retry: 0,
      },
    },
  })
}

/**
 * Singleton client. Exported so non-hook session code (e.g. a manual logout
 * handler) can clear the cache alongside `useAuthStore.getState().logout()`.
 */
export const queryClient = createQueryClient()

/**
 * HTTP wiring (design `04` §5.2, §6.1), registered once when this module is
 * evaluated: bearer token from the auth store, protected 401 →
 * `expireSession()` (which notifies the `SessionExpiryListener`), and every
 * response `Date` header → server clock.
 */
configureHttp({
  getToken: getAuthToken,
  onUnauthorized: () => useAuthStore.getState().expireSession(),
  onServerDate: observeHttpDate,
})

/**
 * App root: query cache → router → routes. `SessionExpiryListener` runs the
 * expiry timer and the `onUnauthorized` redirect inside the router;
 * `<Toaster />` is mounted exactly once here, and `useSfxBridge()` connects the
 * procedural sound engine (gesture unlock, UI clicks, camera whoosh/return,
 * robot beep, ambience) once for the whole app.
 */
export function App() {
  useSfxBridge()

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionExpiryListener />
        <AppRoutes />
        <Toaster />
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
