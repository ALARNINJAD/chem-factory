import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MixerState } from "@/api/types"
import {
  MIXER_OFFSET_THRESHOLD_MS,
  MIXER_SAMPLE_BIAS_MS,
  formatCountdown,
  observeHttpDate,
  observeMixerClocks,
  observeReadyAt,
  readyAt,
  remainingMs,
  remainingSecondsFromReadyAt,
  resetClock,
  serverNow,
  serverOffsetMs,
  setServerDateHeader,
  type MixerClockSource,
} from "./clock"

/** 2026-12-25T10:00:00.000Z — a Friday, so RFC 7231 Date headers below are valid. */
const T0 = Date.parse("2026-12-25T10:00:00.000Z")

const iso = (ms: number) => new Date(ms).toISOString()

/**
 * Builds a mixer whose payload sample estimates the server clock at
 * `T0 + estimateOffsetMs` (when read at client time T0). The sample formula is
 * `ready_at - remaining*1000 + 500`, so ready_at is shifted back by the 500 ms
 * bias; `.500` second timestamps are valid RFC 3339.
 */
function mixerSample(estimateOffsetMs: number, remainingSeconds = 60): MixerClockSource {
  const readyMs = T0 + estimateOffsetMs + remainingSeconds * 1000 - MIXER_SAMPLE_BIAS_MS
  return { active_mix: { ready_at: iso(readyMs), remaining_seconds: remainingSeconds } }
}

const idleMixer: MixerClockSource = { active_mix: null }

beforeEach(() => {
  resetClock()
  vi.useFakeTimers()
  vi.setSystemTime(T0)
})

afterEach(() => {
  resetClock()
  vi.useRealTimers()
})

describe("clock constants", () => {
  it("pins the sample bias at 500 ms and the apply threshold at 1500 ms", () => {
    expect(MIXER_SAMPLE_BIAS_MS).toBe(500)
    expect(MIXER_OFFSET_THRESHOLD_MS).toBe(1500)
  })
})

describe("serverNow / serverOffsetMs / resetClock", () => {
  it("falls back to offset 0 before any observation", () => {
    expect(serverOffsetMs()).toBe(0)
    expect(serverNow()).toBe(T0)
  })

  it("advances 1:1 with the client clock between syncs", () => {
    vi.advanceTimersByTime(4321)
    expect(serverNow()).toBe(T0 + 4321)
    vi.advanceTimersByTime(1000)
    expect(serverNow()).toBe(T0 + 5321)
  })

  it("accepts an injected client clock", () => {
    expect(serverNow(1234)).toBe(1234)
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT", T0)
    expect(serverNow(1234)).toBe(1234 + 5000)
  })

  it("is monotonic across consecutive ticks with a fixed offset", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    const readings = [serverNow()]
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(997)
      readings.push(serverNow())
    }
    for (let i = 1; i < readings.length; i++) {
      expect(readings[i]).toBeGreaterThan(readings[i - 1])
    }
  })

  it("resetClock restores the fallback offset 0", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:10:00 GMT")
    expect(serverOffsetMs()).toBe(600_000)
    resetClock()
    expect(serverOffsetMs()).toBe(0)
    expect(serverNow()).toBe(T0)
  })
})

