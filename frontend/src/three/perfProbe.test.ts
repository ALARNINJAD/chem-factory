import { describe, expect, it, vi } from "vitest"

import {
  EMPTY_FRAME_STATS,
  PERF_DEFAULT_LOG_INTERVAL_MS,
  PERF_DEFAULT_MAX_FRAME_MS,
  PERF_DEFAULT_WINDOW,
  createPerfProbe,
  formatPerfSample,
  readRenderStats,
  summarizeFrames,
  type PerfSample,
  type RenderInfoLike,
} from "./perfProbe"

function fakeClock(start = 0) {
  let now = start
  return {
    now: () => now,
    advance(ms: number) {
      now += ms
    },
  }
}

describe("summarizeFrames", () => {
  it("averages frame durations and derives fps from the mean", () => {
    const stats = summarizeFrames([16, 16, 16, 16])
    expect(stats.count).toBe(4)
    expect(stats.avgMs).toBe(16)
    expect(stats.minMs).toBe(16)
    expect(stats.maxMs).toBe(16)
    expect(stats.fps).toBe(62.5)
  })

  it("computes min / max / avg over uneven frames", () => {
    const stats = summarizeFrames([10, 20, 30, 60])
    expect(stats.count).toBe(4)
    expect(stats.avgMs).toBe(30)
    expect(stats.minMs).toBe(10)
    expect(stats.maxMs).toBe(60)
    expect(stats.fps).toBeCloseTo(1000 / 30, 10)
  })

  it("ignores non-finite and negative samples", () => {
    const stats = summarizeFrames([10, Number.NaN, 20, -5, Infinity, 15])
    expect(stats.count).toBe(3)
    expect(stats.avgMs).toBe(15)
    expect(stats.minMs).toBe(10)
    expect(stats.maxMs).toBe(20)
    expect(stats.fps).toBeCloseTo(1000 / 15, 10)
  })

  it("treats zero-duration frames as valid but cannot divide by zero", () => {
    const stats = summarizeFrames([0, 0])
    expect(stats.count).toBe(2)
    expect(stats.avgMs).toBe(0)
    expect(stats.fps).toBe(0)
  })

  it("returns the empty summary for empty or all-invalid input", () => {
    expect(summarizeFrames([])).toEqual(EMPTY_FRAME_STATS)
    expect(summarizeFrames([Number.NaN, -1, Infinity])).toEqual(
      EMPTY_FRAME_STATS
    )
    expect(summarizeFrames(null as unknown as readonly number[])).toEqual(
      EMPTY_FRAME_STATS
    )
  })
})

describe("readRenderStats", () => {
  it("reads gl.info-shaped counters and rounds them", () => {
    const info: RenderInfoLike = {
      render: { calls: 42.4, triangles: 18300 },
      memory: { geometries: 12, textures: 9 },
      programs: [{}, {}, {}],
    }
    expect(readRenderStats(info)).toEqual({
      drawCalls: 42,
      triangles: 18300,
      geometries: 12,
      textures: 9,
      programs: 3,
    })
  })

  it("returns null for missing info and zeroes malformed fields", () => {
    expect(readRenderStats(null)).toBeNull()
    expect(readRenderStats(undefined)).toBeNull()
    expect(readRenderStats({})).toEqual({
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      programs: 0,
    })
    expect(
      readRenderStats({
        render: { calls: Number.NaN, triangles: -4 },
        memory: null,
        programs: null,
      })
    ).toEqual({
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      programs: 0,
    })
  })
})

