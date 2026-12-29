import { describe, expect, it, vi } from "vitest"

// The hook itself is only exercised inside an R3F <Canvas>; mocking the fiber
// keeps these pure-math tests from loading the reconciler.
vi.mock("@react-three/fiber", () => ({
  useFrame: () => null,
  useThree: (
    selector: (state: { size: { width: number; height: number } }) => unknown
  ) => selector({ size: { width: 1600, height: 900 } }),
}))

import { HUB_POSE, rotateAroundY, type CameraPose } from "@/three/cameraPoses"
import {
  HERO_DRIFT,
  HERO_MAX_ELEVATION_RAD,
  HERO_MAX_PULLBACK,
  HERO_PARALLAX,
  HERO_REFERENCE_ASPECT,
  heroCameraOffset,
  heroDriftAngles,
  heroFramedPose,
  heroFramingScale,
  heroPointerAngles,
} from "./useHeroAnimation"

const DEG = Math.PI / 180

function distance(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

describe("heroDriftAngles", () => {
  it("pins the design budgets (drift ±2°, parallax ±5°)", () => {
    expect(HERO_DRIFT.yawDeg).toBe(2)
    expect(HERO_PARALLAX.yawDeg).toBe(5)
  })

  it("starts at zero and reaches the documented amplitudes at quarter periods", () => {
    expect(heroDriftAngles(0)).toEqual({ yaw: 0, pitch: 0, bob: 0 })

    const yawQuarter = heroDriftAngles(HERO_DRIFT.yawPeriodSeconds / 4)
    expect(yawQuarter.yaw).toBeCloseTo(2 * DEG, 12)
    expect(heroDriftAngles(HERO_DRIFT.yawPeriodSeconds / 2).yaw).toBeCloseTo(
      0,
      12
    )
    expect(
      heroDriftAngles((HERO_DRIFT.yawPeriodSeconds * 3) / 4).yaw
    ).toBeCloseTo(-2 * DEG, 12)

    const pitchQuarter = heroDriftAngles(HERO_DRIFT.pitchPeriodSeconds / 4)
    expect(pitchQuarter.pitch).toBeCloseTo(0.8 * DEG, 12)

    const bobQuarter = heroDriftAngles(HERO_DRIFT.bobPeriodSeconds / 4)
    expect(bobQuarter.bob).toBeCloseTo(0.12, 12)
  })

  it("never exceeds its amplitude budget over a full cycle", () => {
    for (let i = 0; i <= 240; i += 1) {
      const drift = heroDriftAngles(i * 0.25)
      expect(Math.abs(drift.yaw)).toBeLessThanOrEqual(2 * DEG + 1e-12)
      expect(Math.abs(drift.pitch)).toBeLessThanOrEqual(0.8 * DEG + 1e-12)
      expect(Math.abs(drift.bob)).toBeLessThanOrEqual(0.12 + 1e-12)
    }
  })

  it("treats negative, non-finite and missing time as zero", () => {
    const zero = { yaw: 0, pitch: 0, bob: 0 }
    expect(heroDriftAngles(-3)).toEqual(zero)
    expect(heroDriftAngles(Number.NaN)).toEqual(zero)
    expect(heroDriftAngles(Number.POSITIVE_INFINITY)).toEqual(zero)
  })
})

describe("heroPointerAngles", () => {
  it("is zero at the centre and reaches ±5° yaw / ±2.5° pitch at full deflection", () => {
    expect(heroPointerAngles(0, 0)).toEqual({ yaw: 0, pitch: 0 })
    const topRight = heroPointerAngles(1, 1)
    expect(topRight.yaw).toBeCloseTo(5 * DEG, 12)
    expect(topRight.pitch).toBeCloseTo(2.5 * DEG, 12)
    const bottomLeft = heroPointerAngles(-1, -1)
    expect(bottomLeft.yaw).toBeCloseTo(-5 * DEG, 12)
    expect(bottomLeft.pitch).toBeCloseTo(-2.5 * DEG, 12)
  })

  it("clamps out-of-range pointers and zeroes non-finite input", () => {
    expect(heroPointerAngles(4, -9)).toEqual(heroPointerAngles(1, -1))
    expect(heroPointerAngles(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({
      yaw: 0,
      pitch: 0,
    })
  })
})

describe("heroFramingScale / heroFramedPose", () => {
  it("keeps the hub pose at 16:10 or wider and pulls back on narrower canvases", () => {
    expect(HERO_REFERENCE_ASPECT).toBeCloseTo(1.6, 12)
    expect(HERO_MAX_PULLBACK).toBe(1.5)
    expect(heroFramingScale(HERO_REFERENCE_ASPECT)).toBe(1)
    expect(heroFramingScale(16 / 9)).toBe(1)
    expect(heroFramingScale(2)).toBe(1)
    expect(heroFramingScale(1.35)).toBeCloseTo(HERO_REFERENCE_ASPECT / 1.35, 12)
    // Near-square desktop hero column, 1:1, and portrait all cap at ×1.5.
    expect(heroFramingScale(1.013)).toBe(HERO_MAX_PULLBACK)
    expect(heroFramingScale(1)).toBe(HERO_MAX_PULLBACK)
    expect(heroFramingScale(0.5)).toBe(HERO_MAX_PULLBACK)
    expect(heroFramingScale(0)).toBe(1)
    expect(heroFramingScale(-2)).toBe(1)
    expect(heroFramingScale(Number.NaN)).toBe(1)
  })

  it("returns the base pose unchanged at / above the reference aspect", () => {
    const framed = heroFramedPose(HUB_POSE, 16 / 10)
    expect(framed.pos[0]).toBe(HUB_POSE.pos[0])
    expect(framed.pos[1]).toBe(HUB_POSE.pos[1])
    expect(framed.pos[2]).toBe(HUB_POSE.pos[2])
    expect(framed.target).toEqual(HUB_POSE.target)
  })

  it("dollies the camera along the target → camera ray and keeps the target", () => {
    const aspect = 1
    const scale = heroFramingScale(aspect)
    const framed = heroFramedPose(HUB_POSE, aspect)
    expect(framed.target).toEqual(HUB_POSE.target)

    const baseRadius = distance(HUB_POSE.pos, HUB_POSE.target)
    expect(distance(framed.pos, framed.target)).toBeCloseTo(
      baseRadius * scale,
      12
    )
    // Same view direction from the target (only the distance changed).
    for (let axis = 0; axis < 3; axis += 1) {
      const baseDir = (HUB_POSE.pos[axis] - HUB_POSE.target[axis]) / baseRadius
      const framedDir =
        (framed.pos[axis] - framed.target[axis]) / (baseRadius * scale)
      expect(framedDir).toBeCloseTo(baseDir, 12)
    }
  })

  it("composes with the drift / parallax orbit around the framed target", () => {
    const framed = heroFramedPose(HUB_POSE, 1)
    const posed = heroCameraOffset(framed, 3 * DEG, 1 * DEG, 0)
    expect(posed.target).toEqual(HUB_POSE.target)
    expect(distance(posed.pos, framed.target)).toBeCloseTo(
      distance(framed.pos, framed.target),
      12
    )
  })
})

describe("heroCameraOffset", () => {
  const base = HUB_POSE
  const radius = distance(base.pos, base.target)

  it("returns the base pose unchanged for zero offsets", () => {
    const pose = heroCameraOffset(base, 0, 0, 0)
    expect(pose.pos[0]).toBeCloseTo(base.pos[0], 12)
    expect(pose.pos[1]).toBeCloseTo(base.pos[1], 12)
    expect(pose.pos[2]).toBeCloseTo(base.pos[2], 12)
    expect(pose.target).toEqual(base.target)
  })

  it("matches a pure yaw orbit around the target (same radius, same height)", () => {
    const yaw = 5 * DEG
    const pose = heroCameraOffset(base, yaw, 0, 0)
    const rotated = rotateAroundY(base.pos, base.target, yaw)
    expect(pose.pos[0]).toBeCloseTo(rotated[0], 12)
    expect(pose.pos[1]).toBeCloseTo(rotated[1], 12)
    expect(pose.pos[2]).toBeCloseTo(rotated[2], 12)
    expect(distance(pose.pos, base.target)).toBeCloseTo(radius, 12)
    expect(pose.target).toEqual(base.target)
  })

  it("keeps the camera on the orbit sphere for any yaw / pitch and only bobs y", () => {
    const yaw = -7 * DEG
    const pitch = 2.5 * DEG
    const bob = 0.1
    const withoutBob = heroCameraOffset(base, yaw, pitch, 0)
    expect(distance(withoutBob.pos, base.target)).toBeCloseTo(radius, 12)
    const pose = heroCameraOffset(base, yaw, pitch, bob)
    expect(pose.pos[0]).toBeCloseTo(withoutBob.pos[0], 12)
    expect(pose.pos[2]).toBeCloseTo(withoutBob.pos[2], 12)
    expect(pose.pos[1] - withoutBob.pos[1]).toBeCloseTo(bob, 12)
  })

  it("raises / lowers the camera for positive / negative pitch", () => {
    const up = heroCameraOffset(base, 0, 2 * DEG, 0)
    const down = heroCameraOffset(base, 0, -2 * DEG, 0)
    expect(up.pos[1]).toBeGreaterThan(base.pos[1])
    expect(down.pos[1]).toBeLessThan(base.pos[1])
    expect(distance(up.pos, base.target)).toBeCloseTo(radius, 12)
    expect(distance(down.pos, base.target)).toBeCloseTo(radius, 12)
  })

  it("clamps extreme pitch to the elevation limit instead of flipping over", () => {
    const up = heroCameraOffset(base, 0, 10, 0)
    expect(up.pos[1] - base.target[1]).toBeCloseTo(
      radius * Math.sin(HERO_MAX_ELEVATION_RAD),
      9
    )
    const down = heroCameraOffset(base, 0, -10, 0)
    expect(down.pos[1] - base.target[1]).toBeCloseTo(
      -radius * Math.sin(HERO_MAX_ELEVATION_RAD),
      9
    )
  })

  it("treats non-finite offsets as zero and survives a degenerate pose", () => {
    const pose = heroCameraOffset(
      base,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NaN
    )
    expect(pose.pos[0]).toBeCloseTo(base.pos[0], 12)
    expect(pose.pos[1]).toBeCloseTo(base.pos[1], 12)
    expect(pose.pos[2]).toBeCloseTo(base.pos[2], 12)

    const degenerate: Pick<CameraPose, "pos" | "target"> = {
      pos: [1, 2, 3],
      target: [1, 2, 3],
    }
    expect(heroCameraOffset(degenerate, 1, 1, 1)).toEqual({
      pos: [1, 2, 3],
      target: [1, 2, 3],
    })
  })
})
