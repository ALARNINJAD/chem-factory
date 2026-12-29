import { describe, expect, it } from "vitest"

import type { MixerState } from "@/api/types"
import {
  CONTAINER_BASE_SIZE,
  groovePosition,
  slotPosition,
} from "@/lib/container"
import { ERASER_HEX, type LogoGrid } from "@/lib/logo"
import { ROBOT_PATH, sampleRobotPath } from "../anchors"
import { MIXER_STATIONS } from "../hearthLayout"
import { boardNoteLayout } from "../props/DiscoveryBoard"
import { mixerVisualState } from "../props/MixerStation"
import { TIER_LOOKS, resolveTierLook } from "../materials/tierLooks"
import { makeMixerState, makeMixerStateAtTier } from "@/test/factories"
import {
  CHEST_COIN_ORIGIN_Y,
  REAL_BREW_SURFACE_Y,
  REAL_BUBBLE_RISE,
  REAL_CHEST_MOUTH_Y,
  REAL_COIN_SCALE,
  REAL_COIN_TRAY_DROP,
  REAL_CONTAINER_MODELS,
  REAL_PEDESTAL_TOP_Y,
  REAL_RESULT_ANCHOR_Y,
  REAL_SHELF_CONTAINER_Z,
  brewLook,
  cauldronBodyLook,
  chestLightIntensity,
  chestMouthAlignOffset,
  containerLabelPlacement,
  containerLook,
  dominantLogoColor,
  mixHex,
  realBoardNoteLayout,
  realChestMouthWorld,
  realMixerVisual,
  realStallCues,
  resolveRealContainerKind,
  resultBaseOffset,
  robotHeadingForLeg,
  shelfContainerPose,
  shortestAngleDelta,
  tierAccentSpec,
} from "./realLayout"
import { realBubbleOffset } from "./RealMixerStation"

function logoOf(color: string): LogoGrid {
  return Array.from({ length: 10 }, () =>
    Array.from({ length: 10 }, () => color)
  )
}

describe("shelf container placement (matches dragGeometry)", () => {
  it("rests base-centre containers on the board at groove.x / groove.y − 0.21", () => {
    for (const slotIndex of [1, 3, 7, 10, 14, 25, 30, 31, 35, 40]) {
      const pose = shelfContainerPose(slotIndex)
      const slot = slotPosition(slotIndex)
      expect(pose).not.toBeNull()
      expect(slot).not.toBeNull()
      if (!pose || !slot) continue
      expect(pose.position[1]).toBeCloseTo(slot.y - CONTAINER_BASE_SIZE / 2, 6)
      // Small deterministic jitter (≤ 1.5 cm) around the groove.
      expect(Math.abs(pose.position[0] - slot.x)).toBeLessThanOrEqual(0.0151)
      expect(Math.abs(pose.position[2] - REAL_SHELF_CONTAINER_Z)).toBeLessThanOrEqual(0.0151)
      expect(pose.rotationY).toBeGreaterThanOrEqual(-0.25)
      expect(pose.rotationY).toBeLessThanOrEqual(0.25)
    }
    const first = shelfContainerPose(1)
    const again = shelfContainerPose(1)
    expect(first).toEqual(again)
  })

  it("supports direct in-section indices and rejects invalid input", () => {
    const pose = shelfContainerPose(901, 8)
    const groove = groovePosition(8)
    expect(pose).not.toBeNull()
    if (pose && groove) {
      expect(pose.position[1]).toBeCloseTo(groove.y - 0.21, 6)
      expect(Math.abs(pose.position[0] - groove.x)).toBeLessThanOrEqual(0.0151)
    }
    expect(shelfContainerPose(0)).toBeNull()
    expect(shelfContainerPose(1, 11)).toBeNull()
  })
})

