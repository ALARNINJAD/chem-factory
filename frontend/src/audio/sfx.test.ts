import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetGameStore, useGameStore } from "@/stores/game.store"
import { FakeAudioContext } from "./fakeAudioContext"
import {
  AMBIENCE_GAIN,
  MASTER_GAIN,
  SFX_META,
  SFX_NAMES,
  __resetSfxForTests,
  ensureAudioUnlocked,
  isAmbienceRunning,
  isSfxName,
  playSfx,
  startAmbience,
  stopAmbience,
  type SfxName,
} from "./sfx"

function installFakeContext(): void {
  FakeAudioContext.reset()
  vi.stubGlobal("AudioContext", FakeAudioContext)
}

beforeEach(() => {
  FakeAudioContext.reset()
  __resetSfxForTests()
  resetGameStore()
})

afterEach(() => {
  __resetSfxForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  FakeAudioContext.reset()
  resetGameStore()
})

describe("SFX metadata", () => {
  it("lists 23 unique names with balanced, short metadata", () => {
    expect(SFX_NAMES).toHaveLength(23)
    expect(new Set(SFX_NAMES).size).toBe(SFX_NAMES.length)
    for (const name of SFX_NAMES) {
      const meta = SFX_META[name]
      expect(meta.duration).toBeGreaterThanOrEqual(0.05)
      expect(meta.duration).toBeLessThanOrEqual(1.2)
      expect(meta.volume).toBeGreaterThan(0)
      expect(meta.volume).toBeLessThanOrEqual(1)
      expect(meta.throttleMs).toBeGreaterThanOrEqual(25)
      expect(isSfxName(name)).toBe(true)
    }
    expect(isSfxName("nope")).toBe(false)
    expect(isSfxName(null)).toBe(false)
    expect(MASTER_GAIN).toBeGreaterThanOrEqual(0.22)
    expect(MASTER_GAIN).toBeLessThanOrEqual(0.3)
    expect(AMBIENCE_GAIN).toBeGreaterThanOrEqual(0.05)
    expect(AMBIENCE_GAIN).toBeLessThanOrEqual(0.08)
  })
})