describe("observeHttpDate", () => {
  it("is exported under its descriptive alias setServerDateHeader", () => {
    expect(setServerDateHeader).toBe(observeHttpDate)
  })

  it("learns a positive offset from the Date header", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    expect(serverOffsetMs()).toBe(5000)
    expect(serverNow()).toBe(T0 + 5000)
    // The offset stays fixed while the client clock advances.
    vi.advanceTimersByTime(2500)
    expect(serverNow()).toBe(T0 + 7500)
  })

  it("learns a negative offset when the client clock is ahead", () => {
    observeHttpDate("Fri, 25 Dec 2026 09:59:55 GMT")
    expect(serverOffsetMs()).toBe(-5000)
    expect(serverNow()).toBe(T0 - 5000)
  })

  it("replaces a previous offset on every valid header", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    observeHttpDate("Fri, 25 Dec 2026 10:00:02 GMT")
    expect(serverOffsetMs()).toBe(2000)
  })

  it("trims surrounding whitespace", () => {
    observeHttpDate("  Fri, 25 Dec 2026 10:00:05 GMT  ")
    expect(serverOffsetMs()).toBe(5000)
  })

  it("accepts an ISO-8601 timestamp as well as IMF-fixdate", () => {
    observeHttpDate("2026-12-25T10:00:05.000Z")
    expect(serverOffsetMs()).toBe(5000)
  })

  it("accepts a readable second argument as the client clock", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT", T0 + 2000)
    expect(serverOffsetMs()).toBe(3000)
  })

  it("treats the Unix epoch header as a valid date, not as missing", () => {
    observeHttpDate("Thu, 01 Jan 1970 00:00:00 GMT")
    expect(serverOffsetMs()).toBe(-T0)
    expect(serverNow()).toBe(0)
  })

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty", ""],
    ["whitespace only", "   "],
    ["garbage", "not-a-date"],
    ["impossible day", "Fri, 32 Dec 2026 10:00:05 GMT"],
  ])("ignores an invalid header (%s) and keeps the current offset", (_label, header) => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    observeHttpDate(header)
    expect(serverOffsetMs()).toBe(5000)
  })

  it("leaves the fallback offset at 0 when the first header is invalid", () => {
    observeHttpDate("garbage")
    expect(serverOffsetMs()).toBe(0)
  })

  it("ignores a non-finite client clock", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    observeHttpDate("Fri, 25 Dec 2026 10:10:00 GMT", Number.NaN)
    expect(serverOffsetMs()).toBe(5000)
  })

  it("handles extreme but valid headers without overflow", () => {
    observeHttpDate("+275760-09-13T00:00:00.000Z")
    expect(serverOffsetMs()).toBe(8_640_000_000_000_000 - T0)
    expect(Number.isFinite(serverNow())).toBe(true)
    expect(serverNow()).toBe(8_640_000_000_000_000)
  })
})