describe("formatPerfSample", () => {
  it("formats fps, average, worst frame and optional renderer counters", () => {
    const withRender: PerfSample = {
      ...summarizeFrames([16, 16, 16, 16]),
      render: {
        drawCalls: 58,
        triangles: 18300,
        geometries: 12,
        textures: 9,
        programs: 4,
      },
    }
    expect(formatPerfSample(withRender)).toBe(
      "[perf] 62.5 fps · avg 16.0 ms · worst 16.0 ms · 58 draws · 18.3k tris"
    )
    const withoutRender: PerfSample = {
      ...summarizeFrames([25]),
      render: null,
    }
    expect(formatPerfSample(withoutRender)).toBe(
      "[perf] 40.0 fps · avg 25.0 ms · worst 25.0 ms"
    )
  })

  it("keeps small triangle counts as integers", () => {
    const sample: PerfSample = {
      ...summarizeFrames([10]),
      render: {
        drawCalls: 3,
        triangles: 950,
        geometries: 1,
        textures: 0,
        programs: 1,
      },
    }
    expect(formatPerfSample(sample)).toContain("950 tris")
  })
})

describe("createPerfProbe", () => {
  it("starts stopped, samples only while running and resets on start", () => {
    const clock = fakeClock(1000)
    const samples: PerfSample[] = []
    const probe = createPerfProbe({
      windowSize: 3,
      logIntervalMs: 100,
      now: clock.now,
      onSample: (sample) => samples.push(sample),
    })

    expect(probe.running).toBe(false)
    probe.record(16)
    expect(probe.stats().count).toBe(0)

    probe.start()
    expect(probe.running).toBe(true)
    probe.record(10)
    probe.record(20)
    expect(probe.stats().count).toBe(2)
    expect(probe.stats().avgMs).toBe(15)

    probe.stop()
    expect(probe.running).toBe(false)
    probe.record(30)
    expect(probe.stats().count).toBe(2)

    probe.start()
    expect(probe.stats().count).toBe(0)
    expect(probe.stats().render).toBeNull()
  })

  it("keeps a rolling window of the most recent frames", () => {
    const probe = createPerfProbe({
      windowSize: 3,
      enabled: true,
      onSample: () => {},
    })
    probe.start()
    probe.record(10)
    probe.record(10)
    probe.record(10)
    probe.record(40)
    const stats = probe.stats()
    expect(stats.count).toBe(3)
    expect(stats.avgMs).toBe(20)
    expect(stats.minMs).toBe(10)
    expect(stats.maxMs).toBe(40)
    expect(stats.fps).toBe(50)
  })

  it("ignores invalid frame durations", () => {
    const probe = createPerfProbe({ onSample: () => {} })
    probe.start()
    probe.record(Number.NaN)
    probe.record(-1)
    probe.record(Infinity)
    expect(probe.stats().count).toBe(0)
    expect(probe.stats().avgMs).toBe(0)
  })

  it("emits samples at most once per log interval with the latest render stats", () => {
    const clock = fakeClock(0)
    const samples: PerfSample[] = []
    const probe = createPerfProbe({
      windowSize: 4,
      logIntervalMs: 100,
      now: clock.now,
      onSample: (sample) => samples.push(sample),
    })
    probe.start()
    probe.record(10, { render: { calls: 20, triangles: 500 } })
    clock.advance(40)
    probe.record(10) // 40 ms after baseline → no sample yet
    expect(samples).toHaveLength(0)

    clock.advance(60) // 100 ms after baseline → sample
    probe.record(10, { render: { calls: 25, triangles: 700 } })
    expect(samples).toHaveLength(1)
    expect(samples[0].count).toBe(3)
    expect(samples[0].render).toEqual({
      drawCalls: 25,
      triangles: 700,
      geometries: 0,
      textures: 0,
      programs: 0,
    })

    clock.advance(50)
    probe.record(10) // only 50 ms since the last sample
    expect(samples).toHaveLength(1)

    clock.advance(50)
    probe.record(10)
    expect(samples).toHaveLength(2)
    expect(samples[1].render?.drawCalls).toBe(25) // keeps the latest info
  })

  it("ticks from the probe clock: first call is a baseline, stalls are skipped", () => {
    const clock = fakeClock(500)
    const samples: PerfSample[] = []
    const probe = createPerfProbe({
      logIntervalMs: 1000,
      maxFrameMs: 500,
      now: clock.now,
      onSample: (sample) => samples.push(sample),
    })
    probe.start()
    expect(probe.tick()).toBe(0) // baseline

    clock.advance(16)
    expect(probe.tick()).toBe(16)
    clock.advance(17)
    expect(probe.tick()).toBe(17)
    expect(probe.stats().count).toBe(2)
    expect(probe.stats().avgMs).toBe(16.5)

    // Gap above maxFrameMs (hidden tab / pause): not recorded, re-baselines.
    clock.advance(5000)
    expect(probe.tick()).toBe(0)
    expect(probe.stats().count).toBe(2)

    clock.advance(20)
    expect(probe.tick()).toBe(20)
    expect(probe.stats().count).toBe(3)
  })

  it("tick returns 0 without recording when stopped or given a non-positive delta", () => {
    const clock = fakeClock(100)
    const probe = createPerfProbe({ now: clock.now, onSample: () => {} })
    expect(probe.tick()).toBe(0)
    probe.start()
    probe.tick()
    clock.advance(16)
    expect(probe.tick()).toBe(16)
    clock.advance(0)
    expect(probe.tick()).toBe(0)
    probe.stop()
    clock.advance(16)
    expect(probe.tick()).toBe(0)
    expect(probe.stats().count).toBe(1)
  })

  it("stays silent when disabled", () => {
    const onSample = vi.fn()
    const clock = fakeClock(0)
    const probe = createPerfProbe({
      enabled: false,
      logIntervalMs: 10,
      now: clock.now,
      onSample,
    })
    probe.start()
    probe.record(16)
    probe.tick()
    clock.advance(50)
    probe.tick()
    expect(probe.stats().count).toBe(0)
    expect(onSample).not.toHaveBeenCalled()
  })

  it("does not call the sink before the first log interval elapses", () => {
    const clock = fakeClock(0)
    const onSample = vi.fn()
    const probe = createPerfProbe({
      now: clock.now,
      onSample,
    })
    probe.start()
    for (let i = 0; i < 120; i += 1) {
      clock.advance(16)
      probe.record(16)
    }
    // 120 frames × 16 ms = 1920 ms < 3000 ms default interval.
    expect(onSample).not.toHaveBeenCalled()
    for (let i = 0; i < 80; i += 1) {
      clock.advance(16)
      probe.record(16)
    }
    expect(onSample).toHaveBeenCalledTimes(1)
    expect(onSample.mock.calls[0][0].avgMs).toBe(16)
  })

  it("defaults its window and thresholds safely for bad option values", () => {
    expect(PERF_DEFAULT_WINDOW).toBe(180)
    expect(PERF_DEFAULT_LOG_INTERVAL_MS).toBe(3000)
    expect(PERF_DEFAULT_MAX_FRAME_MS).toBe(1000)

    const probe = createPerfProbe({
      windowSize: Number.NaN,
      logIntervalMs: -10,
      maxFrameMs: 0,
      onSample: () => {},
    })
    probe.start()
    for (let i = 0; i < PERF_DEFAULT_WINDOW + 20; i += 1) probe.record(16)
    expect(probe.stats().count).toBe(PERF_DEFAULT_WINDOW)
    expect(probe.stats().avgMs).toBe(16)
  })

  it("uses the default dev-only console sink when no onSample is given", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {})
    const clock = fakeClock(0)
    const probe = createPerfProbe({ logIntervalMs: 50, now: clock.now })
    probe.start()
    probe.record(20, { render: { calls: 12, triangles: 1000 } })
    clock.advance(60)
    probe.record(20)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0][0]).toContain("[perf]")
    expect(info.mock.calls[0][0]).toContain("12 draws")
    expect(info.mock.calls[0][0]).toContain("1.0k tris")
    info.mockRestore()
  })
})