describe("container kinds, models and logo-derived colours", () => {
  it("maps each container kind onto a real GLB vessel", () => {
    expect(REAL_CONTAINER_MODELS).toEqual({
      solid: "bowl",
      liquid: "liquid_bottle",
      gas: "gas_bottle",
      unknown: "gas_bottle",
    })
  })

  it("resolves the container kind like the legacy Container", () => {
    expect(resolveRealContainerKind({ type: "liquid" })).toBe("liquid")
    expect(resolveRealContainerKind({ type: "weird", materialName: "Water" })).toBe("liquid")
    expect(resolveRealContainerKind({ meta: { material_type: "gas" } })).toBe("gas")
    expect(resolveRealContainerKind({ materialName: "warm_air" })).toBe("gas")
    expect(resolveRealContainerKind({ materialName: "Mystery Goo" })).toBe("unknown")
  })

  it("picks vivid logo colours and skips eraser / dark ink cells", () => {
    const grid: LogoGrid = Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) => {
        if (r === 0) return ERASER_HEX
        if (r < 3) return "#0a0a0a"
        return c < 5 ? "#38b6ff" : "#38b6ff"
      })
    )
    expect(dominantLogoColor(grid, "#000000")).toBe("#38b6ff")
    expect(dominantLogoColor(logoOf(ERASER_HEX), "#123456")).toBe("#123456")
    expect(dominantLogoColor(null, "#abcdef")).toBe("#abcdef")
    expect(dominantLogoColor("bad" as unknown as LogoGrid, "#abcdef")).toBe("#abcdef")
  })

  it("derives distinct fill / glow / glaze looks per container kind", () => {
    const logo = logoOf("#e05a7a")
    const liquid = containerLook("liquid", logo)
    const gas = containerLook("gas", logo)
    const solid = containerLook("solid", logo)
    expect(liquid.fill).toBe("#e05a7a")
    expect(gas.fill).not.toBe(liquid.fill)
    expect(solid.glaze).not.toBe("#24444c")
    expect(solid.fill).toBe("#e05a7a")
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080")
    expect(mixHex("nope", "#ffffff", 0.5)).toBe("nope")
  })

  it("places physical labels on each vessel front (finite model-space points)", () => {
    for (const kind of ["solid", "liquid", "gas", "unknown"] as const) {
      const label = containerLabelPlacement(kind)
      expect(label.position.every(Number.isFinite)).toBe(true)
      expect(label.position[2]).toBeGreaterThan(0.1)
      expect(label.size).toBeGreaterThan(0.04)
      expect(label.size).toBeLessThan(0.12)
    }
    expect(containerLabelPlacement("gas").plaque).toBeNull()
    expect(containerLabelPlacement("liquid").plaque).not.toBeNull()
  })
})

describe("discovery board note layout (parity with legacy board)", () => {
  it("matches boardNoteLayout positions and tilts for every count 0..7", () => {
    for (let count = 0; count <= 7; count++) {
      const real = realBoardNoteLayout(count)
      const legacy = boardNoteLayout(count)
      expect(real.map(({ index, x, y, rotation }) => ({ index, x, y, rotation }))).toEqual(
        legacy.map(({ index, x, y, rotation }) => ({ index, x, y, rotation }))
      )
      for (const note of real) {
        expect(Number.isFinite(note.pitch)).toBe(true)
        expect(Math.abs(note.pitch)).toBeLessThan(0.12)
      }
    }
    expect(realBoardNoteLayout(0)).toEqual([])
    expect(realBoardNoteLayout(99)).toHaveLength(7)
  })
})

