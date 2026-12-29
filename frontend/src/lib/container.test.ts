import { describe, expect, it } from "vitest"
import { ASSETS } from "@/assets/manifest"
import {
  CONTAINER_ACCENTS,
  CONTAINER_ASSET_IDS,
  CONTAINER_BASE_SIZE,
  CONTAINER_LABELS,
  CONTAINER_LOGO_RECTS,
  CONTAINER_SPECS,
  CONTAINER_SPRITE_SIZE,
  CONTAINER_TYPES,
  FAVORITE_STAR_LOCAL,
  LOGO_DECAL_Z_OFFSET_PX,
  MATERIAL_KINDS,
  QTY_CHIP_FONT_PX,
  QTY_CHIP_LOCAL,
  QTY_CHIP_SIZE,
  SEEDED_MATERIAL_NAMES,
  SEEDED_MATERIAL_TYPES,
  SHELF_BAY_PITCH,
  SHELF_BAY_SIZE,
  SHELF_COSTS,
  SHELF_DECOR_BAY,
  SHELF_GRID_COLS,
  SHELF_GRID_ROWS,
  SHELF_GROOVE_GRID,
  SLOTS_PER_SECTION,
  STANDARD_FUNCTIONAL_BAYS,
  bankBayPosition,
  bankBayWorldOffset,
  containerDecalPlacement,
  containerSpec,
  containerType,
  defaultShelfCost,
  groovePosition,
  isContainerType,
  isMaterialKind,
  isOverfullSlot,
  logoDecalOffsetZ,
  logoDecalPlacement,
  normalizeMaterialName,
  normalizeSpriteRect,
  ownedSectionCount,
  planShelfBays,
  qtyChipLabel,
  sectionOfSlot,
  sectionSlotOf,
  sectionSlots,
  seededTypeForName,
  slotCell,
  slotIndexAt,
  slotPosition,
  toContainerType,
} from "./container"

const close = (actual: number, expected: number) =>
  expect(actual).toBeCloseTo(expected, 10)

describe("containerType (C27)", () => {
  it("lets a valid material_type win over the seeded name map", () => {
    expect(containerType({ material_type: "gas" }, "water")).toBe("gas")
    expect(containerType({ material_type: "solid" }, "warm_air")).toBe("solid")
    expect(containerType({ material_type: "liquid" }, "dirt")).toBe("liquid")
    expect(containerType("liquid", "warm_air")).toBe("liquid")
  })

  it("falls back to the seeded name map for empty/invalid material_type", () => {
    expect(containerType({ material_type: "" }, "water")).toBe("liquid")
    expect(containerType({ material_type: "" }, "warm_air")).toBe("gas")
    expect(containerType({ material_type: "plasma" }, "dirt")).toBe("solid")
    expect(containerType({ material_type: null }, "Water")).toBe("liquid")
    expect(containerType({}, "Warm Air")).toBe("gas")
    expect(containerType(undefined, "weed-seed")).toBe("solid")
    expect(containerType(null, "  Dried  Weed ")).toBe("solid")
  })

  it("uses meta.material_name when no explicit name is passed", () => {
    expect(
      containerType({ material_type: "", material_name: "Warm Air" })
    ).toBe("gas")
    expect(containerType({ material_name: "water" })).toBe("liquid")
    // Explicit name wins over the embedded one.
    expect(containerType({ material_name: "water" }, "dirt")).toBe("solid")
  })

  it("returns unknown for anything unresolved", () => {
    expect(containerType({ material_type: "" }, "mystery_brew")).toBe("unknown")
    expect(containerType({ material_type: "" })).toBe("unknown")
    expect(containerType(undefined)).toBe("unknown")
    expect(containerType(null, null)).toBe("unknown")
    expect(containerType("water")).toBe("unknown")
    expect(containerType({ material_type: "unknown" }, "water")).toBe("liquid")
  })

  it("pins the seeded map: water=liquid, warm_air=gas, other 7=solid", () => {
    expect(SEEDED_MATERIAL_NAMES).toHaveLength(9)
    expect(SEEDED_MATERIAL_TYPES.water).toBe("liquid")
    expect(SEEDED_MATERIAL_TYPES.warm_air).toBe("gas")
    const solids = SEEDED_MATERIAL_NAMES.filter(
      (name) => SEEDED_MATERIAL_TYPES[name] === "solid"
    )
    expect(solids).toEqual([
      "dirt",
      "weed_seed",
      "paper",
      "planted_weed",
      "weed",
      "dried_weed",
      "weed_cigarette",
    ])
    for (const name of SEEDED_MATERIAL_NAMES) {
      expect(seededTypeForName(name)).toBe(SEEDED_MATERIAL_TYPES[name])
      expect(containerType({ material_type: "" }, name)).toBe(
        SEEDED_MATERIAL_TYPES[name]
      )
    }
  })

  it("normalizes names and rejects non-strings", () => {
    expect(normalizeMaterialName("  Warm   Air ")).toBe("warm_air")
    expect(normalizeMaterialName("weed-seed")).toBe("weed_seed")
    expect(normalizeMaterialName("__water__")).toBe("water")
    expect(normalizeMaterialName(null)).toBe("")
    expect(normalizeMaterialName(42)).toBe("")
    expect(seededTypeForName("warm_air_")).toBe("gas")
    expect(seededTypeForName("constructor")).toBe("unknown")
    expect(seededTypeForName("__proto__")).toBe("unknown")
  })

  it("exposes simple type guards", () => {
    expect(MATERIAL_KINDS).toEqual(["solid", "gas", "liquid"])
    expect(CONTAINER_TYPES).toEqual(["solid", "gas", "liquid", "unknown"])
    expect(isMaterialKind("solid")).toBe(true)
    expect(isMaterialKind("unknown")).toBe(false)
    expect(isMaterialKind("")).toBe(false)
    expect(isContainerType("unknown")).toBe(true)
    expect(isContainerType("Solid")).toBe(false)
    expect(toContainerType("gas")).toBe("gas")
    expect(toContainerType("plasma")).toBe("unknown")
    expect(toContainerType(null)).toBe("unknown")
  })
})

