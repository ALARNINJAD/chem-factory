import { describe, expect, it } from "vitest"

import { LIGHT_COLORS, PALETTE } from "../materials/palette"
import { TIER_LOOKS } from "../materials/tierLooks"
import {
  CAULDRON_RING,
  RAINBOW_CYCLE_HZ,
  cauldronTokens,
  scaleHexColor,
  type CauldronState,
} from "./Cauldron"
import { PEDESTAL } from "../hearthLayout"

const STATES: readonly CauldronState[] = [
  "idle",
  "mixing",
  "finishing",
  "ready",
]

describe("Cauldron — state tokens (design §7.5 / HVR §4)", () => {
  it("mixing: Potion Blue brew/glow/light, bubbles on, animation on", () => {
    for (const look of TIER_LOOKS) {
      const tokens = cauldronTokens("mixing", look)
      expect(tokens.brewColor).toBe(LIGHT_COLORS.cauldronMixing)
      expect(tokens.glowColor).toBe(LIGHT_COLORS.cauldronMixing)
      expect(tokens.lightColor).toBe(LIGHT_COLORS.cauldronMixing)
      expect(tokens.lightColor).toBe(PALETTE.potionBlue)
      expect(tokens.bubbling).toBe(true)
      expect(tokens.animated).toBe(true)
      expect(tokens.glowOpacity).toBeGreaterThan(0)
    }
  })

  it("finishing: brew settles — bubbles off, glow smaller, no active pulse", () => {
    for (const look of TIER_LOOKS) {
      const mixing = cauldronTokens("mixing", look)
      const finishing = cauldronTokens("finishing", look)
      expect(finishing.bubbling).toBe(false)
      expect(finishing.animated).toBe(false)
      expect(finishing.brewColor).toBe(LIGHT_COLORS.cauldronMixing)
      expect(finishing.glowColor).toBe(LIGHT_COLORS.cauldronMixing)
      expect(finishing.glowScale).toBeLessThan(mixing.glowScale)
      expect(finishing.glowOpacity).toBeLessThan(mixing.glowOpacity)
    }
  })

  it("ready: Brass Gold pulse glow/light, tier brew, no bubbles, animation on", () => {
    for (const look of TIER_LOOKS) {
      const tokens = cauldronTokens("ready", look)
      expect(tokens.glowColor).toBe(LIGHT_COLORS.cauldronReady)
      expect(tokens.glowColor).toBe(PALETTE.brassGold)
      expect(tokens.lightColor).toBe(LIGHT_COLORS.cauldronReady)
      expect(tokens.brewColor).toBe(look.liquid)
      expect(tokens.bubbling).toBe(false)
      expect(tokens.animated).toBe(true)
      expect(tokens.glowScale).toBeGreaterThan(
        cauldronTokens("idle", look).glowScale
      )
    }
  })

  it("idle: faint amber ember, tier brew at 90 % brightness, no bubbles, no pulse", () => {
    for (const look of TIER_LOOKS) {
      const tokens = cauldronTokens("idle", look)
      expect(tokens.glowColor).toBe(PALETTE.amber)
      expect(tokens.brewColor).toBe(scaleHexColor(look.liquid, 0.9))
      expect(tokens.lightColor).toBe(look.glow)
      expect(tokens.bubbling).toBe(false)
      expect(tokens.animated).toBe(false)
      expect(tokens.glowScale).toBeLessThan(0.5)
    }
  })

  it("is total: every state yields finite tokens for every tier", () => {
    for (const state of STATES) {
      for (const look of TIER_LOOKS) {
        const tokens = cauldronTokens(state, look)
        expect(tokens.glowScale).toBeGreaterThan(0)
        expect(tokens.glowOpacity).toBeGreaterThan(0)
        expect(tokens.glowOpacity).toBeLessThanOrEqual(1)
        expect(tokens.brewColor).toMatch(/^#[0-9a-f]{6}$/i)
        expect(tokens.glowColor).toMatch(/^#[0-9a-f]{6}$/i)
        expect(tokens.lightColor).toMatch(/^#[0-9a-f]{6}$/i)
        // Bubbles only ever run while mixing.
        expect(tokens.bubbling).toBe(state === "mixing")
      }
    }
  })
})

describe("Cauldron — helpers & constants", () => {
  it("scaleHexColor multiplies and clamps #rrggbb colours", () => {
    expect(scaleHexColor("#38B6FF", 1)).toBe("#38b6ff")
    // 56·0.9 = 50.4 → 0x32, 182·0.9 = 163.8 → 0xa4, 255·0.9 = 229.5 → 0xe6
    expect(scaleHexColor("#38B6FF", 0.9)).toBe("#32a4e6")
    expect(scaleHexColor("#38B6FF", 0.5)).toBe("#1c5b80")
    expect(scaleHexColor("#38B6FF", 0)).toBe("#000000")
    // Clamps each channel at 255: 0x38·2 = 0x70, 0xb6/0xff overflow → 0xff.
    expect(scaleHexColor("#38B6FF", 2)).toBe("#70ffff")
    expect(scaleHexColor("#808080", 2)).toBe("#ffffff")
    expect(scaleHexColor("not-a-colour", 0.5)).toBe("not-a-colour")
  })

  it("keeps the rainbow cycle at ≤ 2 Hz (HVR §4)", () => {
    expect(RAINBOW_CYCLE_HZ).toBeGreaterThan(0)
    expect(RAINBOW_CYCLE_HZ).toBeLessThanOrEqual(2)
  })

  it("wraps the pedestal base with the floor selection ring", () => {
    expect(CAULDRON_RING.inner).toBeGreaterThan(PEDESTAL.baseRadius)
    expect(CAULDRON_RING.outer).toBeGreaterThan(CAULDRON_RING.inner)
    expect(CAULDRON_RING.outer).toBeLessThan(0.95)
  })
})