describe("mixer visual state (parity with legacy mixerVisualState)", () => {
  const fixtures: MixerState[] = [
    makeMixerStateAtTier(1, 1),
    makeMixerState({ slot: 2, owned: false, purchase_cost: 800, active_mix: null }),
    makeMixerState({
      slot: 3,
      active_mix: {
        mix_id: 77,
        status: "mixing",
        ready_at: "2099-01-01T00:00:00.000Z",
        remaining_seconds: 300,
      },
    }),
    makeMixerState({ slot: 4, active_mix: { mix_id: 78, status: "ready", ready_at: "2026-01-01T00:00:00.000Z", remaining_seconds: 0 } }),
  ]

  it("agrees with mixerVisualState on state / tier / look across fixtures", () => {
    for (const mixer of fixtures) {
      for (const finishing of [false, true]) {
        for (const result of [
          null,
          { materialId: 5, materialName: "Brew" },
          { materialId: 0, materialName: "" },
        ]) {
          const legacy = mixerVisualState(mixer, mixer.slot, { finishing, result })
          const real = realMixerVisual(mixer, mixer.slot, { finishing, result })
          expect(real.state).toBe(legacy.state)
          expect(real.owned).toBe(legacy.owned)
          expect(real.locked).toBe(legacy.locked)
          expect(real.look).toBe(legacy.look)
          expect(real.price).toBe(legacy.price)
          if (legacy.state === "ready") expect(real.readyUnnamed).toBe(legacy.readyUnnamed)
        }
      }
    }
  })

  it("falls back to the starter layout with no payload (slot 1 owned idle, 2–4 locked)", () => {
    expect(realMixerVisual(null, 1).state).toBe("idle")
    const locked = realMixerVisual(null, 2)
    expect(locked.state).toBe("locked")
    expect(locked.price).toBe(800)
  })
})

