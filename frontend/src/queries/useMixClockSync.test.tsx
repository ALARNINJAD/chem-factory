import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix, MixerState } from "@/api/types"
import { resetClock } from "@/lib/clock"
import {
  makeActiveMix,
  makeLockedMixerState,
  makeMix,
  makeOwnedMixerState,
  makeUnnamedMix,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import { qk } from "./keys"
import {
  deriveMixPhase,
  mixBrewProgress,
  MIX_CLOCK_TICK_MS,
  useMixClockSync,
} from "./useMixClockSync"
import type { MixClockOptions } from "./useMixClockSync"

/** Fake system time at the factories' `date_time` (12:00:00Z). */
const T0 = Date.parse("2026-01-15T12:00:00.000Z")

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function deferred() {
  let resolve!: (value: StubReply) => void
  const promise = new Promise<StubReply>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

let http: InstalledFetchStub
let client: QueryClient

function wrapperFor(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  }
}

function seed(mixers: MixerState[], mixes: Mix[]): void {
  client.setQueryData(qk.mixers, { mixers })
  client.setQueryData(qk.mixes, { mixes })
}

/** Busy mixer 1 (mixer_id 11) + mix 501 that is still brewing. */
function busyFixture(readyAtMs: number, remainingSeconds: number) {
  const ready_at = iso(readyAtMs)
  const mixers: MixerState[] = [
    makeOwnedMixerState(1, {
      mixer_id: 11,
      active_mix: makeActiveMix({
        mix_id: 501,
        status: "mixing",
        ready_at,
        remaining_seconds: remainingSeconds,
      }),
    }),
    makeLockedMixerState(2),
  ]
  const mixes: Mix[] = [
    makeMix({
      id: 501,
      mixer_id: 11,
      ready_at,
      remaining_seconds: remainingSeconds,
      duration_seconds: 30,
    }),
  ]
  return { mixers, mixes }
}

function renderClock(options?: MixClockOptions) {
  return renderHook(() => useMixClockSync(options), {
    wrapper: wrapperFor(client),
  })
}

/** Advances fake timers and drains the fetch/mutation microtask + 0 ms chains. */
async function flush(advanceMs = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(advanceMs)
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 8; i++) await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    }
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  resetClock()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: 0, gcTime: Infinity },
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  http.restore()
  client.clear()
  resetClock()
})

describe("pure helpers", () => {
  it("derives mixing / finishing / ready for mixer and legacy sources", () => {
    const active = { status: "mixing" as const, ready_at: iso(T0 + 5000) }
    expect(
      deriveMixPhase({ activeMix: active, nowMs: T0, mix: null })
    ).toMatchObject({ phase: "mixing", remainingSeconds: 5 })
    expect(
      deriveMixPhase({ activeMix: active, nowMs: T0 + 5000, mix: null })
    ).toMatchObject({ phase: "finishing", remainingSeconds: 0 })
    expect(
      deriveMixPhase({
        activeMix: { ...active, status: "ready" },
        nowMs: T0,
        mix: null,
      }).phase
    ).toBe("ready")
    // Confirmed by a check (or a re-based ready-at in the future) → ready / mixing.
    expect(
      deriveMixPhase({
        activeMix: active,
        nowMs: T0 + 5000,
        mix: null,
        confirmed: true,
      }).phase
    ).toBe("ready")
    expect(
      deriveMixPhase({
        activeMix: active,
        nowMs: T0 + 5000,
        mix: null,
        rebasedReadyAtMs: T0 + 9000,
      })
    ).toMatchObject({ phase: "mixing", remainingSeconds: 4 })

    const legacy = {
      mixer_id: null,
      ready_at: iso(T0 + 3000),
      remaining_seconds: 3,
    }
    expect(deriveMixPhase({ mix: legacy, nowMs: T0 })).toMatchObject({
      phase: "mixing",
      remainingSeconds: 3,
    })
    expect(deriveMixPhase({ mix: legacy, nowMs: T0 + 3000 }).phase).toBe(
      "finishing"
    )
    // Server reports remaining_seconds 0 → ready; non-legacy rows without an
    // active mixer job are not tracked.
    expect(
      deriveMixPhase({
        mix: { ...legacy, remaining_seconds: 0 },
        nowMs: T0,
      }).phase
    ).toBe("ready")
    expect(
      deriveMixPhase({
        mix: { ...legacy, mixer_id: 11 },
        nowMs: T0,
      }).phase
    ).toBe("idle")
  })

  it("computes elapsed progress and clamps malformed input", () => {
    const readyAtMs = T0 + 30_000
    expect(mixBrewProgress({ duration_seconds: 30 }, readyAtMs, T0)).toBe(0)
    expect(
      mixBrewProgress({ duration_seconds: 30 }, readyAtMs, T0 + 10_000)
    ).toBeCloseTo(1 / 3)
    expect(
      mixBrewProgress({ duration_seconds: 30 }, readyAtMs, T0 + 30_000)
    ).toBe(1)
    expect(
      mixBrewProgress({ duration_seconds: 30 }, readyAtMs, T0 + 90_000)
    ).toBe(1)
    expect(mixBrewProgress(null, readyAtMs, T0)).toBe(0)
    expect(mixBrewProgress({ duration_seconds: 0 }, readyAtMs, T0)).toBe(0)
    expect(mixBrewProgress({ duration_seconds: 0 }, readyAtMs, readyAtMs)).toBe(
      1
    )
    expect(mixBrewProgress({ duration_seconds: 30 }, Number.NaN, T0)).toBe(1)
  })
})