describe("observeMixerClocks", () => {
  it("derives the offset from one mixer when no Date header is readable (cross-origin)", () => {
    // Server is truly 8 s ahead: ready_at is 48 s after T0, 40 s remaining.
    const mixer: MixerClockSource = {
      active_mix: { ready_at: iso(T0 + 48_000), remaining_seconds: 40 },
    }
    observeMixerClocks([mixer])
    // Estimate = ready_at - 40*1000 + 500 = T0 + 8500 (true skew + 500 ms bias).
    expect(serverOffsetMs()).toBe(8500)
    expect(serverNow()).toBe(T0 + 8500)
    expect(remainingMs(mixer.active_mix!.ready_at)).toBe(39_500)
    expect(remainingSecondsFromReadyAt(mixer.active_mix!.ready_at)).toBe(40)
  })

  it("handles the server clock being behind the client clock (negative offset)", () => {
    // Server is truly 8 s behind: ready_at is 32 s after T0, 40 s remaining.
    const mixer: MixerClockSource = {
      active_mix: { ready_at: iso(T0 + 32_000), remaining_seconds: 40 },
    }
    observeMixerClocks([mixer])
    expect(serverOffsetMs()).toBe(-7500)
    expect(serverNow()).toBe(T0 - 7500)
    expect(remainingMs(mixer.active_mix!.ready_at)).toBe(39_500)
  })

  it("overrides an offset learned from a Date header when samples disagree strongly", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:01 GMT") // +1000 (bogus / stale)
    observeMixerClocks([mixerSample(12_000)])
    expect(serverOffsetMs()).toBe(12_000)
  })

  it("uses the sample of the only mixer (1 sample)", () => {
    observeMixerClocks([mixerSample(6000)])
    expect(serverOffsetMs()).toBe(6000)
  })

  it("uses the mean of the two middle samples for 2 mixers", () => {
    observeMixerClocks([mixerSample(12_000), mixerSample(10_000)])
    expect(serverOffsetMs()).toBe(11_000)
  })

  it("keeps the fractional part of an even-count median", () => {
    observeMixerClocks([mixerSample(10_000), mixerSample(12_001)])
    expect(serverOffsetMs()).toBe(11_000.5)
  })

  it("uses the middle sample for 3 mixers regardless of input order", () => {
    observeMixerClocks([mixerSample(20_000), mixerSample(5000), mixerSample(6900)])
    expect(serverOffsetMs()).toBe(6900)
  })

  it("uses the mean of the two middle samples for 4 mixers (negative skew)", () => {
    observeMixerClocks([
      mixerSample(-4000),
      mixerSample(-9000),
      mixerSample(-2000),
      mixerSample(-6000),
    ])
    expect(serverOffsetMs()).toBe(-5000)
  })

  it("ignores idle mixers and mixers that are already ready or malformed", () => {
    const mixers: MixerClockSource[] = [
      idleMixer,
      { active_mix: { ready_at: iso(T0 - 5000), remaining_seconds: 0 } },
      { active_mix: { ready_at: iso(T0 + 60_000), remaining_seconds: -3 } },
      { active_mix: { ready_at: iso(T0 + 60_000), remaining_seconds: Number.NaN } },
      { active_mix: { ready_at: iso(T0 + 60_000), remaining_seconds: Number.POSITIVE_INFINITY } },
      { active_mix: { ready_at: "not-a-date", remaining_seconds: 30 } },
      { active_mix: { ready_at: "" as string, remaining_seconds: 30 } },
      { active_mix: { ready_at: 12_345 as unknown as string, remaining_seconds: 30 } },
      { active_mix: undefined as unknown as MixerClockSource["active_mix"] },
      mixerSample(9000, 42),
    ]
    observeMixerClocks(mixers)
    expect(serverOffsetMs()).toBe(9000)
  })

  it("leaves the offset untouched when no mixer yields a usable sample", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:03 GMT")
    observeMixerClocks([idleMixer, { active_mix: { ready_at: iso(T0), remaining_seconds: 0 } }])
    expect(serverOffsetMs()).toBe(3000)
  })

  it("leaves the offset untouched for an empty, null or undefined list", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:03 GMT")
    observeMixerClocks([])
    observeMixerClocks(null)
    observeMixerClocks(undefined)
    expect(serverOffsetMs()).toBe(3000)
  })

  it("leaves the offset untouched when the client clock argument is not finite", () => {
    observeMixerClocks([mixerSample(9000)], Number.NaN)
    expect(serverOffsetMs()).toBe(0)
  })

  it("uses one shared client-clock reading for every sample in a response", () => {
    // With an explicit client now of T0 + 5000, an estimate of T0 + 10_500 is a +5500 offset.
    observeMixerClocks([mixerSample(10_500), mixerSample(10_500)], T0 + 5000)
    expect(serverOffsetMs()).toBe(5500)
  })

  describe("apply threshold (strictly more than 1500 ms)", () => {
    it("ignores a candidate offset of exactly +1500 ms from 0", () => {
      observeMixerClocks([mixerSample(1500)])
      expect(serverOffsetMs()).toBe(0)
    })

    it("ignores a candidate offset of exactly -1500 ms from 0", () => {
      observeMixerClocks([mixerSample(-1500)])
      expect(serverOffsetMs()).toBe(0)
    })

    it("applies a candidate offset of +1501 ms", () => {
      observeMixerClocks([mixerSample(1501)])
      expect(serverOffsetMs()).toBe(1501)
    })

    it("applies a candidate offset of -1501 ms", () => {
      observeMixerClocks([mixerSample(-1501)])
      expect(serverOffsetMs()).toBe(-1501)
    })

    it("compares against the current learned offset, not against zero", () => {
      observeMixerClocks([mixerSample(-8000)])
      expect(serverOffsetMs()).toBe(-8000)
      // +1500 away → kept
      observeMixerClocks([mixerSample(-6500)])
      expect(serverOffsetMs()).toBe(-8000)
      // -1500 away → kept
      observeMixerClocks([mixerSample(-9500)])
      expect(serverOffsetMs()).toBe(-8000)
      // +1501 away → applied
      observeMixerClocks([mixerSample(-6499)])
      expect(serverOffsetMs()).toBe(-6499)
      // -1501 away → applied
      observeMixerClocks([mixerSample(-8000)])
      expect(serverOffsetMs()).toBe(-8000)
    })

    it("keeps the old offset when a later poll lands within the threshold", () => {
      observeMixerClocks([mixerSample(10_000)])
      vi.advanceTimersByTime(5000)
      // New response read at T0 + 5000 with estimate T0 + 15_000 → candidate 10_000 (unchanged).
      observeMixerClocks([mixerSample(15_000)], T0 + 5000)
      expect(serverOffsetMs()).toBe(10_000)
      // Small drift of 400 ms (candidate 10_400) stays ignored.
      observeMixerClocks([mixerSample(20_400)], T0 + 10_000)
      expect(serverOffsetMs()).toBe(10_000)
      // A large correction (candidate 14_000 at T0 + 15_000) is applied.
      observeMixerClocks([mixerSample(29_000)], T0 + 15_000)
      expect(serverOffsetMs()).toBe(14_000)
    })
  })

  it("ignores samples whose estimate overflows to a non-finite value", () => {
    observeMixerClocks([
      {
        active_mix: {
          ready_at: "9999-12-31T23:59:59.000Z",
          remaining_seconds: Number.MAX_VALUE,
        },
      },
    ])
    expect(serverOffsetMs()).toBe(0)
  })

  it("ignores a candidate offset that overflows to infinity", () => {
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    // estimate ≈ -1e308 (finite), client now +9e307 (finite) → candidate = -Infinity.
    observeMixerClocks(
      [
        {
          active_mix: {
            ready_at: "9999-12-31T23:59:59.000Z",
            remaining_seconds: 1e305,
          },
        },
      ],
      9e307
    )
    expect(serverOffsetMs()).toBe(5000)
  })

  it("handles very large but finite offsets without losing precision on countdowns", () => {
    // ready_at in year 9999 with an enormous remaining_seconds → estimate far in the past.
    const ready = "9999-12-31T23:59:59.000Z"
    const readyMs = Date.parse(ready)
    observeMixerClocks([
      { active_mix: { ready_at: ready, remaining_seconds: 1_000_000_000_000 } },
    ])
    expect(Number.isFinite(serverOffsetMs())).toBe(true)
    expect(serverOffsetMs()).toBe(readyMs - 1_000_000_000_000_000 + 500 - T0)
    expect(remainingMs(ready)).toBe(1_000_000_000_000_000 - 500)
  })

  it("accepts fractional remaining_seconds samples", () => {
    const readyMs = T0 + 9000 + 12_500 - 500
    observeMixerClocks([
      { active_mix: { ready_at: iso(readyMs), remaining_seconds: 12.5 } },
    ])
    expect(serverOffsetMs()).toBe(9000)
  })
})