describe("playSfx with a fake AudioContext", () => {
  it("binds to window.AudioContext and creates the context lazily on unlock", () => {
    installFakeContext()
    expect(FakeAudioContext.instances).toHaveLength(0)
    ensureAudioUnlocked()
    expect(FakeAudioContext.instances).toHaveLength(1)
    expect(window.AudioContext).toBe(FakeAudioContext)
  })

  it("every SfxName plays without throwing and starts at least one source", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest

    for (const name of SFX_NAMES) {
      const sourcesBefore = ctx.startedSources.length
      const oscillatorsBefore = ctx.oscillators.length
      const buffersBefore = ctx.bufferSources.length

      expect(() => playSfx(name), name).not.toThrow()

      expect(ctx.startedSources.length, name).toBeGreaterThan(sourcesBefore)
      const newOsc = ctx.oscillators.slice(oscillatorsBefore)
      const newBuf = ctx.bufferSources.slice(buffersBefore)
      for (const source of [...newOsc, ...newBuf]) {
        expect(source.startTimes, name).toHaveLength(1)
        expect(source.stopTimes, name).toHaveLength(1)
        // Every source is scheduled to stop shortly after it starts.
        const length = source.stopTimes[0] - source.startTimes[0]
        expect(length, name).toBeGreaterThan(0.02)
        expect(length, name).toBeLessThanOrEqual(1.5)
      }
      for (const osc of newOsc) {
        for (const event of osc.frequency.events) {
          expect(Number.isFinite(event.value), name).toBe(true)
          expect(event.value, name).toBeGreaterThanOrEqual(20)
          expect(event.value, name).toBeLessThanOrEqual(6500)
        }
      }
    }
  })

  it("keeps every gain stage, envelope peak and master trim balanced", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest

    for (const name of SFX_NAMES) {
      const gainsBefore = ctx.gains.length
      playSfx(name)
      const newGains = ctx.gains.slice(gainsBefore)
      for (const gain of newGains) {
        for (const event of gain.gain.events) {
          expect(Number.isFinite(event.value), name).toBe(true)
          expect(event.value, name).toBeGreaterThan(0)
          expect(event.value, name).toBeLessThanOrEqual(1)
        }
      }
      // First node of the first playback is the master gain (0.26).
      if (name === SFX_NAMES[0]) {
        expect(ctx.gains[0].gain.value).toBe(MASTER_GAIN)
      }
    }
    // No source is left running forever and noise buffers are deterministic.
    const buffers = ctx.bufferSources.map((source) => source.buffer)
    expect(buffers.every((buffer) => buffer !== null)).toBe(true)
    expect(
      ctx.bufferSources.every((source) => source.loop === true)
    ).toBe(true)
    const firstBuffer = ctx.bufferSources[0]?.buffer
    if (firstBuffer) {
      const data = firstBuffer.getChannelData(0)
      expect(data.length).toBe(88200)
      expect(Math.max(...data.slice(0, 50))).toBeLessThanOrEqual(1)
      expect(Math.min(...data.slice(0, 50))).toBeGreaterThanOrEqual(-1)
    }
  })

  it("uses a deterministic noise buffer (same bytes on a second context)", () => {
    installFakeContext()
    ensureAudioUnlocked()
    playSfx("camera-whoosh")
    const first = Array.from(
      FakeAudioContext.latest.bufferSources[0].buffer?.getChannelData(0).slice(
        0,
        64
      ) ?? []
    )
    __resetSfxForTests()
    FakeAudioContext.reset()
    vi.stubGlobal("AudioContext", FakeAudioContext)
    ensureAudioUnlocked()
    playSfx("camera-whoosh")
    const second = Array.from(
      FakeAudioContext.latest.bufferSources[0].buffer?.getChannelData(0).slice(
        0,
        64
      ) ?? []
    )
    expect(first).toHaveLength(64)
    expect(second).toEqual(first)
  })

  it("creates nothing when soundOn is false", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest
    useGameStore.setState({ soundOn: false })

    for (const name of SFX_NAMES) playSfx(name)

    expect(ctx.oscillators).toHaveLength(0)
    expect(ctx.bufferSources).toHaveLength(0)
    expect(ctx.gains).toHaveLength(0)
    expect(ctx.filters).toHaveLength(0)
    expect(ctx.delays).toHaveLength(0)
    expect(ctx.resumeCalls).toBe(0)
  })

  it("throttles rapid repeats of the same sound (ui-click 25 ms)", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest
    let now = 5_000_000
    vi.spyOn(Date, "now").mockImplementation(() => now)

    playSfx("ui-click")
    const afterFirst = ctx.startedSources.length
    expect(afterFirst).toBeGreaterThan(0)

    now += 10
    playSfx("ui-click")
    expect(ctx.startedSources.length).toBe(afterFirst)

    // A different sound is throttled independently.
    playSfx("ui-hover")
    const afterOther = ctx.startedSources.length
    expect(afterOther).toBeGreaterThan(afterFirst)

    now += 20 // 30 ms after the first click → past the 25 ms window
    playSfx("ui-click")
    expect(ctx.startedSources.length).toBeGreaterThan(afterOther)

    now += 20 // 20 ms after the previous click → throttled again
    const afterThird = ctx.startedSources.length
    playSfx("ui-click")
    expect(ctx.startedSources.length).toBe(afterThird)
  })

  it("never throws and stays silent when AudioContext is unavailable", () => {
    vi.stubGlobal("AudioContext", undefined)
    vi.stubGlobal("webkitAudioContext", undefined)

    expect(() => {
      ensureAudioUnlocked()
      for (const name of SFX_NAMES) playSfx(name)
      startAmbience()
      stopAmbience()
      stopAmbience()
    }).not.toThrow()
    expect(isAmbienceRunning()).toBe(false)
  })

  it("ignores unknown names", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest
    expect(() => playSfx("not-a-sound" as SfxName)).not.toThrow()
    expect(ctx.startedSources).toHaveLength(0)
  })

  it("before a gesture on a suspended context: tries resume() and skips playback", () => {
    FakeAudioContext.reset()
    FakeAudioContext.defaultState = "suspended"
    vi.stubGlobal("AudioContext", FakeAudioContext)

    expect(() => playSfx("success")).not.toThrow()
    const ctx = FakeAudioContext.latest
    expect(ctx.resumeCalls).toBe(1)
    expect(ctx.startedSources).toHaveLength(0)

    // The gesture unlocks: resume() again and playback proceeds even while the
    // browser is still transitioning the context to "running".
    ensureAudioUnlocked()
    expect(ctx.resumeCalls).toBe(2)
    playSfx("success")
    expect(ctx.startedSources.length).toBeGreaterThan(0)
  })

  it("swallows a rejected resume() (autoplay policy) without throwing", async () => {
    FakeAudioContext.reset()
    FakeAudioContext.defaultState = "suspended"
    vi.stubGlobal("AudioContext", FakeAudioContext)

    expect(() => ensureAudioUnlocked()).not.toThrow()
    const ctx = FakeAudioContext.latest
    ctx.resumeBehavior = "reject"
    expect(() => ensureAudioUnlocked()).not.toThrow()
    expect(() => playSfx("ui-click")).not.toThrow()
    await Promise.resolve()
    expect(ctx.resumeCalls).toBeGreaterThanOrEqual(2)
  })

  it("a suspended context that resume() flips to running plays normally", async () => {
    FakeAudioContext.reset()
    FakeAudioContext.defaultState = "suspended"
    vi.stubGlobal("AudioContext", FakeAudioContext)

    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest
    ctx.resumeMakesRunning = true
    ctx.state = "suspended"
    playSfx("ui-hover")
    await Promise.resolve()
    expect(ctx.state).toBe("running")
    expect(ctx.startedSources.length).toBeGreaterThan(0)
  })

  it("__resetSfxForTests closes the context, clears throttle + caches", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const first = FakeAudioContext.latest
    playSfx("ui-click")
    const createdBefore = FakeAudioContext.instances.length

    __resetSfxForTests()
    expect(first.closeCalls).toBe(1)
    expect(isAmbienceRunning()).toBe(false)

    // Same millisecond: throttle table was cleared, so a new context plays.
    vi.spyOn(Date, "now").mockReturnValue(9_000_000)
    playSfx("ui-click")
    expect(FakeAudioContext.instances.length).toBe(createdBefore + 1)
    expect(FakeAudioContext.latest.startedSources.length).toBeGreaterThan(0)
  })
})