describe("container specs, labels & manifest asset ids", () => {
  it("maps each type to its 32×32 P0 sprite asset id and manifest key", () => {
    expect(CONTAINER_SPRITE_SIZE).toBe(32)
    expect(CONTAINER_ASSET_IDS).toEqual({
      solid: "containerSolidBowl",
      gas: "containerGasBottle",
      liquid: "containerLiquidBottle",
      unknown: "containerEmpty",
    })
    expect(ASSETS.containerSolidBowl).toBe(
      "game/v1/sprites/containers/container-solid-bowl.png"
    )
    expect(CONTAINER_ASSET_IDS.solid).toBe("containerSolidBowl")
    expect(CONTAINER_ASSET_IDS.gas).toBe("containerGasBottle")
    expect(CONTAINER_ASSET_IDS.liquid).toBe("containerLiquidBottle")
    expect(CONTAINER_ASSET_IDS.unknown).toBe("containerEmpty")
    for (const type of CONTAINER_TYPES) {
      const spec = CONTAINER_SPECS[type]
      expect(spec.type).toBe(type)
      expect(spec.assetKey).toBe(ASSETS[spec.assetId])
      expect(spec.spriteSize).toBe(32)
      expect(spec.assetKey.startsWith("game/v1/sprites/containers/")).toBe(true)
    }
  })

  it("pins labels and accents", () => {
    expect(CONTAINER_LABELS).toEqual({
      solid: "Solid",
      gas: "Gas",
      liquid: "Liquid",
      unknown: "Unknown",
    })
    expect(CONTAINER_ACCENTS).toEqual({
      solid: "#A97142",
      gas: "#9FE3FF",
      liquid: "#38B6FF",
      unknown: "#F2DFB8",
    })
  })

  it("pins the logo rects from AM §2.7 / HVR §3", () => {
    expect(CONTAINER_LOGO_RECTS).toEqual({
      solid: { x: 11, y: 14, width: 10, height: 10 },
      gas: { x: 11, y: 15, width: 10, height: 10 },
      liquid: { x: 11, y: 15, width: 10, height: 10 },
      unknown: { x: 11, y: 15, width: 10, height: 10 },
    })
    // Every rect stays inside the 32×32 sprite.
    for (const type of CONTAINER_TYPES) {
      const r = CONTAINER_SPECS[type].logoRect
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.width).toBeLessThanOrEqual(32)
      expect(r.y + r.height).toBeLessThanOrEqual(32)
      expect(r.width).toBe(10)
      expect(r.height).toBe(10)
    }
  })

  it("normalizes rects to 0..1 of the sprite (top-left origin)", () => {
    expect(normalizeSpriteRect(CONTAINER_LOGO_RECTS.solid)).toEqual({
      x: 11 / 32,
      y: 14 / 32,
      width: 10 / 32,
      height: 10 / 32,
    })
    expect(containerSpec("gas").logoRectNormalized).toEqual({
      x: 0.34375,
      y: 0.46875,
      width: 0.3125,
      height: 0.3125,
    })
    expect(containerSpec("liquid").logoRectNormalized).toEqual(
      containerSpec("gas").logoRectNormalized
    )
    expect(normalizeSpriteRect({ x: 1, y: 2, width: 3, height: 4 }, 8)).toEqual({
      x: 0.125,
      y: 0.25,
      width: 0.375,
      height: 0.5,
    })
  })

  it("containerSpec falls back to unknown for invalid types", () => {
    expect(containerSpec("solid").assetId).toBe("containerSolidBowl")
    expect(containerSpec("plasma").type).toBe("unknown")
    expect(containerSpec(null).assetId).toBe("containerEmpty")
    expect(containerSpec("unknown").label).toBe("Unknown")
  })
})