describe("API type compatibility (§5.4 signature)", () => {
  it("accepts MixerState[] from api/types.ts", () => {
    const activeMixer = {
      slot: 2,
      owned: true,
      mixer_id: 4,
      tier: 1,
      tier_key: "rocky",
      tier_name: "Rocky",
      speed_factor: 1.25,
      next_tier: { key: "iron", name: "Iron" },
      upgrade_cost: 400,
      purchase_cost: null,
      active_mix: {
        mix_id: 12,
        status: "mixing",
        ready_at: iso(T0 + 48_000),
        remaining_seconds: 40,
      },
    } satisfies MixerState
    const lockedMixer = {
      slot: 3,
      owned: false,
      mixer_id: null,
      tier: null,
      tier_key: null,
      tier_name: null,
      speed_factor: null,
      next_tier: null,
      upgrade_cost: null,
      purchase_cost: 1600,
      active_mix: null,
    } satisfies MixerState
    const mixers: MixerState[] = [activeMixer, lockedMixer]

    observeMixerClocks(mixers)
    expect(serverOffsetMs()).toBe(8500)
    expect(remainingMs(activeMixer.active_mix.ready_at)).toBe(39_500)
  })
})

describe("observeReadyAt (single-sample variant)", () => {
  it("behaves exactly like observeMixerClocks with one mixer", () => {
    const ready = iso(T0 + 48_000)
    observeReadyAt(ready, 40)
    const viaSingle = serverOffsetMs()
    resetClock()
    observeMixerClocks([{ active_mix: { ready_at: ready, remaining_seconds: 40 } }])
    expect(viaSingle).toBe(8500)
    expect(serverOffsetMs()).toBe(viaSingle)
  })

  it("applies only when the offset moves by more than 1500 ms", () => {
    // ready_at = T0 + 89_500 → estimate = T0 + 89_500 - 60_000 + 500 = T0 + 30_000
    observeReadyAt("2026-12-25T10:01:29.500Z", 60)
    expect(serverOffsetMs()).toBe(30_000)
    // ready_at = T0 + 88_000 → estimate T0 + 28_500 → exactly -1500 away → ignored
    observeReadyAt("2026-12-25T10:01:28.000Z", 60)
    expect(serverOffsetMs()).toBe(30_000)
    // ready_at = T0 + 87_999 → estimate T0 + 28_499 → -1501 away → applied
    observeReadyAt("2026-12-25T10:01:27.999Z", 60)
    expect(serverOffsetMs()).toBe(28_499)
  })

  it("accepts an explicit client clock and handles negative skew", () => {
    // estimate = (T0 + 32_000) - 40_000 + 500 = T0 - 7500
    const ready = iso(T0 - 7500 + 40_000 - 500)
    observeReadyAt(ready, 40, T0)
    expect(serverOffsetMs()).toBe(-7500)
  })

  it("ignores remaining_seconds <= 0, invalid dates and non-finite clocks", () => {
    observeReadyAt(iso(T0 + 60_000), 0)
    observeReadyAt(iso(T0 + 60_000), -10)
    observeReadyAt("not-a-date", 30)
    observeReadyAt(iso(T0 + 60_000), 30, Number.NaN)
    expect(serverOffsetMs()).toBe(0)
  })
})

