import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getInventory,
  getMarket,
  getMixes,
  getMixers,
  getProfile,
  getRobotEvents,
} from "@/api/endpoints"
import { ApiError, NetworkError } from "@/api/errors"
import { observeMixerClocks, resetClock, serverOffsetMs } from "@/lib/clock"
import { useAuthStore } from "@/stores/auth.store"
import {
  makeActiveMix,
  makeInventoryExport,
  makeInventoryList,
  makeMarketExport,
  makeMarketList,
  makeMix,
  makeMixList,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeRobotEventList,
  makeSlots,
} from "@/test/factories"
import { qk } from "./keys"
import {
  STALE_TIME,
  inventoryQueryOptions,
  marketQueryOptions,
  mixersQueryOptions,
  mixesQueryOptions,
  profileQueryOptions,
  robotEventsQueryOptions,
  shouldRetryQuery,
  useInventory,
  useMarket,
  useMixers,
  useMixes,
  useProfile,
  useRobotEvents,
} from "./queries"

vi.mock("@/api/endpoints", () => ({
  getProfile: vi.fn(),
  getInventory: vi.fn(),
  getMarket: vi.fn(),
  getMixers: vi.fn(),
  getMixes: vi.fn(),
  getRobotEvents: vi.fn(),
}))

// Spy on the real sampler so tests observe both the call and the offset change.
vi.mock("@/lib/clock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clock")>()
  return { ...actual, observeMixerClocks: vi.fn(actual.observeMixerClocks) }
})

const endpointMocks = [
  getProfile,
  getInventory,
  getMarket,
  getMixers,
  getMixes,
  getRobotEvents,
]

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
  })
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

function signIn(): void {
  useAuthStore.setState({ token: "test-token", userId: 7 })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** Lets pending microtasks and the query notifier's 0 ms timer run (real timers). */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function fixtures() {
  return {
    profile: makeProfile(),
    inventory: {
      ...makeInventoryExport(),
      inventory_list: makeInventoryList(makeSlots()),
    },
    market: { ...makeMarketExport(), market_list: makeMarketList(2) },
    mixers: makeMixersResponse(),
    mixes: { mixes: makeMixList(1) },
    robotEvents: { events: makeRobotEventList(2) },
  }
}

function mockAll(f: ReturnType<typeof fixtures>): void {
  vi.mocked(getProfile).mockResolvedValue(f.profile)
  vi.mocked(getInventory).mockResolvedValue(f.inventory)
  vi.mocked(getMarket).mockResolvedValue(f.market)
  vi.mocked(getMixers).mockResolvedValue(f.mixers)
  vi.mocked(getMixes).mockResolvedValue(f.mixes)
  vi.mocked(getRobotEvents).mockResolvedValue(f.robotEvents)
}

