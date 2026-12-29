import { afterEach, describe, expect, it, vi } from "vitest"
import {
  makeActiveMix,
  makeMix,
  makeMixersResponse,
  makeMixesResponse,
  makeOwnedMixerState,
} from "@/test/factories"
import {
  MARKET_POLL_MS,
  MIXER_POLL_MS,
  ROBOT_POLL_MIN_MS,
  hasActiveMixing,
  hasActiveMixingInMixes,
  marketRefetchInterval,
  mixersRefetchInterval,
  mixesRefetchInterval,
  robotEventsPollMs,
  robotEventsRefetchInterval,
} from "./polling"

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("mixers / mixes polling (5 s only while a brew is mixing)", () => {
  it("does not poll when every owned mixer is idle and the rest are locked", () => {
    const data = makeMixersResponse()
    expect(hasActiveMixing(data)).toBe(false)
    expect(mixersRefetchInterval(data)).toBe(false)
  })

  it("polls every 5 s when any slot reports status 'mixing'", () => {
    const mixing = makeActiveMix({
      status: "mixing",
      remaining_seconds: 12,
    })
    const data = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1),
        makeOwnedMixerState(2),
        makeOwnedMixerState(3, { active_mix: mixing }),
        makeOwnedMixerState(4),
      ],
    })
    expect(hasActiveMixing(data)).toBe(true)
    expect(mixersRefetchInterval(data)).toBe(MIXER_POLL_MS)
    expect(MIXER_POLL_MS).toBe(5_000)
  })

  it("keeps polling while a mixer is locally 'finishing' (remaining_seconds 0, status mixing)", () => {
    const finishing = makeActiveMix({ status: "mixing", remaining_seconds: 0 })
    const data = makeMixersResponse({
      mixers: [makeOwnedMixerState(1, { active_mix: finishing })],
    })
    expect(hasActiveMixing(data)).toBe(true)
    expect(mixersRefetchInterval(data)).toBe(5_000)
  })

  it("stops polling once the server confirms 'ready'", () => {
    const ready = makeActiveMix({ status: "ready", remaining_seconds: 0 })
    const data = makeMixersResponse({
      mixers: [makeOwnedMixerState(1, { active_mix: ready })],
    })
    expect(hasActiveMixing(data)).toBe(false)
    expect(mixersRefetchInterval(data)).toBe(false)
  })

  it("treats missing mixers data as not mixing", () => {
    expect(hasActiveMixing(undefined)).toBe(false)
    expect(hasActiveMixing(null)).toBe(false)
    expect(hasActiveMixing({ mixers: [] })).toBe(false)
    expect(mixersRefetchInterval(undefined)).toBe(false)
  })

  it("polls mixes while any row still has remaining_seconds > 0", () => {
    const brewing = makeMix({ remaining_seconds: 7 })
    const data = makeMixesResponse({ mixes: [makeMix(), brewing] })
    expect(hasActiveMixingInMixes(data)).toBe(true)
    expect(mixesRefetchInterval(data)).toBe(MIXER_POLL_MS)
  })

  it("stops mixes polling when all rows are ready (remaining_seconds 0)", () => {
    const data = makeMixesResponse({
      mixes: [
        makeMix({ remaining_seconds: 0 }),
        makeMix({ remaining_seconds: 0 }),
      ],
    })
    expect(hasActiveMixingInMixes(data)).toBe(false)
    expect(mixesRefetchInterval(data)).toBe(false)
  })

  it("treats empty / missing mixes as not mixing", () => {
    expect(hasActiveMixingInMixes({ mixes: [] })).toBe(false)
    expect(hasActiveMixingInMixes(undefined)).toBe(false)
    expect(hasActiveMixingInMixes(null)).toBe(false)
    expect(mixesRefetchInterval({ mixes: [] })).toBe(false)
  })
})

describe("market polling (20 s only while a Market layer is open)", () => {
  it("returns 20 000 ms while active and false otherwise", () => {
    expect(marketRefetchInterval(true)).toBe(MARKET_POLL_MS)
    expect(MARKET_POLL_MS).toBe(20_000)
    expect(marketRefetchInterval(false)).toBe(false)
  })
})

describe("robot events polling (max(5 s, env.robotPollMs) while visible)", () => {
  it("defaults to 15 s from the env helper while visible", () => {
    vi.stubEnv("VITE_ROBOT_POLL_MS", "")
    expect(robotEventsRefetchInterval(true)).toBe(15_000)
    expect(robotEventsPollMs()).toBe(15_000)
  })

  it("returns false when not visible, regardless of env", () => {
    vi.stubEnv("VITE_ROBOT_POLL_MS", "15000")
    expect(robotEventsRefetchInterval(false)).toBe(false)
    expect(robotEventsRefetchInterval(false, 30_000)).toBe(false)
  })

  it("floors short env values at 5 s and honours longer ones", () => {
    vi.stubEnv("VITE_ROBOT_POLL_MS", "1000")
    expect(robotEventsRefetchInterval(true)).toBe(ROBOT_POLL_MIN_MS)
    expect(robotEventsRefetchInterval(true)).toBe(5_000)
    vi.stubEnv("VITE_ROBOT_POLL_MS", "30000")
    expect(robotEventsRefetchInterval(true)).toBe(30_000)
    expect(robotEventsPollMs(12_345)).toBe(12_345)
  })

  it("falls back to the 5 s floor for non-finite input", () => {
    expect(robotEventsPollMs(Number.NaN)).toBe(5_000)
    expect(robotEventsPollMs(Number.POSITIVE_INFINITY)).toBe(5_000)
    expect(robotEventsPollMs(-1)).toBe(5_000)
  })
})
