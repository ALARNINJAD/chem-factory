import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/api/errors"
import type { LoginResponse, RegisterResponse } from "@/api/types"
import {
  SESSION_STORAGE_KEY,
  onUnauthorized,
  useAuthStore,
} from "@/stores/auth.store"
import {
  makeLoginRequest,
  makeLoginResponse,
  makeProfile,
  makeRegisterRequest,
  makeRegisterResponse,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { qk } from "../keys"
import { useLogin, useRegister } from "./session"

let http: InstalledFetchStub
const unsubscribers: Array<() => void> = []

beforeEach(() => {
  http = installFetchStub()
  useAuthStore.getState().logout()
})

afterEach(() => {
  http.restore()
  useAuthStore.getState().logout()
  while (unsubscribers.length > 0) unsubscribers.pop()?.()
})

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** JWT-shaped token with a decodable `{username, user_id, exp}` payload. */
function sessionToken(username: string, expSeconds: number): string {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64Url(
    JSON.stringify({ username, user_id: 7, exp: expSeconds })
  )
  return `${header}.${payload}.c2lnbmF0dXJl`
}

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: 0 }, mutations: { retry: 0 } },
  })
}

/** Lets queued microtasks and the mutation notifier's 0 ms flush run inside `act`. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

describe("useLogin", () => {
  it("stores the session and clears the whole query cache on success", async () => {
    const expSeconds = Math.floor(Date.now() / 1000) + 3600
    const token = sessionToken("Wren", expSeconds)
    const response = makeLoginResponse({ token, user_id: 7 })
    http.stub.on("POST", "/auth/login", reply.json(response))
    const client = makeClient()
    client.setQueryData(qk.profile, makeProfile())
    const clearSpy = vi.spyOn(client, "clear")
    const { result } = renderHook(() => useLogin(), {
      wrapper: wrapperFor(client),
    })

    let data: LoginResponse | undefined
    await act(async () => {
      data = await result.current.mutateAsync(
        makeLoginRequest({ username: "Wren", password: "cozy-secret-123" })
      )
    })

    await settle()
    expect(data).toEqual(response)
    expect(result.current.isSuccess).toBe(true)
    const [request] = http.stub.calls("POST", "/auth/login")
    expect(request.json).toEqual({
      username: "Wren",
      password: "cozy-secret-123",
    })
    expect(request.headers.authorization).toBeUndefined()

    const session = useAuthStore.getState()
    expect(session.token).toBe(token)
    expect(session.userId).toBe(7)
    expect(session.username).toBe("Wren")
    expect(session.expMs).toBe(expSeconds * 1000)
    expect(session.expired).toBe(false)
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toContain(token)

    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
    expect(client.getQueryData(qk.profile)).toBeUndefined()
  })

  it("propagates a 401 without touching session, cache or the expiry redirect", async () => {
    http.stub.on(
      "POST",
      "/auth/login",
      reply.error(401, "invalid credentials", "wrong username or password")
    )
    const client = makeClient()
    const profile = makeProfile()
    client.setQueryData(qk.profile, profile)
    const clearSpy = vi.spyOn(client, "clear")
    const unauthorized = vi.fn()
    unsubscribers.push(onUnauthorized(unauthorized))
    const { result } = renderHook(() => useLogin(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync(makeLoginRequest())
      ).rejects.toBeInstanceOf(ApiError)
    })

    await settle()
    expect(result.current.isError).toBe(true)
    expect(result.current.error).toMatchObject({
      status: 401,
      code: "invalid credentials",
    })
    expect(unauthorized).not.toHaveBeenCalled()
    expect(useAuthStore.getState().token).toBeNull()
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull()
    expect(clearSpy).not.toHaveBeenCalled()
    expect(client.getQueryData(qk.profile)).toBe(profile)
  })
})

describe("useRegister", () => {
  it("posts the account and returns the message without a session or cache change", async () => {
    const response = makeRegisterResponse()
    http.stub.on(
      "POST",
      "/auth/register",
      reply.json(response, { status: 201 })
    )
    const client = makeClient()
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const clearSpy = vi.spyOn(client, "clear")
    const { result } = renderHook(() => useRegister(), {
      wrapper: wrapperFor(client),
    })

    let data: RegisterResponse | undefined
    await act(async () => {
      data = await result.current.mutateAsync(makeRegisterRequest())
    })

    expect(data).toEqual(response)
    const [request] = http.stub.calls("POST", "/auth/register")
    expect(request.json).toEqual({
      username: "new_alchemist",
      password: "cozy-secret-123",
    })
    expect(request.headers.authorization).toBeUndefined()
    expect(useAuthStore.getState().token).toBeNull()
    expect(invalidateSpy).not.toHaveBeenCalled()
    expect(clearSpy).not.toHaveBeenCalled()
  })

  it("propagates a 403 name-taken error and leaves the visitor signed out", async () => {
    http.stub.on(
      "POST",
      "/auth/register",
      reply.error(403, "username already taken", "That name is taken.")
    )
    const client = makeClient()
    const { result } = renderHook(() => useRegister(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync(makeRegisterRequest())
      ).rejects.toMatchObject({ status: 403, code: "username already taken" })
    })

    await settle()
    expect(result.current.isError).toBe(true)
    expect(useAuthStore.getState().token).toBeNull()
  })
})