describe("logo decal placement", () => {
  it("pins solid placement on the default 0.42 container", () => {
    const p = logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, CONTAINER_BASE_SIZE)
    close(p.x, 0)
    close(p.y, -0.039375)
    close(p.width, 0.13125)
    close(p.height, 0.13125)
  })

  it("pins gas/liquid/empty placement (logo row 15) at 0.42 and at unit size", () => {
    const p = containerDecalPlacement("gas", 0.42)
    close(p.x, 0)
    close(p.y, -0.0525)
    close(p.width, 0.13125)
    close(p.height, 0.13125)
    expect(containerDecalPlacement("liquid", 0.42)).toEqual(p)
    expect(containerDecalPlacement("unknown", 0.42)).toEqual(p)

    const unit = logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, 1)
    close(unit.x, 0)
    close(unit.y, -0.09375)
    close(unit.width, 0.3125)
    close(unit.height, 0.3125)
  })

  it("keeps 1 logo texel = 1 sprite texel (10/32 of the container size)", () => {
    for (const type of CONTAINER_TYPES) {
      for (const size of [0.3, 0.42, 0.8, 1.6]) {
        const p = containerDecalPlacement(type, size)
        close(p.width, (size * 10) / 32)
        close(p.height, (size * 10) / 32)
        // Inside the container plane bounds.
        expect(Math.abs(p.x) + p.width / 2).toBeLessThanOrEqual(size / 2)
        expect(Math.abs(p.y) + p.height / 2).toBeLessThanOrEqual(size / 2)
      }
    }
  })

  it("is unaffected by invalid container sizes (falls back to base size)", () => {
    expect(logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, 0)).toEqual(
      logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, CONTAINER_BASE_SIZE)
    )
    expect(logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, Number.NaN)).toEqual(
      logoDecalPlacement(CONTAINER_LOGO_RECTS.solid, CONTAINER_BASE_SIZE)
    )
  })

  it("lifts the decal 0.25 sprite texels in front of the container plane", () => {
    expect(LOGO_DECAL_Z_OFFSET_PX).toBe(0.25)
    close(logoDecalOffsetZ(0.42), 0.00328125)
    close(logoDecalOffsetZ(32), 0.25)
    close(logoDecalOffsetZ(1), 0.0078125)
    expect(logoDecalOffsetZ(0)).toBe(logoDecalOffsetZ(CONTAINER_BASE_SIZE))
    expect(logoDecalOffsetZ(Number.NaN)).toBe(logoDecalOffsetZ(CONTAINER_BASE_SIZE))
  })
})