describe("readyAt", () => {
  it("parses ready_at from a mix or an active_mix", () => {
    const active = { ready_at: "2026-12-25T10:00:24Z", remaining_seconds: 18, mix_id: 12, status: "mixing" }
    expect(readyAt(active)).toBe(T0 + 24_000)
    expect(readyAt({ ready_at: "2026-12-25T12:00:00+02:00" })).toBe(T0)
    expect(readyAt({ ready_at: iso(T0 + 1234) })).toBe(T0 + 1234)
  })

  it("returns NaN for unparseable or missing timestamps", () => {
    expect(readyAt({ ready_at: "not-a-date" })).toBeNaN()
    expect(readyAt({ ready_at: "" })).toBeNaN()
    expect(readyAt(null)).toBeNaN()
    expect(readyAt(undefined)).toBeNaN()
    expect(readyAt({ ready_at: 42 as unknown as string })).toBeNaN()
  })
})

describe("remainingMs", () => {
  it("returns the milliseconds left against serverNow()", () => {
    expect(remainingMs(iso(T0 + 24_000))).toBe(24_000)
    vi.advanceTimersByTime(10_000)
    expect(remainingMs(iso(T0 + 24_000))).toBe(14_000)
  })

  it("accounts for the learned offset in both directions", () => {
    // Server 5 s ahead of the client: a ready_at 30 s after T0 is only 25 s away.
    observeHttpDate("Fri, 25 Dec 2026 10:00:05 GMT")
    expect(remainingMs(iso(T0 + 30_000))).toBe(25_000)
    // Server 5 s behind the client: 35 s away.
    observeHttpDate("Fri, 25 Dec 2026 09:59:55 GMT")
    expect(remainingMs(iso(T0 + 30_000))).toBe(35_000)
  })

  it("accepts an epoch-ms ready_at and an explicit now", () => {
    expect(remainingMs(T0 + 5000, T0 + 2000)).toBe(3000)
    expect(remainingMs(iso(T0 + 5000), T0 + 9000)).toBe(0)
  })

  it("clamps at 0 for ready, past, negative or non-finite inputs", () => {
    expect(remainingMs(iso(T0))).toBe(0)
    expect(remainingMs(iso(T0 - 1))).toBe(0)
    expect(remainingMs(iso(T0 - 86_400_000))).toBe(0)
    expect(remainingMs("not-a-date")).toBe(0)
    expect(remainingMs("")).toBe(0)
    expect(remainingMs(Number.NaN)).toBe(0)
    expect(remainingMs(iso(T0 + 5000), Number.NaN)).toBe(0)
  })

  it("handles very large and very small remaining windows", () => {
    expect(remainingMs(T0 + 1_000_000_000_000)).toBe(1_000_000_000_000)
    expect(remainingMs(T0 - 1_000_000_000_000)).toBe(0)
    expect(remainingMs(T0 + 1)).toBe(1)
    expect(remainingMs(Number.MAX_VALUE, T0)).toBe(Number.MAX_VALUE)
  })
})

