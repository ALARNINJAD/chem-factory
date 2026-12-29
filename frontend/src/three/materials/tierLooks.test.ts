import { describe, expect, it } from "vitest"
import {
  TIER_ASSET_IDS,
  TIER_KEYS,
  TIER_COUNT,
  tierAssetKey,
  type TierKey,
} from "@/assets/manifest"
import { PALETTE, PALETTE_8 } from "./palette"
import {
  DEFAULT_TIER_LOOK,
  TIER_LOOK_BY_KEY,
  TIER_LOOKS,
  resolveTierLook,
  tierFallback,
  type TierCueId,
} from "./tierLooks"

const HEX = /^#[0-9A-Fa-f]{6}$/

describe("TIER_LOOKS table (AM §5)", () => {
  it("has one look per backend tier, in TIER_KEYS order", () => {
    expect(TIER_LOOKS).toHaveLength(TIER_COUNT)
    expect(TIER_LOOKS.map((look) => look.key)).toEqual([...TIER_KEYS])
    TIER_LOOKS.forEach((look, index) => {
      expect(look.tier).toBe(index)
      expect(look.assetId).toBe(TIER_ASSET_IDS[look.key])
      expect(look.assetKey).toBe(tierAssetKey(index, look.key))
      expect(look.assetKey).toBe(TIER_LOOK_BY_KEY[look.key].assetKey)
    })
  })

  it("pins the exact AM §5 tokens for all 8 tiers", () => {
    const expected: {
      key: TierKey
      plateName: string
      body: string[]
      tint: string
      liquid: string
      ring: string | null
      cueId: TierCueId
      fx: string
    }[] = [
      {
        key: "woody",
        plateName: "WOODY",
        body: ["#6B4426", "#8C5A2E", "#5E8C4A"],
        tint: "#6B4426",
        liquid: "#E08A2C",
        ring: "#F2B33D",
        cueId: "staves",
        fx: "embers, smoke",
      },
      {
        key: "rocky",
        plateName: "ROCKY",
        body: ["#8A8F96", "#5E646C", "#B4B9BF"],
        tint: "#8A8F96",
        liquid: "#38B6FF",
        ring: "#F2B33D",
        cueId: "boulder",
        fx: "dust puffs",
      },
      {
        key: "iron",
        plateName: "IRON",
        body: ["#2A2A2E", "#4A4A52", "#6C6C76"],
        tint: "#2A2A2E",
        liquid: "#38B6FF",
        ring: "#F2B33D",
        cueId: "rivets",
        fx: "steam",
      },
      {
        key: "bronze",
        plateName: "BRONZE",
        body: ["#B87333", "#E0A45C", "#4FA38A"],
        tint: "#B87333",
        liquid: "#5FD38A",
        ring: "#F2B33D",
        cueId: "ring-handles",
        fx: "verdigris sparks",
      },
      {
        key: "silver",
        plateName: "SILVER",
        body: ["#C9CED6", "#8E96A3", "#F4F7FB"],
        tint: "#C9CED6",
        liquid: "#BFF3FF",
        ring: "#9FE3FF",
        cueId: "chevron",
        fx: "cold glints",
      },
      {
        key: "golden",
        plateName: "GOLDEN",
        body: ["#F2B33D", "#FFD86B", "#B8791A"],
        tint: "#F2B33D",
        liquid: "#FFE08A",
        ring: "#FFF3B0",
        cueId: "gem-winged",
        fx: "gold sparkles",
      },
      {
        key: "diamond",
        plateName: "DIAMOND",
        body: ["#BFF3FF", "#7FD9F5", "#FFFFFF"],
        tint: "#BFF3FF",
        liquid: "#EAFBFF",
        ring: "#BFF3FF",
        cueId: "crystal",
        fx: "crystal twinkles",
      },
      {
        key: "rainbow_magician",
        plateName: "RAINBOW",
        body: [
          "#A66BFF",
          "#FFF6E5",
          "#F2B33D",
          "#E08A2C",
          "#E05A7A",
          "#7DB85C",
          "#38B6FF",
          "#A77BE0",
          "#2FBFAF",
        ],
        tint: "#A66BFF",
        liquid: "#FFFFFF",
        ring: null,
        cueId: "wizard-hat",
        fx: "confetti + stars",
      },
    ]
    expected.forEach((row, index) => {
      const look = TIER_LOOKS[index]
      expect(look.key).toBe(row.key)
      expect(look.plateName).toBe(row.plateName)
      expect([...look.body]).toEqual(row.body)
      expect(look.tint).toBe(row.tint)
      expect(look.liquid).toBe(row.liquid)
      expect(look.glow).toBe(row.liquid)
      expect(look.ring).toBe(row.ring)
      expect(look.cueId).toBe(row.cueId)
      expect(look.fx).toBe(row.fx)
      expect(look.cue.length).toBeGreaterThan(0)
    })
  })

  it("uses valid hex colours everywhere", () => {
    for (const look of TIER_LOOKS) {
      for (const hex of [...look.body, look.tint, look.liquid, look.glow]) {
        expect(hex).toMatch(HEX)
      }
      if (look.ring !== null) expect(look.ring).toMatch(HEX)
      for (const hex of look.ringCycle ?? []) expect(hex).toMatch(HEX)
    }
  })

  it("gives every tier a unique silhouette cue, plate name and ring treatment", () => {
    const cues = new Set(TIER_LOOKS.map((look) => look.cue))
    const cueIds = new Set(TIER_LOOKS.map((look) => look.cueId))
    const plateNames = new Set(TIER_LOOKS.map((look) => look.plateName))
    expect(cues.size).toBe(8)
    expect(cueIds.size).toBe(8)
    expect(plateNames.size).toBe(8)
    expect(TIER_LOOKS.map((look) => look.plateName)).toEqual([
      "WOODY",
      "ROCKY",
      "IRON",
      "BRONZE",
      "SILVER",
      "GOLDEN",
      "DIAMOND",
      "RAINBOW",
    ])
  })

  it("only ships woody in P0 and only animates the rainbow rim", () => {
    expect(TIER_LOOKS.map((look) => look.isP0)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    expect(TIER_LOOKS.map((look) => look.rimAnimated)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ])
  })

  it("static tiers have a ring and no cycle; rainbow cycles PALETTE_8 (static under reduced motion)", () => {
    for (const look of TIER_LOOKS.slice(0, 7)) {
      expect(look.ring).not.toBeNull()
      expect(look.ringCycle).toBeNull()
    }
    const rainbow = TIER_LOOK_BY_KEY.rainbow_magician
    expect(rainbow.ring).toBeNull()
    expect(rainbow.ringCycle).toEqual(PALETTE_8)
    expect(rainbow.ringCycle).toHaveLength(8)
    expect(rainbow.body[0]).toBe("#A66BFF")
    // Body includes every PALETTE_8 swatch (uppercased to match the AM table style).
    for (const hex of PALETTE_8) {
      expect(rainbow.body).toContain(hex.toUpperCase())
    }
  })
})

