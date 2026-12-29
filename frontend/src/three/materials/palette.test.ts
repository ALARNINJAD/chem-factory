import { describe, expect, it } from "vitest"
import { PALETTE_8 as LOGO_PALETTE_8, SIGIL_TYPE_ACCENTS } from "@/lib/logo"
import {
  LIGHT_COLORS,
  LOGO_PALETTE,
  LOGO_PALETTE_HEXES,
  MATERIAL_COLORS,
  PALETTE,
  PALETTE_8,
  PALETTE_TOKENS,
  RAINBOW_ACCENTS,
  RAINBOW_RIM,
  TYPE_ACCENTS,
  UNKNOWN_ACCENT,
} from "./palette"

const HEX = /^#[0-9A-F]{6}$/

describe("PALETTE tokens (HVR §1, §13.5)", () => {
  it("pins the Direction A token hexes", () => {
    expect(PALETTE).toEqual({
      nightWalnut: "#241A14",
      deepWood: "#3A2214",
      stageShadow: "#120B07",
      stageCharcoal: "#1B1612",
      oakBrown: "#6B4426",
      parchment: "#F2DFB8",
      amber: "#E08A2C",
      brassGold: "#F2B33D",
      coinHighlight: "#FFE08A",
      frost: "#FFF3B0",
      mossGreen: "#5E8C4A",
      leafLight: "#8FC46B",
      potionBlue: "#38B6FF",
      glassBlue: "#BFE9FF",
      alertOnDark: "#FF7A5C",
      alertOnParchment: "#8F2A1A",
      berry: "#E05A7A",
    })
  })

  it("PALETTE_TOKENS lists every token exactly once with its HVR name and hex", () => {
    expect(PALETTE_TOKENS.map((token) => token.key).sort()).toEqual(
      Object.keys(PALETTE).sort()
    )
    expect(new Set(PALETTE_TOKENS.map((token) => token.name)).size).toBe(
      PALETTE_TOKENS.length
    )
    for (const token of PALETTE_TOKENS) {
      expect(token.hex).toBe(PALETTE[token.key])
      expect(token.hex).toMatch(HEX)
      expect(token.name.length).toBeGreaterThan(0)
    }
    expect(PALETTE_TOKENS.find((t) => t.key === "nightWalnut")).toEqual({
      key: "nightWalnut",
      name: "Night Walnut",
      hex: "#241A14",
    })
    expect(PALETTE_TOKENS.find((t) => t.key === "alertOnParchment")?.hex).toBe(
      "#8F2A1A"
    )
  })

  it("never includes the forbidden #C8553D text colour", () => {
    const all = [
      ...Object.values(PALETTE),
      ...PALETTE_TOKENS.map((token) => token.hex),
      RAINBOW_ACCENTS.join(" "),
      ...Object.values(MATERIAL_COLORS).flat(),
    ]
      .join(" ")
      .toUpperCase()
    expect(all).not.toContain("#C8553D")
  })
})

describe("logo & rainbow palettes", () => {
  it("exposes the 8 logo swatches in index order with names (PALETTE_8 from lib/logo)", () => {
    expect(LOGO_PALETTE).toHaveLength(8)
    expect(LOGO_PALETTE.map((entry) => entry.index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ])
    expect(LOGO_PALETTE.map((entry) => entry.hex)).toEqual([...LOGO_PALETTE_8])
    expect(LOGO_PALETTE.map((entry) => entry.name)).toEqual([
      "Snow",
      "Brass Gold",
      "Amber",
      "Berry",
      "Moss Sprout",
      "Potion Blue",
      "Plum",
      "Teal",
    ])
    expect(LOGO_PALETTE_HEXES).toBe(LOGO_PALETTE_8)
    expect(PALETTE_8).toBe(LOGO_PALETTE_8)
  })

  it("cycles PALETTE_8 for the rainbow rim and pins the §13.5 accent strip", () => {
    expect(RAINBOW_RIM).toEqual(LOGO_PALETTE_8)
    expect(RAINBOW_RIM).toHaveLength(8)
    expect(RAINBOW_ACCENTS).toEqual([
      "#FF5A5F",
      "#FFB020",
      "#5E8C4A",
      "#38B6FF",
      "#A66BFF",
    ])
  })
})

describe("material-type accents, lights & material palettes", () => {
  it("matches the sigil type accents (uppercased) and parchment unknown accent", () => {
    expect(TYPE_ACCENTS).toEqual({
      solid: "#A97142",
      gas: "#9FE3FF",
      liquid: "#38B6FF",
    })
    expect(TYPE_ACCENTS.solid).toBe(SIGIL_TYPE_ACCENTS.solid.toUpperCase())
    expect(TYPE_ACCENTS.gas).toBe(SIGIL_TYPE_ACCENTS.gas.toUpperCase())
    expect(TYPE_ACCENTS.liquid).toBe(SIGIL_TYPE_ACCENTS.liquid.toUpperCase())
    expect(UNKNOWN_ACCENT).toBe(PALETTE.parchment)
  })

  it("pins the scene light colours (HVR §2, design §7.2/§7.5)", () => {
    expect(LIGHT_COLORS).toEqual({
      lantern: "#FFC66B",
      cauldronMixing: "#38B6FF",
      cauldronReady: "#F2B33D",
    })
  })

  it("pins the AM material palettes used by procedural textures", () => {
    expect(MATERIAL_COLORS.woodFloor).toEqual([
      "#6B4426",
      "#7C5230",
      "#8C6038",
      "#3A2214",
    ])
    expect(MATERIAL_COLORS.woodWall).toEqual([
      "#C9A77A",
      "#B8926A",
      "#9A7A55",
      "#D8BC92",
    ])
    expect(MATERIAL_COLORS.stoneHearth).toEqual([
      "#7A7F86",
      "#5E646C",
      "#9AA0A6",
      "#3D4248",
    ])
    expect(MATERIAL_COLORS.shelfWood).toEqual([
      "#6B4426",
      "#8C5A2E",
      "#A97142",
      "#3A2214",
    ])
    expect(MATERIAL_COLORS.awningStripes).toEqual([
      "#E08A2C",
      "#F2DFB8",
      "#B8661C",
      "#D9C294",
    ])
    expect(MATERIAL_COLORS.woodBeam).toEqual(["#4A2E1A", "#6B4426", "#2E1B10"])
    expect(MATERIAL_COLORS.recipePaper).toEqual([
      "#F2DFB8",
      "#D9C294",
      "#B89B6A",
      "#3A2214",
    ])
    expect(MATERIAL_COLORS.bannerCloth).toEqual([
      "#F2DFB8",
      "#E6CFA3",
      "#C9AD7C",
    ])
    expect(MATERIAL_COLORS.brassTrim).toEqual(["#F2B33D", "#B8791A", "#FFE08A"])
    expect(MATERIAL_COLORS.fogVignette).toEqual(["#120B07"])
    expect(MATERIAL_COLORS.blobShadow).toEqual(["#120B07"])
    expect(MATERIAL_COLORS.robotShadow).toEqual(["#120B07"])
    expect(MATERIAL_COLORS.sparkle).toEqual(["#FFE08A", "#FFF3B0"])
  })

  it("every material palette entry is a valid uppercase hex colour", () => {
    for (const colours of Object.values(MATERIAL_COLORS)) {
      expect(colours.length).toBeGreaterThan(0)
      for (const hex of colours) expect(hex).toMatch(HEX)
    }
  })
})