describe("ambience", () => {
  it("never starts before a user gesture, when sound is off, or when hidden", () => {
    installFakeContext()
    startAmbience()
    expect(isAmbienceRunning()).toBe(false)
    expect(FakeAudioContext.instances).toHaveLength(0)

    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest
    useGameStore.setState({ soundOn: false })
    startAmbience()
    expect(isAmbienceRunning()).toBe(false)
    expect(ctx.oscillators).toHaveLength(0)

    useGameStore.setState({ soundOn: true })
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    })
    try {
      startAmbience()
      expect(isAmbienceRunning()).toBe(false)
      expect(ctx.oscillators).toHaveLength(0)
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden
    }

    startAmbience()
    expect(isAmbienceRunning()).toBe(true)
  })

  it("is idempotent; stopAmbience stops and disconnects every node", () => {
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest

    startAmbience()
    expect(isAmbienceRunning()).toBe(true)
    const firstGraph = {
      oscillators: ctx.oscillators.length,
      buffers: ctx.bufferSources.length,
      gains: ctx.gains.length,
      filters: ctx.filters.length,
    }
    // Drone stack + swell LFO + wind LFO, one looped wind noise source.
    expect(firstGraph.oscillators).toBe(6)
    expect(firstGraph.buffers).toBe(1)

    startAmbience()
    expect(isAmbienceRunning()).toBe(true)
    expect(ctx.oscillators).toHaveLength(firstGraph.oscillators)
    expect(ctx.bufferSources).toHaveLength(firstGraph.buffers)
    expect(ctx.gains).toHaveLength(firstGraph.gains)
    expect(ctx.filters).toHaveLength(firstGraph.filters)

    stopAmbience()
    expect(isAmbienceRunning()).toBe(false)
    for (const source of ctx.sources) {
      expect(source.stopTimes.length).toBeGreaterThanOrEqual(1)
      expect(source.disconnectCount).toBeGreaterThanOrEqual(1)
    }
    for (const node of ctx.allNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1)
    }

    // Second stop is a harmless no-op.
    const disconnects = ctx.allNodes.map((node) => node.disconnectCount)
    expect(() => stopAmbience()).not.toThrow()
    expect(ctx.allNodes.map((node) => node.disconnectCount)).toEqual(
      disconnects
    )

    // Restartable after a clean stop.
    startAmbience()
    expect(isAmbienceRunning()).toBe(true)
    expect(ctx.oscillators.length).toBeGreaterThan(firstGraph.oscillators)
    stopAmbience()
    expect(isAmbienceRunning()).toBe(false)
  })

  it("schedules sparse torch crackles and clears its timer on stop", () => {
    vi.useFakeTimers()
    installFakeContext()
    ensureAudioUnlocked()
    const ctx = FakeAudioContext.latest

    startAmbience()
    const windBuffers = ctx.bufferSources.length
    vi.advanceTimersByTime(650 * 12)
    expect(ctx.bufferSources.length).toBeGreaterThan(windBuffers)

    // A crackle cleans up its own nodes when it ends.
    const crackle = ctx.bufferSources[windBuffers]
    expect(crackle.onended).toBeTypeOf("function")
    crackle.onended?.()
    expect(crackle.disconnectCount).toBeGreaterThanOrEqual(1)

    stopAmbience()
    const countsAfterStop = {
      buffers: ctx.bufferSources.length,
      gains: ctx.gains.length,
      filters: ctx.filters.length,
    }
    vi.advanceTimersByTime(650 * 20)
    expect(ctx.bufferSources.length).toBe(countsAfterStop.buffers)
    expect(ctx.gains.length).toBe(countsAfterStop.gains)
    expect(ctx.filters.length).toBe(countsAfterStop.filters)
  })
})