describe("resolveTierLook", () => {
  it("resolves by known tier_key regardless of the tier index", () => {
    for (const key of TIER_KEYS) {
      expect(resolveTierLook(TIER_KEYS.indexOf(key), key).key).toBe(key)
      expect(resolveTierLook(0, key).key).toBe(key)
      expect(resolveTierLook(undefined, key).key).toBe(key)
      expect(resolveTierLook("not-a-number", key).key).toBe(key)
    }
  })

  it("falls back to the index when tier_key is absent", () => {
    TIER_LOOKS.forEach((look) => {
      expect(resolveTierLook(look.tier).key).toBe(look.key)
      expect(resolveTierLook(look.tier, undefined).key).toBe(look.key)
      expect(resolveTierLook(look.tier, null).key).toBe(look.key)
      expect(resolveTierLook(look.tier, "").key).toBe(look.key)
    })
  })

  it("renders unknown tier_keys as woody (even when the index is valid)", () => {
    expect(resolveTierLook(4, "plasma")).toBe(DEFAULT_TIER_LOOK)
    expect(resolveTierLook(4, "plasma").key).toBe("woody")
    expect(resolveTierLook(0, "rainbow-magician").key).toBe("woody")
    expect(resolveTierLook(5, "GOLDEN").key).toBe("woody")
    expect(resolveTierLook(5, 123).key).toBe("woody")
    expect(resolveTierLook(5, {}).key).toBe("woody")
  })

  it("falls back to woody for missing or invalid tier indexes without a key", () => {
    for (const tier of [
      undefined,
      null,
      -1,
      8,
      1.5,
      Number.NaN,
      "3",
      Infinity,
      {},
    ]) {
      expect(resolveTierLook(tier).key).toBe("woody")
      expect(resolveTierLook(tier, undefined)).toBe(DEFAULT_TIER_LOOK)
    }
    expect(resolveTierLook(undefined, undefined)).toBe(TIER_LOOKS[0])
    expect(DEFAULT_TIER_LOOK).toBe(TIER_LOOKS[0])
  })
})

describe("tierFallback", () => {
  it("recipes the P0 woody sprite tinted by the tier colour with the tier ring", () => {
    expect(tierFallback(TIER_LOOK_BY_KEY.golden)).toEqual({
      assetId: "tierWoody",
      tint: "#F2B33D",
      liquid: "#FFE08A",
      glow: "#FFE08A",
      ring: "#FFF3B0",
      ringCycle: null,
      cueId: "gem-winged",
    })
    expect(tierFallback(TIER_LOOK_BY_KEY.bronze)).toMatchObject({
      assetId: "tierWoody",
      tint: "#B87333",
      liquid: "#5FD38A",
      ring: "#F2B33D",
      ringCycle: null,
      cueId: "ring-handles",
    })
  })

  it("uses the first rainbow swatch as the static ring for the cycling tier", () => {
    const fallback = tierFallback(TIER_LOOK_BY_KEY.rainbow_magician)
    expect(fallback.assetId).toBe("tierWoody")
    expect(fallback.tint).toBe("#A66BFF")
    expect(fallback.liquid).toBe("#FFFFFF")
    expect(fallback.ring).toBe(PALETTE_8[0])
    expect(fallback.ringCycle).toEqual(PALETTE_8)
    expect(fallback.cueId).toBe("wizard-hat")
  })

  it("never returns a blank ring or an unknown asset", () => {
    for (const look of TIER_LOOKS) {
      const fallback = tierFallback(look)
      expect(fallback.assetId).toBe("tierWoody")
      expect(fallback.ring).toMatch(HEX)
      expect(fallback.tint).toMatch(HEX)
    }
    expect(PALETTE.brassGold).toBe("#F2B33D")
  })
})