describe("slot layout (C20: 10 grooves, 2 rows × 5)", () => {
  it("pins section constants", () => {
    expect(SLOTS_PER_SECTION).toBe(10)
    expect(SHELF_GRID_COLS).toBe(5)
    expect(SHELF_GRID_ROWS).toBe(2)
    expect(STANDARD_FUNCTIONAL_BAYS).toBe(4)
    expect(SHELF_COSTS).toEqual([0, 300, 600, 1200])
    expect(defaultShelfCost(1)).toBe(0)
    expect(defaultShelfCost(2)).toBe(300)
    expect(defaultShelfCost(3)).toBe(600)
    expect(defaultShelfCost(4)).toBe(1200)
    expect(defaultShelfCost(5)).toBeNull()
    expect(defaultShelfCost(0)).toBeNull()
    expect(defaultShelfCost(1.5)).toBeNull()
  })

  it("maps slot_index → section / in-section index", () => {
    const table: Array<[number, number, number]> = [
      [1, 1, 1],
      [10, 1, 10],
      [11, 2, 1],
      [20, 2, 10],
      [21, 3, 1],
      [30, 3, 10],
      [31, 4, 1],
      [40, 4, 10],
      [47, 5, 7],
    ]
    for (const [slot, section, inSection] of table) {
      expect(sectionOfSlot(slot)).toBe(section)
      expect(sectionSlotOf(slot)).toBe(inSection)
    }
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sectionOfSlot(bad)).toBeNull()
      expect(sectionSlotOf(bad)).toBeNull()
      expect(slotCell(bad)).toBeNull()
      expect(slotPosition(bad)).toBeNull()
    }
  })

  it("pins slotCell row/col for the 2×5 grid (row 0 = top)", () => {
    expect(slotCell(1)).toEqual({
      section: 1,
      indexInSection: 1,
      row: 0,
      col: 0,
      slotIndex: 1,
    })
    expect(slotCell(5)).toMatchObject({ row: 0, col: 4 })
    expect(slotCell(6)).toMatchObject({ row: 1, col: 0 })
    expect(slotCell(10)).toMatchObject({ row: 1, col: 4 })
    expect(slotCell(11)).toMatchObject({
      section: 2,
      indexInSection: 1,
      row: 0,
      col: 0,
    })
    expect(slotCell(37)).toMatchObject({
      section: 4,
      indexInSection: 7,
      row: 1,
      col: 1,
      slotIndex: 37,
    })
  })

  it("slotIndexAt is the inverse of slotCell for 1..60", () => {
    for (let slotIndex = 1; slotIndex <= 60; slotIndex++) {
      const cell = slotCell(slotIndex)
      expect(cell).not.toBeNull()
      if (!cell) continue
      expect(slotIndexAt(cell.section, cell.row, cell.col)).toBe(slotIndex)
    }
    expect(slotIndexAt(0, 0, 0)).toBeNull()
    expect(slotIndexAt(1, 2, 0)).toBeNull()
    expect(slotIndexAt(1, 0, 5)).toBeNull()
    expect(slotIndexAt(1, 0.5, 0)).toBeNull()
  })

  it("pins groove positions in bay-local space (+Y up, row 0 on top)", () => {
    expect(SHELF_GROOVE_GRID).toMatchObject({
      cols: 5,
      rows: 2,
      pitchX: 0.45,
      pitchY: 0.62,
    })
    const first = groovePosition(1)!
    close(first.x, -0.9)
    close(first.y, 0.31)
    const fifth = groovePosition(5)!
    close(fifth.x, 0.9)
    close(fifth.y, 0.31)
    const sixth = groovePosition(6)!
    close(sixth.x, -0.9)
    close(sixth.y, -0.31)
    const tenth = groovePosition(10)!
    close(tenth.x, 0.9)
    close(tenth.y, -0.31)
    expect(groovePosition(0)).toBeNull()
    expect(groovePosition(11)).toBeNull()
    expect(groovePosition(2.5)).toBeNull()
  })

  it("places containers at their physical slot_index position", () => {
    const p11 = slotPosition(11)!
    expect(p11.cell.section).toBe(2)
    close(p11.x, -0.9)
    close(p11.y, 0.31)
    const p37 = slotPosition(37)!
    expect(p37.cell.section).toBe(4)
    close(p37.x, -0.45)
    close(p37.y, -0.31)
    // Every groove stays inside the bay frame.
    for (let i = 1; i <= 10; i++) {
      const g = groovePosition(i)!
      expect(Math.abs(g.x) + CONTAINER_BASE_SIZE / 2).toBeLessThanOrEqual(
        SHELF_BAY_SIZE.width / 2
      )
      expect(Math.abs(g.y) + CONTAINER_BASE_SIZE / 2).toBeLessThanOrEqual(
        SHELF_BAY_SIZE.height / 2
      )
    }
  })

  it("sectionSlots selects by slot_index, keeps duplicates and sorts ascending", () => {
    const slots = [
      { slot_index: 11, material_id: 2 },
      { slot_index: 3, material_id: 1 },
      { slot_index: 3, material_id: 1 },
      { slot_index: 20, material_id: 5 },
      { slot_index: 21, material_id: 6 },
      { slot_index: 40, material_id: 7 },
      { slot_index: 31, material_id: 8 },
      { slot_index: 10, material_id: 1 },
    ]
    const s1 = sectionSlots(slots, 1)
    expect(s1.map((e) => e.slotIndex)).toEqual([3, 3, 10])
    expect(s1.map((e) => e.indexInSection)).toEqual([3, 3, 10])
    expect(s1[0].item).toBe(slots[1])
    expect(sectionSlots(slots, 2).map((e) => e.slotIndex)).toEqual([11, 20])
    expect(sectionSlots(slots, 3).map((e) => e.indexInSection)).toEqual([1])
    // Shelf 4 = slots 31–40 (in-section groove 1..10, sorted ascending).
    const s4 = sectionSlots(slots, 4)
    expect(s4.map((e) => e.slotIndex)).toEqual([31, 40])
    expect(s4.map((e) => e.indexInSection)).toEqual([1, 10])
    expect(sectionSlots(slots, 5)).toEqual([])
    expect(sectionSlots(slots, 0)).toEqual([])
  })
})

