import { describe, expect, it } from "vitest"

import { ANCHORS, MARKET_STALL, ROOM } from "./anchors"
import {
  CAMERA_FAR,
  CAMERA_FOV,
  CAMERA_NEAR,
  CAMERA_POSES,
  CAMERA_POSE_IDS,
  HUB_DIRECTION,
  HUB_POSE,
  HUB_POSE_INPUT,
  MAX_FRAME_DT,
  PARALLAX_DAMP_LAMBDA,
  PARALLAX_MAX_YAW_DEG,
  PARALLAX_MAX_YAW_RAD,
  POSE_DAMP_LAMBDA,
  STATION_POSE_RECIPES,
  VIEWPORT_POSE_MODIFIERS,
  adjustPoseForViewport,
  applyHubParallax,
  clampParallaxYaw,
  damp,
  dampFactor,
  getCameraPose,
  isCameraPoseId,
  isHubIdlePose,
  parallaxYawForPointer,
  poseFromRecipe,
  rotateAroundY,
  type CameraPose,
  type CameraViewport,
} from "./cameraPoses"

const sub = (a: readonly number[], b: readonly number[]) => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
const len = (v: readonly number[]) => Math.hypot(v[0], v[1], v[2])
const dist = (a: readonly number[], b: readonly number[]) => len(sub(a, b))

describe("pinned hub camera", () => {
  it("matches design 04 §7.1", () => {
    expect(HUB_POSE_INPUT.pos).toEqual([11.2, 9.6, 12.4])
    expect(HUB_POSE_INPUT.target).toEqual([0.2, 1.3, -0.4])
    expect(HUB_POSE).toEqual({
      id: "hub",
      pos: [11.2, 9.6, 12.4],
      target: [0.2, 1.3, -0.4],
      fov: 32,
    })
    expect(CAMERA_FOV).toBe(32)
    expect(CAMERA_NEAR).toBe(0.1)
    expect(CAMERA_FAR).toBe(60)
  })

  it("normalises the hub view direction from target to camera", () => {
    expect(len(HUB_DIRECTION)).toBeCloseTo(1)
    expect(HUB_DIRECTION[0]).toBeGreaterThan(0)
    expect(HUB_DIRECTION[1]).toBeGreaterThan(0)
    expect(HUB_DIRECTION[2]).toBeGreaterThan(0)
    const hubOffset = sub(HUB_POSE.pos, HUB_POSE.target)
    for (let i = 0; i < 3; i++) {
      expect(HUB_DIRECTION[i] * len(hubOffset)).toBeCloseTo(hubOffset[i])
    }
    expect(len(hubOffset)).toBeCloseTo(18.807, 2)
  })
})

describe("CAMERA_POSE_IDS / getCameraPose", () => {
  it("covers hub, every station hotspot and notices", () => {
    expect(CAMERA_POSE_IDS).toEqual([
      "hub",
      "banner",
      "shelf-1",
      "shelf-2",
      "shelf-3",
      "shelf-4",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
      "chest",
      "market",
      "discoveries",
      "notices",
    ])
    for (const id of CAMERA_POSE_IDS) {
      expect(isCameraPoseId(id)).toBe(true)
      const pose = getCameraPose(id)
      expect(pose).toBe(CAMERA_POSES[id])
      expect(pose.id).toBe(id)
      expect(pose.fov).toBe(32)
      for (const value of [...pose.pos, ...pose.target])
        expect(Number.isFinite(value)).toBe(true)
      expect(pose.pos[1]).toBeGreaterThan(2)
      expect(dist(pose.pos, pose.target)).toBeGreaterThan(5)
    }
  })

  it("falls back to the hub pose for unknown / missing ids", () => {
    expect(isCameraPoseId("shelf-decor")).toBe(false)
    expect(isCameraPoseId("robot")).toBe(false)
    expect(isCameraPoseId(null)).toBe(false)
    expect(getCameraPose("nope")).toBe(HUB_POSE)
    expect(getCameraPose(null)).toBe(HUB_POSE)
    expect(getCameraPose(undefined)).toBe(HUB_POSE)
    expect(getCameraPose(42 as unknown as string)).toBe(HUB_POSE)
  })

  it("only treats the neutral hub pose as parallax-eligible", () => {
    expect(isHubIdlePose("hub")).toBe(true)
    expect(isHubIdlePose("banner")).toBe(false)
    expect(isHubIdlePose("shelf-1")).toBe(false)
    expect(isHubIdlePose("notices")).toBe(false)
  })
})

