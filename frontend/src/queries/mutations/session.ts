/**
 * Session mutations (design `04` §5.6): `useLogin` and `useRegister`.
 *
 * Neither hook navigates or renders copy — the auth pages (FE-1g) own
 * routing, inline 401/403 errors and pending UI.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { login, register } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type {
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  RegisterResponse,
} from "@/api/types"
import { useAuthStore } from "@/stores/auth.store"

/**
 * `POST /auth/login` → `LoginResponse`.
 *
 * Variables: `{ username, password }`.
 *
 * On success the session is stored with
 * `useAuthStore.getState().setSession({ token, userId: user_id })` and the
 * whole query cache is cleared (`queryClient.clear()`), so the hub fetches
 * everything fresh for the signed-in user. Nothing is navigated here: the
 * page awaits the mutation and then routes to `safeNext(next)`.
 *
 * Errors (401 wrong credentials, network, 5xx) propagate unchanged and never
 * touch the session or the cache. Login is a public endpoint, so its 401
 * does not fire the global session-expiry redirect.
 */
export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation<LoginResponse, Error, LoginRequest>({
    mutationFn: (credentials) => login(credentials),
    retry: 0,
    onSuccess: (data) => {
      useAuthStore
        .getState()
        .setSession({ token: data.token, userId: data.user_id })
      queryClient.clear()
      playSfx("success")
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `POST /auth/register` → `{ message }`.
 *
 * Variables: `{ username, password }`. Registration creates no session, does
 * not touch the query cache and does not navigate: the page shows the result
 * and sends the player to `/login?next=…&registered=1` (C16).
 *
 * Errors (403 name taken, network, 5xx) propagate unchanged.
 */
export function useRegister() {
  return useMutation<RegisterResponse, Error, RegisterRequest>({
    mutationFn: (account) => register(account),
    retry: 0,
    onSuccess: () => {
      playSfx("success")
    },
    onError: () => {
      playSfx("error")
    },
  })
}