function useAllQueries() {
  return {
    profile: useProfile(),
    inventory: useInventory(),
    market: useMarket(),
    mixers: useMixers(),
    mixes: useMixes(),
    robotEvents: useRobotEvents(),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const mock of endpointMocks) vi.mocked(mock).mockReset()
  useAuthStore.getState().logout()
  resetClock()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe("query hooks — fetching, keys, auth gating", () => {
  it("loads every resource into its qk cache entry with §5.5 options", async () => {
    signIn()
    const f = fixtures()
    mockAll(f)
    const client = makeClient()
    const { result } = renderHook(() => useAllQueries(), {
      wrapper: wrapperFor(client),
    })

    await waitFor(() => expect(result.current.robotEvents.isSuccess).toBe(true))
    for (const hook of Object.values(result.current)) {
      expect(hook.isSuccess).toBe(true)
    }

    expect(client.getQueryData(qk.profile)).toEqual(f.profile)
    expect(client.getQueryData(qk.inventory)).toEqual(f.inventory)
    expect(client.getQueryData(qk.market)).toEqual(f.market)
    expect(client.getQueryData(qk.mixers)).toEqual(f.mixers)
    expect(client.getQueryData(qk.mixes)).toEqual(f.mixes)
    expect(client.getQueryData(qk.robotEvents)).toEqual(f.robotEvents)
    for (const mock of endpointMocks) {
      expect(mock).toHaveBeenCalledTimes(1)
    }
    expect(getRobotEvents).toHaveBeenCalledWith()

    // Option builders mirror the §5.5 table exactly.
    const opts = [
      profileQueryOptions(true),
      inventoryQueryOptions(true),
      marketQueryOptions(true, true),
      mixersQueryOptions(true),
      mixesQueryOptions(true),
      robotEventsQueryOptions(true, true),
    ]
    expect(opts.map((o) => o.queryKey)).toEqual(Object.values(qk))
    expect(opts.map((o) => o.staleTime)).toEqual([
      30_000, 15_000, 10_000, 3_000, 3_000, 0,
    ])
    expect(STALE_TIME).toEqual({
      profile: 30_000,
      inventory: 15_000,
      market: 10_000,
      mixers: 3_000,
      mixes: 3_000,
      robotEvents: 0,
    })
    for (const o of opts) {
      expect(o.enabled).toBe(true)
      expect(o.refetchOnWindowFocus).toBe(true)
      expect(o.refetchIntervalInBackground).toBe(false)
      expect(o.retry).toBe(shouldRetryQuery)
    }
    expect(profileQueryOptions(true).refetchInterval).toBe(false)
    expect(inventoryQueryOptions(true).refetchInterval).toBe(false)
    expect(marketQueryOptions(true, false).refetchInterval()).toBe(false)
    expect(marketQueryOptions(true, true).refetchInterval()).toBe(20_000)
    expect(robotEventsQueryOptions(true, false).refetchInterval()).toBe(false)
    expect(mixersQueryOptions(true).refetchInterval({ state: {} })).toBe(false)
    expect(mixesQueryOptions(true).refetchInterval({ state: {} })).toBe(false)
  })

  it("stays disabled without a session and starts on sign-in", async () => {
    const f = fixtures()
    mockAll(f)
    const client = makeClient()
    const { result } = renderHook(() => useAllQueries(), {
      wrapper: wrapperFor(client),
    })

    await settle()
    for (const mock of endpointMocks) expect(mock).not.toHaveBeenCalled()
    expect(result.current.profile.fetchStatus).toBe("idle")
    expect(result.current.mixes.isPending).toBe(true)

    act(() => signIn())
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true))
    for (const mock of endpointMocks) {
      expect(mock).toHaveBeenCalledTimes(1)
    }
  })

  it("honours enabled: false while signed in and fetches once re-enabled", async () => {
    signIn()
    vi.mocked(getProfile).mockResolvedValue(makeProfile())
    const client = makeClient()
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useProfile({ enabled }),
      { initialProps: { enabled: false }, wrapper: wrapperFor(client) }
    )

    await settle()
    expect(getProfile).not.toHaveBeenCalled()

    rerender({ enabled: true })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(getProfile).toHaveBeenCalledTimes(1)
  })
})