describe("pose table (§7.1)", () => {
  it("makes the banner / player pose the hub pose", () => {
    const banner = getCameraPose("banner")
    expect(banner.pos).toEqual(HUB_POSE.pos)
    expect(banner.target).toEqual(HUB_POSE.target)
    expect(banner.fov).toBe(32)
  })

  it("uses the exact §7.1 recipes for shelves, mixers, chest, market, discoveries", () => {
    expect(STATION_POSE_RECIPES["shelf-1"]).toEqual({
      target: [-4.6, 1.3, 0.66],
      distance: 10.5,
      lift: 0.4,
    })
    expect(STATION_POSE_RECIPES["shelf-2"]).toEqual({
      target: [-4.6, 1.3, -1.86],
      distance: 10.5,
      lift: 0.4,
    })
    // Shelf 3 sits above Shelf 2 (same far column); the camera keeps the
    // §7.1 section-centre height of 1.3 so the whole bank stays framed.
    expect(STATION_POSE_RECIPES["shelf-3"].target).toEqual([-4.6, 1.3, -1.86])
    // Shelf 4 is the top-near bay (slots 31–40): same recipe, near column z.
    expect(STATION_POSE_RECIPES["shelf-4"]).toEqual({
      target: [-4.6, 1.3, 0.66],
      distance: 10.5,
      lift: 0.4,
    })
    expect(getCameraPose("shelf-4").target).toEqual([-4.6, 1.3, 0.66])
    expect(getCameraPose("shelf-4").id).toBe("shelf-4")
    expect(isCameraPoseId("shelf-4")).toBe(true)
    for (const slot of [1, 2, 3, 4] as const) {
      const recipe = STATION_POSE_RECIPES[`mixer-${slot}`]
      expect(recipe).toEqual({
        target: ANCHORS[`mixer-${slot}`],
        distance: 11.0,
        lift: 0.3,
      })
      expect(getCameraPose(`mixer-${slot}`).target).toEqual(
        ANCHORS[`mixer-${slot}`]
      )
    }
    expect(STATION_POSE_RECIPES.chest).toEqual({
      target: [3.4, 0.6, 2.6],
      distance: 7.5,
      lift: 0.5,
    })
    expect(STATION_POSE_RECIPES.market).toEqual({
      target: [4.2, 1.3, -2.4],
      distance: 12.5,
      lift: 0.4,
    })
    expect(STATION_POSE_RECIPES.market.target[0]).toBe(MARKET_STALL.ground[0])
    expect(STATION_POSE_RECIPES.market.target[2]).toBe(MARKET_STALL.ground[2])
    expect(STATION_POSE_RECIPES.discoveries).toEqual({
      target: [1.4, 2.4, -3.9],
      distance: 11.0,
      lift: 0,
    })
    expect(getCameraPose("discoveries").target).toEqual(ANCHORS.discoveries)
    // Notices keep the stall + robot lane + chest framed (market recipe).
    expect(getCameraPose("notices").pos).toEqual(getCameraPose("market").pos)
    expect(getCameraPose("notices").target).toEqual(
      getCameraPose("market").target
    )
  })

  it("places every station camera by the §7.1 formula", () => {
    for (const id of Object.keys(
      STATION_POSE_RECIPES
    ) as (keyof typeof STATION_POSE_RECIPES)[]) {
      const recipe = STATION_POSE_RECIPES[id]
      const pose = getCameraPose(id)
      const withoutLift = [pose.pos[0], pose.pos[1] - recipe.lift, pose.pos[2]]
      const offset = sub(withoutLift, pose.target)
      expect(len(offset), id).toBeCloseTo(recipe.distance, 6)
      for (let i = 0; i < 3; i++) {
        expect(offset[i] / recipe.distance, id).toBeCloseTo(HUB_DIRECTION[i], 6)
      }
    }
  })

  it("poseFromRecipe resolves arbitrary recipes", () => {
    const recipe = { target: [1, 2, 3] as const, distance: 10, lift: 0.5 }
    const pose = poseFromRecipe("chest", recipe)
    expect(pose.id).toBe("chest")
    expect(pose.fov).toBe(32)
    expect(pose.target).toBe(recipe.target)
    expect(pose.pos[0]).toBeCloseTo(1 + HUB_DIRECTION[0] * 10)
    expect(pose.pos[1]).toBeCloseTo(2 + HUB_DIRECTION[1] * 10 + 0.5)
    expect(pose.pos[2]).toBeCloseTo(3 + HUB_DIRECTION[2] * 10)
  })

  it("keeps every target inside the room bounds and every pose above the floor", () => {
    for (const id of CAMERA_POSE_IDS) {
      const pose = getCameraPose(id)
      expect(pose.target[0]).toBeGreaterThanOrEqual(ROOM.minX)
      expect(pose.target[0]).toBeLessThanOrEqual(ROOM.maxX)
      expect(pose.target[2]).toBeGreaterThanOrEqual(ROOM.minZ)
      expect(pose.target[2]).toBeLessThanOrEqual(ROOM.maxZ)
      expect(pose.pos[1]).toBeGreaterThan(0)
    }
  })
})