describe("useMixClockSync", () => {
  it("counts down from ready_at every second and makes no request before the crossing", async () => {
    const fixture = busyFixture(T0 + 5000, 5)
    seed(fixture.mixers, fixture.mixes)
    const { result } = renderClock()

    expect(MIX_CLOCK_TICK_MS).toBe(1000)
    expect(result.current.now).toBe(T0)
    expect(result.current.statusFor(501)).toBe("mixing")
    expect(result.current.remainingSecondsFor(501)).toBe(5)
    expect(result.current.countdownFor(501)).toBe("00:05")
    expect(result.current.finishingIds).toEqual([])
    expect(result.current.mixFor(501)?.material_name).toBe("Sunlit Tonic")
    expect(result.current.statusFor(999)).toBe("idle")
    expect(result.current.remainingSecondsFor(999)).toBe(0)
    expect(result.current.countdownFor(999)).toBe("00:00")
    expect(vi.getTimerCount()).toBe(1)

    await flush(2000)
    expect(result.current.now).toBe(T0 + 2000)
    expect(result.current.remainingSecondsFor(501)).toBe(3)
    expect(result.current.countdownFor(501)).toBe("00:03")
    expect(vi.getTimerCount()).toBe(1)

    await flush(500)
    expect(result.current.remainingSecondsFor(501)).toBe(3)

    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
    expect(http.stub.calls()).toHaveLength(0)
  })

  it("checks once on crossing, exposes finishing/pending and becomes ready on server confirmation", async () => {
    const pending = deferred()
    http.stub.on("POST", "/mixer/check", () => pending.promise)
    const fixture = busyFixture(T0 + 3000, 3)
    seed(fixture.mixers, fixture.mixes)
    const { result } = renderClock()

    // Crossing: local clock reaches ready_at → finishing + one POST /mixer/check.
    await flush(3000)
    const calls = http.stub.calls("POST", "/mixer/check")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ id: 501 })
    expect(result.current.statusFor(501)).toBe("finishing")
    expect(result.current.finishingIds).toEqual([501])
    expect(result.current.checkPendingIds).toEqual([501])
    expect(result.current.checkFailedIds).toEqual([])
    expect(result.current.remainingSecondsFor(501)).toBe(0)

    // Further ticks while the check is in flight never resend it.
    await flush(2500)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(result.current.statusFor(501)).toBe("finishing")
    expect(result.current.checkPendingIds).toEqual([501])

    // Server confirms: remaining_seconds 0 → Ready (never shown without this).
    pending.resolve(
      reply.json(
        makeMix({
          id: 501,
          mixer_id: 11,
          remaining_seconds: 0,
          ready_at: iso(T0 + 3000),
        })
      )
    )
    await flush(0)
    expect(result.current.statusFor(501)).toBe("ready")
    expect(result.current.finishingIds).toEqual([])
    expect(result.current.checkPendingIds).toEqual([])
    expect(result.current.checkFailedIds).toEqual([])
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    // Nothing is brewing → the 1 s timer stops.
    expect(vi.getTimerCount()).toBe(0)

    await flush(5000)
    expect(result.current.statusFor(501)).toBe("ready")
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
  })

  it("re-bases ready_at when the check still reports time left and checks again at the next crossing", async () => {
    const stillBrewing = makeMix({
      id: 501,
      mixer_id: 11,
      remaining_seconds: 4,
      ready_at: iso(T0 + 6000),
    })
    const confirmed = makeMix({
      id: 501,
      mixer_id: 11,
      remaining_seconds: 0,
      ready_at: iso(T0 + 6000),
    })
    http.stub.on("POST", "/mixer/check", [
      reply.json(stillBrewing),
      reply.json(confirmed),
    ])
    const fixture = busyFixture(T0 + 2000, 2)
    seed(fixture.mixers, fixture.mixes)
    const { result } = renderClock()

    await flush(2000)
    // First check answered with 4 s left → re-based to T0 + 6000 and back to mixing.
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(result.current.statusFor(501)).toBe("mixing")
    expect(result.current.finishingIds).toEqual([])
    expect(result.current.checkPendingIds).toEqual([])
    expect(result.current.remainingSecondsFor(501)).toBe(4)
    expect(result.current.countdownFor(501)).toBe("00:04")
    // The cached mix row was re-based by useCheckMix as well.
    expect(
      client.getQueryData<{ mixes: Mix[] }>(qk.mixes)?.mixes[0].ready_at
    ).toBe(iso(T0 + 6000))

    await flush(3000) // T0 + 5000 → 1 s left, no new check yet
    expect(result.current.statusFor(501)).toBe("mixing")
    expect(result.current.remainingSecondsFor(501)).toBe(1)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)

    await flush(1000) // T0 + 6000 → second crossing
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(result.current.statusFor(501)).toBe("ready")
    expect(result.current.finishingIds).toEqual([])

    await flush(4000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(result.current.statusFor(501)).toBe("ready")
  })

  it("stays finishing after a failed check, never auto-retries and exposes retryCheck", async () => {
    const pending = deferred()
    http.stub.on("POST", "/mixer/check", [
      reply.networkError(),
      () => pending.promise,
    ])
    const fixture = busyFixture(T0 + 2000, 2)
    seed(fixture.mixers, fixture.mixes)
    const { result } = renderClock()

    await flush(2000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(result.current.statusFor(501)).toBe("finishing")
    expect(result.current.finishingIds).toEqual([501])
    expect(result.current.checkPendingIds).toEqual([])
    expect(result.current.checkFailedIds).toEqual([501])

    // No automatic retry loop while ticks keep coming.
    await flush(4000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(result.current.statusFor(501)).toBe("finishing")
    expect(result.current.checkFailedIds).toEqual([501])

    // Retry re-sends once and shows pending again.
    act(() => {
      result.current.retryCheck(501)
    })
    await flush(0)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(result.current.checkFailedIds).toEqual([])
    expect(result.current.checkPendingIds).toEqual([501])
    expect(result.current.statusFor(501)).toBe("finishing")

    pending.resolve(
      reply.json(
        makeMix({
          id: 501,
          mixer_id: 11,
          remaining_seconds: 0,
          ready_at: iso(T0 + 2000),
        })
      )
    )
    await flush(0)
    expect(result.current.statusFor(501)).toBe("ready")
    expect(result.current.checkFailedIds).toEqual([])
    expect(result.current.checkPendingIds).toEqual([])
  })

  it("clears its timer on unmount: no ticks and no checks after the crossing", async () => {
    const fixture = busyFixture(T0 + 2000, 2)
    seed(fixture.mixers, fixture.mixes)
    const { unmount } = renderClock()
    expect(vi.getTimerCount()).toBe(1)

    unmount()
    expect(vi.getTimerCount()).toBe(0)

    await flush(10_000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("tracks legacy mixes (mixer_id null) with their own timer and check", async () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval")
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval")
    http.stub.on(
      "POST",
      "/mixer/check",
      reply.json(
        makeMix({
          id: 801,
          mixer_id: null,
          remaining_seconds: 0,
          ready_at: iso(T0 + 4000),
        })
      )
    )
    const legacyBrewing = makeMix({
      id: 801,
      mixer_id: null,
      material_name: "Old Brew",
      remaining_seconds: 4,
      ready_at: iso(T0 + 4000),
      duration_seconds: 20,
    })
    const legacyReady = makeMix({
      id: 802,
      mixer_id: null,
      material_name: "Kept Tonic",
      material_id: 202,
      remaining_seconds: 0,
      ready_at: iso(T0 - 5000),
    })
    const legacyUnnamed = makeUnnamedMix({
      id: 804,
      mixer_id: null,
      remaining_seconds: 0,
      ready_at: iso(T0 - 5000),
    })
    // A non-legacy row without a matching active_mix is not tracked.
    const orphan = makeMix({
      id: 803,
      mixer_id: 11,
      remaining_seconds: 9,
      ready_at: iso(T0 + 9000),
    })
    seed(
      [
        makeOwnedMixerState(1, { mixer_id: 11, active_mix: null }),
        makeLockedMixerState(2),
      ],
      [legacyBrewing, legacyReady, legacyUnnamed, orphan]
    )
    const { result } = renderClock()

    expect(result.current.statusFor(801)).toBe("mixing")
    expect(result.current.remainingSecondsFor(801)).toBe(4)
    expect(result.current.countdownFor(801)).toBe("00:04")
    expect(result.current.statusFor(802)).toBe("ready")
    expect(result.current.remainingSecondsFor(802)).toBe(0)
    expect(result.current.statusFor(804)).toBe("ready")
    expect(result.current.statusFor(803)).toBe("idle")
    expect(result.current.finishingIds).toEqual([])
    expect(result.current.mixFor(802)?.material_name).toBe("Kept Tonic")
    expect(vi.getTimerCount()).toBe(1)
    expect(setIntervalSpy).toHaveBeenCalledTimes(1)
    expect(setIntervalSpy.mock.calls[0][1]).toBe(1000)
    expect(clearIntervalSpy).not.toHaveBeenCalled()

    await flush(2500)
    expect(result.current.statusFor(801)).toBe("mixing")
    expect(result.current.remainingSecondsFor(801)).toBe(2)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)

    // Crossing → one check for the legacy mix id → server confirms → ready.
    await flush(1500)
    const calls = http.stub.calls("POST", "/mixer/check")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ id: 801 })
    expect(result.current.statusFor(801)).toBe("ready")
    expect(result.current.statusFor(802)).toBe("ready")
    expect(result.current.finishingIds).toEqual([])
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1)
    expect(clearIntervalSpy.mock.calls[0][0]).toBe(
      setIntervalSpy.mock.results[0].value
    )

    await flush(3000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
  })

  it("reads cache writes after mount and tracks only the rows passed as overrides", async () => {
    const { result, rerender } = renderClock()
    expect(result.current.statusFor(501)).toBe("idle")
    expect(result.current.mixes).toEqual([])
    expect(vi.getTimerCount()).toBe(0)

    // Cache write after mount (e.g. startMix refetch) starts the timer.
    const fixture = busyFixture(T0 + 4000, 4)
    await act(async () => {
      seed(fixture.mixers, fixture.mixes)
    })
    expect(result.current.statusFor(501)).toBe("mixing")
    expect(result.current.remainingSecondsFor(501)).toBe(4)
    expect(result.current.mixes).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)

    // Overrides win over the cache without touching it (props-driven usage).
    const pending = deferred()
    http.stub.on("POST", "/mixer/check", () => pending.promise)
    const override = busyFixture(T0 + 1000, 1)
    rerender()
    const overridden = renderClock({
      mixers: override.mixers.slice(0, 1),
      mixes: override.mixes,
    })
    expect(overridden.result.current.statusFor(501)).toBe("mixing")
    await flush(1000)
    // Both instances saw the crossing; the mutation layer shares one request.
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(overridden.result.current.statusFor(501)).toBe("finishing")
    expect(overridden.result.current.checkPendingIds).toEqual([501])
    pending.resolve(
      reply.json(
        makeMix({
          id: 501,
          mixer_id: 11,
          remaining_seconds: 0,
          ready_at: iso(T0 + 1000),
        })
      )
    )
    await flush(0)
    expect(overridden.result.current.statusFor(501)).toBe("ready")
    expect(overridden.result.current.mixes).toEqual(override.mixes)
  })

  it("does not start a timer when there is nothing to brew", async () => {
    seed(
      [
        makeOwnedMixerState(1, { mixer_id: 11, active_mix: null }),
        makeLockedMixerState(2),
      ],
      [makeMix({ id: 601, mixer_id: null, remaining_seconds: 0 })]
    )
    const { result } = renderClock()
    expect(result.current.statusFor(601)).toBe("ready")
    expect(vi.getTimerCount()).toBe(0)
    await flush(5000)
    expect(http.stub.calls()).toHaveLength(0)
  })
})