describe("remainingSecondsFromReadyAt", () => {
  it("rounds up like the MIXING mm:ss plate", () => {
    expect(remainingSecondsFromReadyAt(iso(T0 + 24_000))).toBe(24)
    expect(remainingSecondsFromReadyAt(iso(T0 + 23_001))).toBe(24)
    expect(remainingSecondsFromReadyAt(iso(T0 + 23_000))).toBe(23)
    expect(remainingSecondsFromReadyAt(iso(T0 + 1))).toBe(1)
    expect(remainingSecondsFromReadyAt(iso(T0 + 500))).toBe(1)
  })

  it("returns 0 at or past ready_at and for invalid input", () => {
    expect(remainingSecondsFromReadyAt(iso(T0))).toBe(0)
    expect(remainingSecondsFromReadyAt(iso(T0 - 5000))).toBe(0)
    expect(remainingSecondsFromReadyAt("not-a-date")).toBe(0)
  })

  it("uses the server offset and explicit now", () => {
    observeMixerClocks([mixerSample(8500)])
    expect(remainingSecondsFromReadyAt(iso(T0 + 48_000))).toBe(40)
    expect(remainingSecondsFromReadyAt(iso(T0 + 48_000), T0 + 48_000)).toBe(0)
    expect(remainingSecondsFromReadyAt(T0 + 30_000, T0 + 1000)).toBe(29)
  })
})

describe("formatCountdown", () => {
  it.each([
    [0, "00:00"],
    [1, "00:01"],
    [24, "00:24"],
    [59, "00:59"],
    [60, "01:00"],
    [61, "01:01"],
    [90, "01:30"],
    [3599, "59:59"],
    [3600, "60:00"],
    [3661, "61:01"],
    [6000, "100:00"],
    [360_000, "6000:00"],
  ])("formats %s seconds as %s", (seconds, expected) => {
    expect(formatCountdown(seconds)).toBe(expected)
  })

  it("rounds fractional seconds up so a partial second still shows", () => {
    expect(formatCountdown(0.2)).toBe("00:01")
    expect(formatCountdown(0.0001)).toBe("00:01")
    expect(formatCountdown(24.0001)).toBe("00:25")
    expect(formatCountdown(24.0)).toBe("00:24")
    expect(formatCountdown(59.2)).toBe("01:00")
    expect(formatCountdown(5999.2)).toBe("100:00")
  })

  it("clamps zero, negative and non-finite inputs to 00:00", () => {
    expect(formatCountdown(-0.2)).toBe("00:00")
    expect(formatCountdown(-1)).toBe("00:00")
    expect(formatCountdown(-90)).toBe("00:00")
    expect(formatCountdown(Number.NaN)).toBe("00:00")
    expect(formatCountdown(Number.POSITIVE_INFINITY)).toBe("00:00")
    expect(formatCountdown(Number.NEGATIVE_INFINITY)).toBe("00:00")
  })

  it("never truncates the minutes digits", () => {
    expect(formatCountdown(Number.MAX_SAFE_INTEGER)).toBe("150119987579016:31")
  })
})

describe("end-to-end countdown against a payload-synced clock", () => {
  it("ticks 24 → 0 from ready_at once the mixer offset is learned", () => {
    // Server is 12 s ahead of the client; mix was started 36 s ago and needs 24 more.
    const readyIso = iso(T0 + 12_000 + 24_000)
    observeMixerClocks([{ active_mix: { ready_at: readyIso, remaining_seconds: 24 } }])
    // Sample estimate = ready_at - 24_000 + 500 = T0 + 12_500.
    expect(serverOffsetMs()).toBe(12_500)

    const seen: string[] = []
    for (let i = 0; i < 25; i++) {
      seen.push(formatCountdown(remainingSecondsFromReadyAt(readyIso)))
      vi.advanceTimersByTime(1000)
    }
    // 23.5 s remaining initially → ceil = 24; reaches 0 after 24 ticks and stays there.
    expect(seen[0]).toBe("00:24")
    expect(seen[1]).toBe("00:23")
    expect(seen[22]).toBe("00:02")
    expect(seen[23]).toBe("00:01")
    expect(seen[24]).toBe("00:00")
    expect(remainingMs(readyIso)).toBe(0)
    expect(seen.every((value) => /^\d{2}:\d{2}$/.test(value))).toBe(true)
  })
})