describe("responsive framing (§7.1, §13.5)", () => {
  it("exposes the viewport modifiers", () => {
    expect(VIEWPORT_POSE_MODIFIERS).toEqual({
      desktop: { distanceScale: 1, targetYOffset: 0 },
      compact: { distanceScale: 1.12, targetYOffset: -0.3 },
      mobile: { distanceScale: 1.18, targetYOffset: -0.3 },
      landscape: { distanceScale: 1.12, targetYOffset: 0 },
    })
  })

  it("returns the same pose on desktop", () => {
    expect(adjustPoseForViewport(HUB_POSE, "desktop")).toBe(HUB_POSE)
  })

  it("pulls back and lowers the target on compact / mobile", () => {
    const hubDistance = dist(HUB_POSE.pos, HUB_POSE.target)
    for (const [viewport, scale, yOffset] of [
      ["compact", 1.12, -0.3],
      ["mobile", 1.18, -0.3],
      ["landscape", 1.12, 0],
    ] as [CameraViewport, number, number][]) {
      const adjusted = adjustPoseForViewport(HUB_POSE, viewport)
      expect(adjusted.id).toBe("hub")
      expect(adjusted.fov).toBe(32)
      expect(adjusted.target[0]).toBe(HUB_POSE.target[0])
      expect(adjusted.target[1]).toBeCloseTo(HUB_POSE.target[1] + yOffset)
      expect(adjusted.target[2]).toBe(HUB_POSE.target[2])
      expect(dist(adjusted.pos, adjusted.target)).toBeCloseTo(
        hubDistance * scale,
        6
      )
      // Direction from target to camera is preserved.
      const offset = sub(adjusted.pos, adjusted.target)
      for (let i = 0; i < 3; i++) {
        expect(offset[i] / len(offset)).toBeCloseTo(HUB_DIRECTION[i], 6)
      }
    }
  })

  it("applies to station poses too", () => {
    const pose = getCameraPose("mixer-2")
    const adjusted = adjustPoseForViewport(pose, "mobile")
    expect(adjusted.id).toBe("mixer-2")
    expect(adjusted.target).toEqual([
      pose.target[0],
      pose.target[1] - 0.3,
      pose.target[2],
    ])
    expect(dist(adjusted.pos, adjusted.target)).toBeCloseTo(
      dist(pose.pos, pose.target) * 1.18,
      6
    )
    expect(pose.pos).toEqual(getCameraPose("mixer-2").pos) // input not mutated
  })
})

