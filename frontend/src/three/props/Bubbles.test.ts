import { describe, expect, it } from "vitest"

import { MIXER_FX } from "../hearthLayout"
import {
  BUBBLES_FPS,
  BUBBLE_POINT_SIZE,
  DEFAULT_BUBBLE_COUNT,
  MAX_BUBBLES,
  bubblePointAt,
  clampBubbleCount,
  createBubbleSeeds,
  writeBubblePositions,
} from "./Bubbles"

describe("Bubbles — pool limits", () => {
  it("pins the HVR §4 / design §7.5 budget constants", () => {
    expect(BUBBLES_FPS).toBe(6)
    expect(DEFAULT_BUBBLE_COUNT).toBe(8)
    expect(MAX_BUBBLES).toBe(14)
    expect(MAX_BUBBLES).toBeLessThanOrEqual(16)
    expect(BUBBLE_POINT_SIZE).toBeGreaterThan(0)
  })

  it("clamps requested pool sizes into 1..14 with an 8 default", () => {
    expect(clampBubbleCount(undefined)).toBe(8)
    expect(clampBubbleCount(null)).toBe(8)
    expect(clampBubbleCount(Number.NaN)).toBe(8)
    expect(clampBubbleCount(Number.POSITIVE_INFINITY)).toBe(8)
    expect(clampBubbleCount(0)).toBe(1)
    expect(clampBubbleCount(-4)).toBe(1)
    expect(clampBubbleCount(1)).toBe(1)
    expect(clampBubbleCount(5.9)).toBe(5)
    expect(clampBubbleCount(14)).toBe(14)
    expect(clampBubbleCount(99)).toBe(MAX_BUBBLES)
  })
})

describe("Bubbles — deterministic seeds", () => {
  it("creates exactly `count` seeds, clamped to the pool cap", () => {
    expect(createBubbleSeeds(4, 1)).toHaveLength(4)
    expect(createBubbleSeeds(40, 1)).toHaveLength(MAX_BUBBLES)
    expect(createBubbleSeeds(0, 1)).toHaveLength(1)
    expect(createBubbleSeeds(3, 1)).toHaveLength(3)
  })

  it("is deterministic: same seed → identical layout, different seed → different layout", () => {
    const a = createBubbleSeeds(8, 11)
    const b = createBubbleSeeds(8, 11)
    const c = createBubbleSeeds(8, 12)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
  })

  it("keeps every parameter inside its documented range", () => {
    for (const seed of [1, 7, 1234, 0xffff]) {
      for (const bubble of createBubbleSeeds(MAX_BUBBLES, seed)) {
        expect(bubble.phase).toBeGreaterThanOrEqual(0)
        expect(bubble.phase).toBeLessThan(1)
        // Unit-disc offset, z squashed into the isometric mouth ellipse.
        const radius = Math.hypot(bubble.x, bubble.z / 0.55)
        expect(radius).toBeLessThanOrEqual(1.0001)
        expect(Math.abs(bubble.z)).toBeLessThanOrEqual(0.55)
        expect(bubble.rate).toBeGreaterThanOrEqual(0.75)
        expect(bubble.rate).toBeLessThanOrEqual(1.25)
        expect(bubble.wobblePhase).toBeGreaterThanOrEqual(0)
        expect(bubble.wobblePhase).toBeLessThan(Math.PI * 2)
        expect(bubble.wobbleAmp).toBeGreaterThanOrEqual(0.025)
        expect(bubble.wobbleAmp).toBeLessThanOrEqual(0.055)
      }
    }
  })

  it("stagger the start phases across the pool", () => {
    const phases = createBubbleSeeds(8, 5).map((s) => s.phase)
    expect(new Set(phases).size).toBe(8)
    expect(Math.max(...phases) - Math.min(...phases)).toBeGreaterThan(0.5)
  })
})

describe("Bubbles — motion path", () => {
  it("rises from the brew surface to `rise` and stays inside the spread tube", () => {
    const seeds = createBubbleSeeds(8, 3)
    for (let step = 0; step < 60; step++) {
      const t = step * 0.075
      for (const seed of seeds) {
        const p = bubblePointAt(seed, t)
        expect(Number.isFinite(p.x)).toBe(true)
        expect(Number.isFinite(p.y)).toBe(true)
        expect(Number.isFinite(p.z)).toBe(true)
        expect(p.y).toBeGreaterThanOrEqual(0)
        expect(p.y).toBeLessThanOrEqual(MIXER_FX.bubbleRise)
        expect(Math.abs(p.x)).toBeLessThanOrEqual(
          MIXER_FX.bubbleSpread + seed.wobbleAmp + 1e-9
        )
        expect(Math.abs(p.z)).toBeLessThanOrEqual(
          MIXER_FX.bubbleSpread * 0.55 + 1e-9
        )
      }
    }
  })

  it("repeats the vertical cycle every 1 / rate seconds", () => {
    const [seed] = createBubbleSeeds(1, 9)
    const period = 1 / seed.rate
    for (const t of [0, 0.1, 0.37, 1.2]) {
      const a = bubblePointAt(seed, t)
      const b = bubblePointAt(seed, t + period)
      expect(b.y).toBeCloseTo(a.y, 6)
    }
  })

  it("honours custom rise and spread values and negative time", () => {
    const [seed] = createBubbleSeeds(1, 2)
    const p = bubblePointAt(seed, -0.3, 2, 0.5)
    expect(p.y).toBeGreaterThanOrEqual(0)
    expect(p.y).toBeLessThanOrEqual(2)
    expect(Math.abs(p.z)).toBeLessThanOrEqual(0.5 * 0.55 + 1e-9)
  })

  it("writes flat xyz positions for every seed", () => {
    const seeds = createBubbleSeeds(5, 21)
    const out = new Float32Array(5 * 3)
    writeBubblePositions(out, seeds, 0.42)
    for (let i = 0; i < seeds.length; i++) {
      const expected = bubblePointAt(seeds[i], 0.42)
      expect(out[i * 3]).toBeCloseTo(expected.x, 5)
      expect(out[i * 3 + 1]).toBeCloseTo(expected.y, 5)
      expect(out[i * 3 + 2]).toBeCloseTo(expected.z, 5)
    }
  })

  it("only writes as many points as the output buffer can hold", () => {
    const seeds = createBubbleSeeds(6, 4)
    const out = new Float32Array(4 * 3).fill(99)
    writeBubblePositions(out, seeds, 0.2)
    // First 4 bubbles written, nothing past the buffer end.
    expect(out.length).toBe(12)
    expect(out[0]).toBeCloseTo(bubblePointAt(seeds[0], 0.2).x, 5)
    expect(out[11]).toBeCloseTo(bubblePointAt(seeds[3], 0.2).z, 5)
  })
})