describe("query hooks — polling", () => {
  it("polls mixers every 5 s while mixing, then stops once ready", async () => {
    vi.useFakeTimers()
    signIn()
    const mixing = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({
            status: "mixing",
            remaining_seconds: 10,
          }),
        }),
      ],
    })
    const ready = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({ status: "ready", remaining_seconds: 0 }),
        }),
      ],
    })
    vi.mocked(getMixers).mockResolvedValueOnce(mixing).mockResolvedValue(ready)
    const client = makeClient()
    const { result } = renderHook(() => useMixers(), {
      wrapper: wrapperFor(client),
    })

    await advance(0)
    expect(result.current.data).toEqual(mixing)
    expect(getMixers).toHaveBeenCalledTimes(1)

    await advance(4_999)
    expect(getMixers).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(getMixers).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(result.current.data).toEqual(ready)

    await advance(20_000)
    expect(getMixers).toHaveBeenCalledTimes(2)
  })

  it("does not poll mixers when every mixer is idle or ready", async () => {
    vi.useFakeTimers()
    signIn()
    const ready = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({ status: "ready", remaining_seconds: 0 }),
        }),
      ],
    })
    vi.mocked(getMixers).mockResolvedValue(ready)
    const { result } = renderHook(() => useMixers(), {
      wrapper: wrapperFor(makeClient()),
    })

    await advance(0)
    expect(result.current.isSuccess).toBe(true)
    await advance(20_000)
    expect(getMixers).toHaveBeenCalledTimes(1)
  })

  it("polls mixes every 5 s while a brew is in progress, then stops", async () => {
    vi.useFakeTimers()
    signIn()
    const brewing = { mixes: [makeMix({ remaining_seconds: 8 })] }
    const ready = { mixes: [makeMix({ remaining_seconds: 0 })] }
    vi.mocked(getMixes).mockResolvedValueOnce(brewing).mockResolvedValue(ready)
    const { result } = renderHook(() => useMixes(), {
      wrapper: wrapperFor(makeClient()),
    })

    await advance(0)
    expect(result.current.data).toEqual(brewing)
    expect(getMixes).toHaveBeenCalledTimes(1)

    await advance(5_000)
    expect(getMixes).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(result.current.data).toEqual(ready)

    await advance(20_000)
    expect(getMixes).toHaveBeenCalledTimes(2)
  })

  it("polls the market every 20 s only while a Market layer is open", async () => {
    vi.useFakeTimers()
    signIn()
    const market = { ...makeMarketExport(), market_list: makeMarketList(1) }
    vi.mocked(getMarket).mockResolvedValue(market)
    const { rerender } = renderHook(
      ({ active }: { active: boolean }) => useMarket({ active }),
      { initialProps: { active: true }, wrapper: wrapperFor(makeClient()) }
    )

    await advance(0)
    expect(getMarket).toHaveBeenCalledTimes(1)
    await advance(19_999)
    expect(getMarket).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(getMarket).toHaveBeenCalledTimes(2)

    rerender({ active: false })
    await advance(60_000)
    expect(getMarket).toHaveBeenCalledTimes(2)

    rerender({ active: true })
    await advance(20_000)
    expect(getMarket).toHaveBeenCalledTimes(3)
  })

  it("polls robot events at env.robotPollMs while visible, then stops", async () => {
    vi.useFakeTimers()
    vi.stubEnv("VITE_ROBOT_POLL_MS", "15000")
    signIn()
    vi.mocked(getRobotEvents).mockResolvedValue({
      events: makeRobotEventList(1),
    })
    const { rerender } = renderHook(
      ({ visible }: { visible: boolean }) => useRobotEvents({ visible }),
      { initialProps: { visible: true }, wrapper: wrapperFor(makeClient()) }
    )

    await advance(0)
    expect(getRobotEvents).toHaveBeenCalledTimes(1)
    await advance(14_999)
    expect(getRobotEvents).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(getRobotEvents).toHaveBeenCalledTimes(2)

    rerender({ visible: false })
    await advance(60_000)
    expect(getRobotEvents).toHaveBeenCalledTimes(2)
  })

  it("floors a short VITE_ROBOT_POLL_MS at 5 s", async () => {
    vi.useFakeTimers()
    vi.stubEnv("VITE_ROBOT_POLL_MS", "1000")
    signIn()
    vi.mocked(getRobotEvents).mockResolvedValue({ events: [] })
    renderHook(() => useRobotEvents(), {
      wrapper: wrapperFor(makeClient()),
    })

    await advance(0)
    expect(getRobotEvents).toHaveBeenCalledTimes(1)
    await advance(4_999)
    expect(getRobotEvents).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(getRobotEvents).toHaveBeenCalledTimes(2)
  })
})