describe("slot qty chip & favorite sticker helpers", () => {
  it("shows nothing for missing, single or invalid quantities", () => {
    expect(QTY_CHIP_SIZE).toEqual({ width: 32, height: 16 })
    expect(QTY_CHIP_FONT_PX).toBe(8)
    expect(qtyChipLabel(undefined)).toBeNull()
    expect(qtyChipLabel(null)).toBeNull()
    expect(qtyChipLabel(1)).toBeNull()
    expect(qtyChipLabel(1, 10)).toBeNull()
    expect(qtyChipLabel(0)).toBeNull()
    expect(qtyChipLabel(-3)).toBeNull()
    expect(qtyChipLabel(Number.NaN)).toBeNull()
  })

  it("shows ×qty for stacks above 1", () => {
    expect(qtyChipLabel(2)).toBe("×2")
    expect(qtyChipLabel(3, 10)).toBe("×3")
    expect(qtyChipLabel(10, 20)).toBe("×10")
  })

  it("shows amount/capacity for overfull legacy slots", () => {
    expect(isOverfullSlot(12, 10)).toBe(true)
    expect(isOverfullSlot(10, 10)).toBe(false)
    expect(isOverfullSlot(5, 10)).toBe(false)
    expect(isOverfullSlot(5, undefined)).toBe(false)
    expect(qtyChipLabel(12, 10)).toBe("12/10")
    expect(qtyChipLabel(25, 20)).toBe("25/20")
    expect(qtyChipLabel(1, 0)).toBeNull()
  })

  it("places the chip bottom-right and the star top-right inside the container", () => {
    expect(QTY_CHIP_LOCAL.x).toBeGreaterThan(0)
    expect(QTY_CHIP_LOCAL.y).toBeLessThan(0)
    expect(FAVORITE_STAR_LOCAL.x).toBeGreaterThan(0)
    expect(FAVORITE_STAR_LOCAL.y).toBeGreaterThan(0)
    expect(QTY_CHIP_LOCAL.width / QTY_CHIP_LOCAL.height).toBeCloseTo(
      QTY_CHIP_SIZE.width / QTY_CHIP_SIZE.height,
      10
    )
  })
})