describe("pointer parallax", () => {
  it("clamps to ±6°", () => {
    expect(PARALLAX_MAX_YAW_DEG).toBe(6)
    expect(PARALLAX_MAX_YAW_RAD).toBeCloseTo((6 * Math.PI) / 180)
    expect(clampParallaxYaw(0)).toBe(0)
    expect(clampParallaxYaw(10)).toBeCloseTo(PARALLAX_MAX_YAW_RAD)
    expect(clampParallaxYaw(-10)).toBeCloseTo(-PARALLAX_MAX_YAW_RAD)
    expect(clampParallaxYaw(Number.NaN)).toBe(0)
    expect(clampParallaxYaw(Number.POSITIVE_INFINITY)).toBe(0)
  })

  it("maps pointer NDC x to a clamped yaw", () => {
    expect(parallaxYawForPointer(0)).toBe(0)
    expect(parallaxYawForPointer(1)).toBeCloseTo(PARALLAX_MAX_YAW_RAD)
    expect(parallaxYawForPointer(-1)).toBeCloseTo(-PARALLAX_MAX_YAW_RAD)
    expect(parallaxYawForPointer(5)).toBeCloseTo(PARALLAX_MAX_YAW_RAD)
    expect(parallaxYawForPointer(-5)).toBeCloseTo(-PARALLAX_MAX_YAW_RAD)
    expect(parallaxYawForPointer(0.5)).toBeCloseTo(PARALLAX_MAX_YAW_RAD / 2)
    expect(parallaxYawForPointer(Number.NaN)).toBe(0)
  })

  it("orbits the camera around the target about Y, keeping height and distance", () => {
    const distance = dist(HUB_POSE.pos, HUB_POSE.target)
    expect(applyHubParallax(HUB_POSE, 0)).toBe(HUB_POSE)
    const right = applyHubParallax(HUB_POSE, PARALLAX_MAX_YAW_RAD)
    const left = applyHubParallax(HUB_POSE, -PARALLAX_MAX_YAW_RAD)
    for (const pose of [right, left]) {
      expect(pose.id).toBe("hub")
      expect(pose.target).toEqual(HUB_POSE.target)
      expect(pose.fov).toBe(32)
      expect(pose.pos[1]).toBeCloseTo(HUB_POSE.pos[1])
      expect(dist(pose.pos, pose.target)).toBeCloseTo(distance, 6)
    }
    // Positive yaw orbits toward +x (screen right); negative toward −x.
    expect(right.pos[0]).toBeGreaterThan(HUB_POSE.pos[0])
    expect(left.pos[0]).toBeLessThan(HUB_POSE.pos[0])
    // Values beyond ±6° are clamped to the same pose.
    expect(applyHubParallax(HUB_POSE, 1.2).pos).toEqual(right.pos)
    expect(applyHubParallax(HUB_POSE, -1.2).pos).toEqual(left.pos)
    // The ±6° budget is small: camera moves less than 2.1 units (2·18.8·sin 3°).
    expect(dist(right.pos, HUB_POSE.pos)).toBeLessThan(2.1)
  })

  it("rotateAroundY rotates [1,0,0] to [0,0,−1] by +90°", () => {
    const rotated = rotateAroundY([1, 0, 0], [0, 0, 0], Math.PI / 2)
    expect(rotated[0]).toBeCloseTo(0)
    expect(rotated[1]).toBe(0)
    expect(rotated[2]).toBeCloseTo(-1)
    expect(rotateAroundY([2, 3, 4], [1, 1, 1], 0)).toEqual([2, 3, 4])
  })
})

describe("damping helpers", () => {
  it("computes the frame-rate independent damp factor", () => {
    expect(POSE_DAMP_LAMBDA).toBe(5)
    expect(PARALLAX_DAMP_LAMBDA).toBe(4)
    expect(MAX_FRAME_DT).toBe(0.1)
    expect(dampFactor(5, 0)).toBe(0)
    expect(dampFactor(5, -0.1)).toBe(0)
    expect(dampFactor(5, Number.NaN)).toBe(0)
    expect(dampFactor(0, 0.016)).toBe(0)
    expect(dampFactor(-1, 0.016)).toBe(0)
    expect(dampFactor(Number.NaN, 0.016)).toBe(0)
    expect(dampFactor(5, 0.016)).toBeCloseTo(1 - Math.exp(-0.08), 12)
    expect(dampFactor(5, 10)).toBeCloseTo(1, 6)
  })

  it("is frame-rate independent: two half steps equal one full step", () => {
    const lambda = 5
    const dt = 0.016
    const once = dampFactor(lambda, dt * 2)
    const a = dampFactor(lambda, dt)
    const twice = 1 - (1 - a) * (1 - a)
    expect(twice).toBeCloseTo(once, 12)
  })

  it("damps a scalar toward its target", () => {
    const current = 0
    const target = 10
    const next = damp(current, target, 5, 0.016)
    expect(next).toBeGreaterThan(current)
    expect(next).toBeLessThan(target)
    expect(next).toBeCloseTo(10 * dampFactor(5, 0.016), 12)
    expect(damp(3, 3, 5, 1)).toBe(3)
    expect(damp(0, 10, 5, 0)).toBe(0)
    expect(damp(0, 10, 5, 100)).toBeCloseTo(10, 6)
  })
})

describe("pose immutability", () => {
  it("does not mutate frozen pose values", () => {
    const pose: CameraPose = HUB_POSE
    expect(Object.isFrozen(CAMERA_POSES)).toBe(true)
    expect(Object.isFrozen(pose)).toBe(true)
    expect(() => applyHubParallax(pose, 0.1)).not.toThrow()
    expect(() => adjustPoseForViewport(pose, "mobile")).not.toThrow()
  })
})