describe("query hooks — clock sync and errors", () => {
  it("samples the server clock on mixers success before data commits", async () => {
    signIn()
    const base = Date.now()
    const active = makeActiveMix({
      status: "mixing",
      ready_at: new Date(base + 30_000).toISOString(),
      remaining_seconds: 10,
    })
    const mixers = makeMixersResponse({
      mixers: [makeOwnedMixerState(1, { active_mix: active })],
    })
    vi.mocked(getMixers).mockResolvedValue(mixers)
    const client = makeClient()
    const { result } = renderHook(() => useMixers(), {
      wrapper: wrapperFor(client),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(observeMixerClocks).toHaveBeenCalledTimes(1)
    expect(observeMixerClocks).toHaveBeenCalledWith(mixers.mixers)
    // estimate ≈ base + 30 000 − 10 000 + 500 → offset ≈ +20 500 ms
    expect(serverOffsetMs()).toBeGreaterThan(15_000)
    expect(serverOffsetMs()).toBeLessThan(25_000)
    expect(client.getQueryData(qk.mixers)).toEqual(mixers)
  })

  it("samples only in-progress mix rows on mixes success", async () => {
    signIn()
    const base = Date.now()
    const brewing = makeMix({
      ready_at: new Date(base + 30_000).toISOString(),
      remaining_seconds: 10,
    })
    const done = makeMix({ remaining_seconds: 0 })
    vi.mocked(getMixes).mockResolvedValue({ mixes: [brewing, done] })
    const { result } = renderHook(() => useMixes(), {
      wrapper: wrapperFor(makeClient()),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(observeMixerClocks).toHaveBeenCalledTimes(1)
    expect(vi.mocked(observeMixerClocks).mock.calls[0][0]).toEqual([
      { active_mix: brewing },
    ])
    expect(serverOffsetMs()).toBeGreaterThan(15_000)
  })

  it("does not sample the clock when the fetch fails", async () => {
    signIn()
    vi.mocked(getMixers).mockRejectedValue(new ApiError(404, "not found"))
    const { result } = renderHook(() => useMixers(), {
      wrapper: wrapperFor(makeClient()),
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(observeMixerClocks).not.toHaveBeenCalled()
  })

  it("propagates a 4xx error without retrying", async () => {
    signIn()
    const notFound = new ApiError(404, "user not found", "no such user")
    vi.mocked(getProfile).mockRejectedValue(notFound)
    const { result } = renderHook(() => useProfile(), {
      wrapper: wrapperFor(makeClient()),
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe(notFound)
    expect(result.current.data).toBeUndefined()
    expect(getProfile).toHaveBeenCalledTimes(1)
  })

  it("retries a network failure once, then surfaces the error", async () => {
    vi.useFakeTimers()
    signIn()
    const offline = new NetworkError("network")
    vi.mocked(getInventory).mockRejectedValue(offline)
    const { result } = renderHook(() => useInventory(), {
      wrapper: wrapperFor(makeClient()),
    })

    await advance(0)
    expect(getInventory).toHaveBeenCalledTimes(1)
    await advance(2_000)
    expect(getInventory).toHaveBeenCalledTimes(2)
    await advance(10_000)
    expect(getInventory).toHaveBeenCalledTimes(2)
    expect(result.current.isError).toBe(true)
    expect(result.current.error).toBe(offline)
  })

  it("shouldRetryQuery retries once for 5xx/network and never for 4xx", () => {
    expect(shouldRetryQuery(0, new ApiError(500, "boom"))).toBe(true)
    expect(shouldRetryQuery(1, new ApiError(500, "boom"))).toBe(false)
    expect(shouldRetryQuery(0, new Error("unknown"))).toBe(true)
    expect(shouldRetryQuery(0, new NetworkError("network"))).toBe(true)
    expect(shouldRetryQuery(1, new NetworkError("timeout"))).toBe(false)
    expect(shouldRetryQuery(0, new ApiError(400, "bad request"))).toBe(false)
    expect(shouldRetryQuery(0, new ApiError(401, "unauthorized"))).toBe(false)
    expect(shouldRetryQuery(0, new ApiError(404, "not found"))).toBe(false)
    expect(shouldRetryQuery(0, new ApiError(409, "conflict"))).toBe(false)
  })
})