describe("shelf bank bay layout (C1)", () => {
  it("pins the 2×2 functional bank positions (4 shelves)", () => {
    expect(SHELF_BAY_SIZE).toEqual({ width: 2.4, height: 1.8 })
    expect(SHELF_BAY_PITCH.x).toBeCloseTo(2.52, 10)
    expect(SHELF_BAY_PITCH.y).toBeCloseTo(1.92, 10)
    expect(bankBayPosition(1)).toEqual({ x: -1.26, y: -0.96 }) // S1 bottom-near
    expect(bankBayPosition(2)).toEqual({ x: 1.26, y: -0.96 }) // S2 bottom-far
    expect(bankBayPosition(3)).toEqual({ x: 1.26, y: 0.96 }) // S3 top-far
    expect(bankBayPosition(4)).toEqual({ x: -1.26, y: 0.96 }) // S4 top-near
    // Deprecated "decor" alias maps to functional Shelf 4 (top-near).
    expect(bankBayPosition(SHELF_DECOR_BAY)).toEqual(bankBayPosition(4))
  })

  it("continues legacy sections ≥ 5 in extra columns towards far", () => {
    expect(bankBayPosition(5)).toEqual({ x: 3.78, y: -0.96 })
    expect(bankBayPosition(6)).toEqual({ x: 3.78, y: 0.96 })
    expect(bankBayPosition(7)?.x).toBeCloseTo(6.3, 10)
    expect(bankBayPosition(7)?.y).toBeCloseTo(-0.96, 10)
    expect(bankBayPosition(8)?.x).toBeCloseTo(6.3, 10)
    expect(bankBayPosition(8)?.y).toBeCloseTo(0.96, 10)
    expect(bankBayPosition(0)).toBeNull()
    expect(bankBayPosition(-2)).toBeNull()
    expect(bankBayPosition(2.5)).toBeNull()
  })

  it("converts bay positions to world offsets for the default wall rotation", () => {
    expect(bankBayWorldOffset(1)).toEqual([0, -0.96, 1.26])
    expect(bankBayWorldOffset(2)).toEqual([0, -0.96, -1.26])
    expect(bankBayWorldOffset(3)).toEqual([0, 0.96, -1.26])
    expect(bankBayWorldOffset(4)).toEqual([0, 0.96, 1.26])
    expect(bankBayWorldOffset(SHELF_DECOR_BAY)).toEqual([0, 0.96, 1.26])
    expect(bankBayWorldOffset(99)).not.toBeNull()
    expect(bankBayWorldOffset(0)).toBeNull()
  })
})