describe("dark-fantasy cauldron look", () => {
  it("keeps every tier 0..7 distinct in body colour and accents", () => {
    const bodyColors = new Set<string>()
    for (const look of TIER_LOOKS) {
      const body = cauldronBodyLook(look)
      bodyColors.add(body.color)
      expect(body.color).toMatch(/^#[0-9a-f]{6}$/)
      expect(body.metalness).toBeGreaterThan(0)
      expect(body.metalness).toBeLessThanOrEqual(1)
      const accent = tierAccentSpec(look)
      expect(accent.gems).toBeGreaterThanOrEqual(0)
      expect(accent.ringColor).toMatch(/^#[0-9a-f]{6}$/)
    }
    // At least 6 distinct bodies among the 8 tiers (iron/diamond differ etc.).
    expect(bodyColors.size).toBeGreaterThanOrEqual(6)
    const diamond = tierAccentSpec(resolveTierLook(6, "diamond"))
    expect(diamond.rimRing).toBe(true)
    const woody = tierAccentSpec(resolveTierLook(0, "woody"))
    expect(woody.gems).toBe(0)
    expect(woody.rimRing).toBe(false)
    const rainbow = tierAccentSpec(resolveTierLook(7, "rainbow_magician"))
    expect(rainbow.animatedRing).toBe(true)
  })

  it("resolves brew colours + lights per state (mixing bubbles and glows strongest)", () => {
    const look = resolveTierLook(1, "woody")
    const mixing = brewLook("mixing", look)
    const finishing = brewLook("finishing", look)
    const ready = brewLook("ready", look)
    const idle = brewLook("idle", look)
    expect(mixing.bubbling).toBe(true)
    expect(finishing.bubbling).toBe(false)
    expect(ready.bubbling).toBe(false)
    expect(idle.bubbling).toBe(false)
    expect(mixing.emissiveIntensity).toBeGreaterThan(finishing.emissiveIntensity)
    expect(mixing.lightIntensity).toBeGreaterThan(idle.lightIntensity)
    expect(ready.lightColor.toLowerCase()).toBe(look.glow.toLowerCase())
    expect(ready.lightIntensity).toBeGreaterThan(idle.lightIntensity)
  })

  it("keeps the v2 cauldron geometry constants aligned with the GLB + result anchor", () => {
    expect(REAL_PEDESTAL_TOP_Y).toBe(0.62)
    expect(REAL_BREW_SURFACE_Y).toBeCloseTo(1.57, 6)
    expect(REAL_RESULT_ANCHOR_Y).toBe(MIXER_STATIONS[1].resultAnchor[1])
    expect(resultBaseOffset(0.5)).toBe(-0.25)
    expect(resultBaseOffset(0)).toBe(-0.25)
  })

  it("produces finite, rising bubble offsets inside the brew radius", () => {
    const seed = {
      phase: 0.2,
      x: 0.5,
      z: 0.3,
      rate: 0.5,
      wobblePhase: 1,
      size: 0.06,
    }
    for (const t of [0, 0.4, 0.9, 1.7]) {
      const offset = realBubbleOffset(seed, t)
      expect(offset.y).toBeGreaterThanOrEqual(0.03)
      expect(offset.y).toBeLessThanOrEqual(0.03 + REAL_BUBBLE_RISE)
      expect(offset.scale).toBeGreaterThan(0)
      expect(Math.hypot(offset.x, offset.z)).toBeLessThan(0.42)
    }
  })
})

describe("market stall cues", () => {
  it("flags an expanded market (slots > 10) and reads listing counts", () => {
    expect(realStallCues(null)).toEqual({ spacesTotal: 10, expanded: false, listingCount: 0 })
    expect(
      realStallCues({ market_slots_total: 20, market_list: [{}, {}, {}] })
    ).toEqual({ spacesTotal: 20, expanded: true, listingCount: 2 })
    expect(realStallCues({ market_slots_total: 10, market_list: [{}] }).expanded).toBe(false)
  })
})

describe("chest coin-mouth geometry (v2 chest.glb cavity)", () => {
  it("seats the scaled coin tray inside the 1.15 × 0.65 cavity with its floor at 0.23", () => {
    const trayFloor =
      REAL_CHEST_MOUTH_Y - REAL_COIN_TRAY_DROP * REAL_COIN_SCALE
    expect(trayFloor).toBeCloseTo(0.23, 3)
    expect(REAL_CHEST_MOUTH_Y).toBeLessThan(0.5) // below the 0.50 rim
    expect(1.5 * REAL_COIN_SCALE).toBeLessThan(1.15) // fits cavity width
    expect(1.2 * REAL_COIN_SCALE).toBeLessThan(0.72) // fits rim opening depth
    expect(chestMouthAlignOffset()).toBeCloseTo(REAL_CHEST_MOUTH_Y - CHEST_COIN_ORIGIN_Y, 6)
    expect(realChestMouthWorld()[1]).toBeCloseTo(REAL_CHEST_MOUTH_Y, 6)
  })

  it("dims the open-chest light when the chest is empty", () => {
    expect(chestLightIntensity(false, 10)).toBe(0)
    expect(chestLightIntensity(true, 0)).toBeLessThan(chestLightIntensity(true, 10))
    expect(chestLightIntensity(true, undefined)).toBe(chestLightIntensity(true, 10))
  })
})

describe("robot wayfinding", () => {
  it("turns the +Z-facing robot along each travel leg (pickup hold keeps heading)", () => {
    const hatch = robotHeadingForLeg("hatch")
    const hatchDx = ROBOT_PATH[1].position[0] - ROBOT_PATH[0].position[0]
    const hatchDz = ROBOT_PATH[1].position[2] - ROBOT_PATH[0].position[2]
    expect(hatch).toBeCloseTo(Math.atan2(hatchDx, hatchDz), 6)
    expect(hatch as number).toBeLessThan(-1.4)
    expect(robotHeadingForLeg("pickup")).toBeNull()
    const lift = robotHeadingForLeg("lift")
    expect(lift).not.toBeNull()
    // Travel from pickup (4.0, −0.9) to lane (3.2, 1.0): mostly toward +Z.
    expect(Math.abs(lift as number)).toBeLessThan(Math.PI / 2)
    for (const leg of ["hatch", "lift", "lane", "turn"] as const) {
      const heading = robotHeadingForLeg(leg)
      expect(Number.isFinite(heading)).toBe(true)
    }
    // Heading matches the leg direction used by the path sampler
    // (`lift` leg = waypoint 2 → waypoint 3, i.e. pickup → lane).
    const to = ROBOT_PATH[3].position
    const from = ROBOT_PATH[2].position
    expect(lift).toBeCloseTo(Math.atan2(to[0] - from[0], to[2] - from[2]), 6)
    expect(sampleRobotPath(1.0).leg).toBe("lift")
  })

  it("shortestAngleDelta wraps across ±π", () => {
    expect(shortestAngleDelta(0, 0.5)).toBeCloseTo(0.5)
    expect(shortestAngleDelta(3.1, -3.1)).toBeCloseTo(0.0832, 3)
    expect(shortestAngleDelta(-3.1, 3.1)).toBeCloseTo(-0.0832, 3)
  })
})