describe("ownedSectionCount & planShelfBays (C1)", () => {
  it("derives owned sections from slots_total (authoritative)", () => {
    expect(ownedSectionCount(10)).toBe(1)
    expect(ownedSectionCount(10, 5)).toBe(1)
    expect(ownedSectionCount(11)).toBe(2)
    expect(ownedSectionCount(20)).toBe(2)
    expect(ownedSectionCount(21)).toBe(3)
    expect(ownedSectionCount(30)).toBe(3)
    expect(ownedSectionCount(31)).toBe(4)
    expect(ownedSectionCount(40)).toBe(4)
    expect(ownedSectionCount(0, 2)).toBe(2)
    expect(ownedSectionCount(Number.NaN, 3)).toBe(3)
    expect(ownedSectionCount(0)).toBe(1)
    expect(ownedSectionCount(-5, null)).toBe(1)
  })

  it("fresh account: S1 owned, S2 locked · 300, S3 locked · 600 and S4 locked · 1200 dimmed", () => {
    const plans = planShelfBays({ slotsTotal: 10, nextShelfCost: 300 })
    expect(plans).toEqual([
      {
        section: 1,
        owned: true,
        locked: false,
        interactive: true,
        dimmed: false,
        cost: null,
      },
      {
        section: 2,
        owned: false,
        locked: true,
        interactive: true,
        dimmed: false,
        cost: 300,
      },
      {
        section: 3,
        owned: false,
        locked: true,
        interactive: false,
        dimmed: true,
        cost: 600,
      },
      {
        section: 4,
        owned: false,
        locked: true,
        interactive: false,
        dimmed: true,
        cost: 1200,
      },
    ])
  })

  it("Shelf 2 owned: S3 locked · 600 becomes interactive, S4 locked · 1200 dimmed", () => {
    const plans = planShelfBays({ slotsTotal: 20, nextShelfCost: 600 })
    expect(plans.map((p) => [p.section, p.owned, p.interactive, p.dimmed, p.cost])).toEqual([
      [1, true, true, false, null],
      [2, true, true, false, null],
      [3, false, true, false, 600],
      [4, false, false, true, 1200],
    ])
  })

  it("Shelf 3 owned: S1–S3 owned and S4 locked · 1200 interactive", () => {
    const plans = planShelfBays({ slotsTotal: 30, nextShelfCost: 1200 })
    expect(plans.map((p) => [p.section, p.owned, p.locked, p.interactive, p.dimmed, p.cost])).toEqual([
      [1, true, false, true, false, null],
      [2, true, false, true, false, null],
      [3, true, false, true, false, null],
      [4, false, true, true, false, 1200],
    ])
  })

  it("Shelf 4 owned (40 slots, next null): S1–S4 owned, no locked bay", () => {
    const plans = planShelfBays({ slotsTotal: 40, nextShelfCost: null })
    expect(plans.map((p) => [p.section, p.owned, p.locked, p.interactive, p.dimmed, p.cost])).toEqual([
      [1, true, false, true, false, null],
      [2, true, false, true, false, null],
      [3, true, false, true, false, null],
      [4, true, false, true, false, null],
    ])
  })

  it("server cost is authoritative for the next bay; later bays use reference costs", () => {
    const plans = planShelfBays({ slotsTotal: 10, nextShelfCost: 450 })
    expect(plans.map((p) => p.cost)).toEqual([null, 450, 600, 1200])
    expect(planShelfBays({ slotsTotal: 20, nextShelfCost: 700 })[2].cost).toBe(700)
    expect(planShelfBays({ slotsTotal: 30, nextShelfCost: 1500 })[3].cost).toBe(1500)
  })

  it("fully expanded (next_shelf_cost null): only owned bays, no lock CTA", () => {
    const plans = planShelfBays({ slotsTotal: 30, nextShelfCost: null })
    expect(plans).toHaveLength(3)
    expect(plans.every((p) => p.owned && !p.locked && p.interactive && !p.dimmed)).toBe(true)
    expect(planShelfBays({ slotsTotal: 20, nextShelfCost: null })).toHaveLength(2)
    expect(planShelfBays({ slotsTotal: 10, nextShelfCost: null })).toHaveLength(1)
  })

  it("legacy users > 40 slots get extra owned bays beyond the standard 4", () => {
    const plans = planShelfBays({ slotsTotal: 50, nextShelfCost: null })
    expect(plans.map((p) => p.section)).toEqual([1, 2, 3, 4, 5])
    expect(plans.every((p) => p.owned && p.interactive && p.cost === null)).toBe(true)
    const partial = planShelfBays({ slotsTotal: 45, nextShelfCost: null })
    expect(partial).toHaveLength(5)
    expect(partial[4]).toMatchObject({ section: 5, owned: true, cost: null })
  })

  it("never hardcodes the bay count: a positive server cost adds a locked bay", () => {
    // S4 is the standard next bay when S1–S3 are owned: server price wins.
    const nextStandard = planShelfBays({ slotsTotal: 30, nextShelfCost: 900 })
    expect(nextStandard).toHaveLength(4)
    expect(nextStandard[3]).toEqual({
      section: 4,
      owned: false,
      locked: true,
      interactive: true,
      dimmed: false,
      cost: 900,
    })
    // Beyond the 4 standard bays the server offer appends a 5th locked bay.
    const beyondStandard = planShelfBays({ slotsTotal: 40, nextShelfCost: 2400 })
    expect(beyondStandard).toHaveLength(5)
    expect(beyondStandard[4]).toEqual({
      section: 5,
      owned: false,
      locked: true,
      interactive: true,
      dimmed: false,
      cost: 2400,
    })
  })

  it("without server cost info renders the 4 standard bays with default prices", () => {
    const plans = planShelfBays({ slotsTotal: 10 })
    expect(plans).toHaveLength(4)
    expect(plans.map((p) => p.cost)).toEqual([null, 300, 600, 1200])
    expect(plans[1].interactive).toBe(true)
    expect(plans[2].dimmed).toBe(true)
    expect(plans[3].dimmed).toBe(true)
  })
})
