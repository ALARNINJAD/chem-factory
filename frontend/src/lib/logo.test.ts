import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_LOGO_COLOR,
  ERASER_HEX,
  LOGO_CELLS,
  LOGO_SIZE,
  PALETTE_8,
  PALETTE_NAMES,
  SIGIL_TYPE_ACCENTS,
  SIGIL_UNKNOWN_ACCENT,
  cloneLogoDraft,
  defaultPattern,
  emptyLogoDraft,
  fnv1a32,
  isHexColor,
  isValidLogo,
  isValidLogoGrid,
  logoCellLabel,
  paletteName,
  parseLogoDraft,
  randomLogoDraft,
  randomSeed,
  serializeLogo,
  serializeLogoDraft,
  sigilColors,
  sigilFallbackColors,
  toEditorCells,
  xorshift32,
  type LogoDraft,
  type LogoGrid,
} from "./logo"

const T0 = Date.parse("2026-12-25T10:00:00.000Z")

/** 10×10 grid filled with `cell`. */
function filledGrid(cell = ERASER_HEX): LogoGrid {
  return Array.from({ length: 10 }, () => Array<string>(10).fill(cell))
}

/** Encodes a draft as 10 strings: palette index digit, "." = null. */
function encodeDraft(draft: LogoDraft): string[] {
  return draft.map((row) =>
    row
      .map((cell) => {
        if (cell === null) return "."
        const index = (PALETTE_8 as readonly string[]).indexOf(cell.toLowerCase())
        return index === -1 ? "?" : String(index)
      })
      .join("")
  )
}

/** Encodes a sigil grid as 10 strings: "#" = accent, "." = Night Walnut background. */
function encodeSigil(grid: LogoGrid, accent: string): string[] {
  return grid.map((row, r) => {
    const line = row
      .map((cell) => {
        if (cell === ERASER_HEX) return "."
        expect(cell).toBe(accent)
        return "#"
      })
      .join("")
    expect(line).toHaveLength(10)
    expect(r).toBeLessThan(10)
    return line
  })
}

function expectMirrorSymmetric(grid: (string | null)[][]): void {
  expect(grid).toHaveLength(10)
  for (const row of grid) {
    expect(row).toHaveLength(10)
    for (let col = 0; col < 5; col++) {
      expect(row[col]).toBe(row[9 - col])
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("constants and palette", () => {
  it("pins grid dimensions and the eraser colour", () => {
    expect(LOGO_SIZE).toBe(10)
    expect(LOGO_CELLS).toBe(100)
    expect(ERASER_HEX).toBe("#241a14")
    expect(ERASER_HEX).toMatch(/^#[0-9a-f]{6}$/)
  })

  it("exposes the 8 editor swatches in palette-index order (lowercase hex)", () => {
    expect(PALETTE_8).toEqual([
      "#fff6e5",
      "#f2b33d",
      "#e08a2c",
      "#e05a7a",
      "#7db85c",
      "#38b6ff",
      "#a77be0",
      "#2fbfaf",
    ])
    expect(new Set(PALETTE_8).size).toBe(8)
    for (const hex of PALETTE_8) expect(hex).toMatch(/^#[0-9a-f]{6}$/)
  })

  it("names every palette colour per §11.3 (HVR §1)", () => {
    expect(PALETTE_NAMES).toEqual({
      "#fff6e5": "Snow",
      "#f2b33d": "Brass Gold",
      "#e08a2c": "Amber",
      "#e05a7a": "Berry",
      "#7db85c": "Moss Sprout",
      "#38b6ff": "Potion Blue",
      "#a77be0": "Plum",
      "#2fbfaf": "Teal",
    })
    expect(Object.keys(PALETTE_NAMES)).toHaveLength(8)
  })

  it("defaults the brush to Potion Blue", () => {
    expect(DEFAULT_LOGO_COLOR).toBe("#38b6ff")
    expect(PALETTE_8).toContain(DEFAULT_LOGO_COLOR)
    expect(PALETTE_NAMES[DEFAULT_LOGO_COLOR]).toBe("Potion Blue")
  })

  it("pins the sigil type accents and the neutral unknown accent", () => {
    expect(SIGIL_TYPE_ACCENTS).toEqual({
      solid: "#a97142",
      gas: "#9fe3ff",
      liquid: "#38b6ff",
    })
    expect(SIGIL_UNKNOWN_ACCENT).toBe("#f2dfb8")
  })
})

describe("isHexColor", () => {
  it.each(["#000000", "#ffffff", "#38b6ff", "#38B6FF", "#AbCdEf", "#241a14", "#F2B33D"])(
    "accepts %s",
    (value) => {
      expect(isHexColor(value)).toBe(true)
    }
  )

  it.each([
    "#12345",
    "#1234567",
    "#12345g",
    "#GGGGGG",
    "38b6ff",
    "#38b6f",
    "#",
    "",
    "red",
    " #38b6ff",
    "#38b6ff ",
    "#38b6f ",
    "rgb(0,0,0)",
  ])("rejects %j", (value) => {
    expect(isHexColor(value)).toBe(false)
  })

  it("rejects non-string values", () => {
    for (const value of [null, undefined, 123, 0x38b6ff, {}, ["#38b6ff"], true]) {
      expect(isHexColor(value)).toBe(false)
    }
  })
})

describe("isValidLogoGrid", () => {
  it("is also exported as isValidLogo (design name)", () => {
    expect(isValidLogo).toBe(isValidLogoGrid)
  })

  it("accepts a canonical 10×10 lowercase hex grid", () => {
    expect(isValidLogoGrid(filledGrid())).toBe(true)
    expect(isValidLogoGrid(filledGrid("#38b6ff"))).toBe(true)
  })

  it("accepts uppercase and mixed-case hex (normalised on parse)", () => {
    expect(isValidLogoGrid(filledGrid("#38B6FF"))).toBe(true)
    const mixed = filledGrid()
    mixed[3][4] = "#AbCdEf"
    mixed[9][9] = "#241A14"
    expect(isValidLogoGrid(mixed)).toBe(true)
  })

  it("rejects wrong row counts (9 and 11 rows)", () => {
    expect(isValidLogoGrid(filledGrid().slice(0, 9))).toBe(false)
    expect(isValidLogoGrid([...filledGrid(), Array<string>(10).fill(ERASER_HEX)])).toBe(false)
    expect(isValidLogoGrid([])).toBe(false)
  })

  it("rejects rows with the wrong column count (9 and 11 columns)", () => {
    const shortRow = filledGrid()
    shortRow[4] = shortRow[4].slice(0, 9)
    expect(isValidLogoGrid(shortRow)).toBe(false)

    const longRow = filledGrid()
    longRow[0] = [...longRow[0], ERASER_HEX]
    expect(isValidLogoGrid(longRow)).toBe(false)

    const firstRowShort = filledGrid()
    firstRowShort[0] = firstRowShort[0].slice(0, 9)
    expect(isValidLogoGrid(firstRowShort)).toBe(false)
  })

  it("rejects a single malformed or missing cell", () => {
    for (const bad of ["#12345", "red", "", null, undefined, 12, "#GGGGGG", " #38b6ff"]) {
      const grid = filledGrid()
      grid[5][7] = bad as unknown as string
      expect(isValidLogoGrid(grid)).toBe(false)
    }
    const sparse = filledGrid()
    delete sparse[2][3]
    expect(isValidLogoGrid(sparse)).toBe(false)
  })

  it("rejects rows that are not arrays of cells", () => {
    const stringRow = filledGrid()
    stringRow[1] = "#241a14".repeat(10).split("") as unknown as string[]
    // A 10-element array of single characters is technically a string[] — but cells are invalid hex.
    expect(isValidLogoGrid(stringRow)).toBe(false)

    const nullRow = filledGrid()
    nullRow[2] = null as unknown as string[]
    expect(isValidLogoGrid(nullRow)).toBe(false)

    const nonArrayGrid = Array.from({ length: 10 }, () => "#241a14") as unknown as string[][]
    expect(isValidLogoGrid(nonArrayGrid)).toBe(false)
  })

  it("rejects non-grid values", () => {
    for (const value of [null, undefined, "", "grid", 42, {}, { logo: filledGrid() }, true]) {
      expect(isValidLogoGrid(value)).toBe(false)
    }
  })
})

describe("emptyLogoDraft / cloneLogoDraft", () => {
  it("returns a 10×10 draft of null cells", () => {
    const draft = emptyLogoDraft()
    expect(draft).toHaveLength(10)
    for (const row of draft) {
      expect(row).toHaveLength(10)
      expect(row.every((cell) => cell === null)).toBe(true)
    }
  })

  it("returns fresh rows and grids every call", () => {
    const a = emptyLogoDraft()
    const b = emptyLogoDraft()
    expect(a).not.toBe(b)
    expect(a[0]).not.toBe(a[1])
    expect(a[0]).not.toBe(b[0])
    a[0][0] = "#38b6ff"
    expect(b[0][0]).toBeNull()
    expect(a[1][0]).toBeNull()
  })

  it("cloneLogoDraft deep-copies cells and rows without normalising values", () => {
    const original = emptyLogoDraft()
    original[0][0] = "#38b6ff"
    original[0][9] = "#38b6ff"
    original[4][4] = "#AbCdEf" // raw uppercase hex is preserved by clone
    original[9][9] = "#241a14"

    const clone = cloneLogoDraft(original)
    expect(clone).toEqual(original)
    expect(clone).not.toBe(original)
    for (let row = 0; row < 10; row++) expect(clone[row]).not.toBe(original[row])

    clone[0][0] = null
    clone[4][4] = "#000000"
    expect(original[0][0]).toBe("#38b6ff")
    expect(original[4][4]).toBe("#AbCdEf")
  })

  it("clones an empty draft", () => {
    const clone = cloneLogoDraft(emptyLogoDraft())
    expect(clone).toEqual(emptyLogoDraft())
  })
})

describe("serializeLogoDraft", () => {
  it("is also exported as serializeLogo", () => {
    expect(serializeLogo).toBe(serializeLogoDraft)
  })

  it("maps an empty draft (all null) to 10×10 #241a14", () => {
    const grid = serializeLogoDraft(emptyLogoDraft())
    expect(grid).toEqual(filledGrid("#241a14"))
    expect(grid).toHaveLength(10)
    expect(grid.every((row) => row.length === 10)).toBe(true)
    expect(isValidLogoGrid(grid)).toBe(true)
  })

  it("maps null cells to #241a14 and keeps palette/custom hex cells", () => {
    const draft = emptyLogoDraft()
    draft[0][0] = "#38b6ff"
    draft[0][1] = "#f2b33d"
    draft[5][5] = "#123456" // custom colour survives
    draft[9][9] = "#ffffff"
    const grid = serializeLogoDraft(draft)
    expect(grid[0][0]).toBe("#38b6ff")
    expect(grid[0][1]).toBe("#f2b33d")
    expect(grid[0][2]).toBe("#241a14")
    expect(grid[5][5]).toBe("#123456")
    expect(grid[9][9]).toBe("#ffffff")
    expect(grid[5][4]).toBe("#241a14")
    expect(isValidLogoGrid(grid)).toBe(true)
  })

  it("lowercases uppercase hex cells", () => {
    const draft = emptyLogoDraft()
    draft[1][2] = "#38B6FF"
    draft[3][4] = "#AbCdEf"
    draft[7][8] = "#241A14"
    const grid = serializeLogoDraft(draft)
    expect(grid[1][2]).toBe("#38b6ff")
    expect(grid[3][4]).toBe("#abcdef")
    expect(grid[7][8]).toBe("#241a14")
  })

  it("replaces malformed or non-string cells with the eraser colour", () => {
    const draft = emptyLogoDraft()
    draft[0][0] = "#12345" as string
    draft[0][1] = "red" as string
    draft[0][2] = "" as string
    draft[0][3] = " #38b6ff" as string
    draft[0][4] = "#38b6ff " as string
    draft[0][5] = undefined as unknown as string
    draft[0][6] = 123 as unknown as string
    draft[0][7] = "#GGGGGG" as string
    draft[0][8] = "#38b6ff"
    const grid = serializeLogoDraft(draft)
    expect(grid[0]).toEqual([
      "#241a14",
      "#241a14",
      "#241a14",
      "#241a14",
      "#241a14",
      "#241a14",
      "#241a14",
      "#241a14",
      "#38b6ff",
      "#241a14",
    ])
    expect(isValidLogoGrid(grid)).toBe(true)
  })

  it("pads a 9-row draft to 10×10 (missing row becomes eraser cells)", () => {
    const draft = emptyLogoDraft().slice(0, 9)
    draft[0][0] = "#38b6ff"
    const grid = serializeLogoDraft(draft)
    expect(grid).toHaveLength(10)
    expect(grid[0][0]).toBe("#38b6ff")
    expect(grid[9]).toEqual(Array<string>(10).fill("#241a14"))
    expect(isValidLogoGrid(grid)).toBe(true)
  })

  it("drops rows and columns past the tenth (11 rows / 11+ columns)", () => {
    const wide = emptyLogoDraft().map((row, r) => [
      ...row.map((_, c) => (c === 0 && r === 0 ? "#38b6ff" : null)),
      "#ffffff",
    ])
    const draft = [...wide, Array(11).fill("#abcdef")] as LogoDraft
    expect(draft).toHaveLength(11)
    expect(draft[0]).toHaveLength(11)

    const grid = serializeLogoDraft(draft)
    expect(grid).toHaveLength(10)
    for (const row of grid) expect(row).toHaveLength(10)
    expect(grid[0][0]).toBe("#38b6ff")
    // The 11th column (#ffffff) was dropped everywhere.
    expect(grid[0][9]).toBe("#241a14")
    expect(grid[9][0]).toBe("#241a14")
  })

  it("pads short rows to 10 cells and truncates long rows", () => {
    const draft = emptyLogoDraft() as unknown as unknown[][]
    draft[2] = ["#38b6ff", "#f2b33d"] // 2 cells
    draft[3] = Array.from({ length: 14 }, (_, i) => (i === 9 ? "#38b6ff" : `#00000${i % 10}`))
    const grid = serializeLogoDraft(draft as LogoDraft)
    expect(grid[2]).toEqual([
      "#38b6ff",
      "#f2b33d",
      ...Array<string>(8).fill("#241a14"),
    ])
    expect(grid[3]).toHaveLength(10)
    expect(grid[3][0]).toBe("#000000")
    expect(grid[3][9]).toBe("#38b6ff")
    expect(isValidLogoGrid(grid)).toBe(true)
  })

  it("treats non-array rows and a non-array draft as erased", () => {
    const draft = emptyLogoDraft() as unknown as unknown[]
    draft[4] = "#38b6ff" // a string row is not an array of cells
    draft[5] = null
    const grid = serializeLogoDraft(draft as LogoDraft)
    expect(grid[4]).toEqual(Array<string>(10).fill("#241a14"))
    expect(grid[5]).toEqual(Array<string>(10).fill("#241a14"))
    expect(isValidLogoGrid(grid)).toBe(true)

    expect(() => serializeLogoDraft(null as unknown as LogoDraft)).not.toThrow()
    expect(serializeLogoDraft(null as unknown as LogoDraft)).toEqual(filledGrid("#241a14"))
  })

  it("does not mutate the input draft", () => {
    const draft = emptyLogoDraft()
    draft[0][0] = "#38B6FF"
    const snapshot = cloneLogoDraft(draft)
    serializeLogoDraft(draft)
    expect(draft).toEqual(snapshot)
  })

  it("round-trips with parseLogoDraft and always produces a valid grid", () => {
    const grid = serializeLogoDraft(defaultPattern("mix-1"))
    expect(isValidLogoGrid(grid)).toBe(true)
    const parsed = parseLogoDraft(grid)
    expect(parsed).not.toBeNull()
    expect(serializeLogoDraft(parsed!)).toEqual(grid)
    // Every cell is lowercase hex; erased cells are #241a14.
    for (const row of grid) for (const cell of row) expect(cell).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe("parseLogoDraft / toEditorCells", () => {
  it("lowercases a valid grid and returns fresh rows", () => {
    const logo = filledGrid("#38B6FF")
    logo[0][0] = "#F2B33D"
    logo[4][5] = "#AbCdEf"
    const parsed = parseLogoDraft(logo)
    expect(parsed).not.toBeNull()
    expect(parsed).toHaveLength(10)
    expect(parsed![0][0]).toBe("#f2b33d")
    expect(parsed![0][1]).toBe("#38b6ff")
    expect(parsed![4][5]).toBe("#abcdef")
    expect(parsed).not.toBe(logo)
    for (let row = 0; row < 10; row++) expect(parsed![row]).not.toBe(logo[row])

    parsed![0][0] = null
    expect(logo[0][0]).toBe("#F2B33D")
  })

  it("keeps raw hex on load: #241a14 stays a cell and palette hexes are not mapped to names", () => {
    const logo = filledGrid("#241A14")
    logo[2][3] = "#F2B33D"
    const parsed = parseLogoDraft(logo)
    expect(parsed![2][3]).toBe("#f2b33d")
    expect(parsed![0][0]).toBe("#241a14")
    expect(parsed!.flat().every((cell) => typeof cell === "string")).toBe(true)
  })

  it("returns null for null, undefined and malformed logos (fallback signal)", () => {
    expect(parseLogoDraft(null)).toBeNull()
    expect(parseLogoDraft(undefined)).toBeNull()
    expect(parseLogoDraft("logo")).toBeNull()
    expect(parseLogoDraft(42)).toBeNull()
    expect(parseLogoDraft({})).toBeNull()
    expect(parseLogoDraft([])).toBeNull()
    expect(parseLogoDraft(filledGrid().slice(0, 9))).toBeNull()
    expect(parseLogoDraft([...filledGrid(), Array(10).fill(ERASER_HEX)])).toBeNull()

    const shortRow = filledGrid()
    shortRow[6] = shortRow[6].slice(0, 9)
    expect(parseLogoDraft(shortRow)).toBeNull()

    const wideRow = filledGrid()
    wideRow[6] = [...wideRow[6], ERASER_HEX]
    expect(parseLogoDraft(wideRow)).toBeNull()

    const badCell = filledGrid()
    badCell[8][2] = "#12345"
    expect(parseLogoDraft(badCell)).toBeNull()

    const nullCell = filledGrid() as unknown[][]
    nullCell[1][1] = null
    expect(parseLogoDraft(nullCell)).toBeNull()

    const numberCell = filledGrid() as unknown[][]
    numberCell[1][1] = 0x241a14
    expect(parseLogoDraft(numberCell)).toBeNull()
  })

  it("toEditorCells lowercases valid logos and falls back to an empty draft otherwise", () => {
    const logo = filledGrid("#38B6FF")
    expect(toEditorCells(logo)).toEqual(parseLogoDraft(logo))

    const fromNull = toEditorCells(null)
    expect(fromNull).toEqual(emptyLogoDraft())
    expect(fromNull).not.toBe(emptyLogoDraft())

    expect(toEditorCells(undefined)).toEqual(emptyLogoDraft())
    expect(toEditorCells("broken")).toEqual(emptyLogoDraft())
    expect(toEditorCells(filledGrid().slice(0, 9))).toEqual(emptyLogoDraft())
    expect(toEditorCells(logo)[0][0]).toBe("#38b6ff")
  })

  it("supports the render contract parseLogoDraft(logo) ?? sigilColors(...) — never blank", () => {
    const fallback = parseLogoDraft(null) ?? sigilColors(42, "solid")
    expect(isValidLogoGrid(fallback)).toBe(true)
    expect(fallback.flat().some((cell) => cell === SIGIL_TYPE_ACCENTS.solid)).toBe(true)

    const loaded = parseLogoDraft(filledGrid("#38b6ff"))
    expect(loaded).not.toBeNull()
    expect(loaded![0][0]).toBe("#38b6ff")
  })
})

describe("paletteName / logoCellLabel", () => {
  it("names each palette swatch, case-insensitively", () => {
    expect(paletteName("#fff6e5")).toBe("Snow")
    expect(paletteName("#f2b33d")).toBe("Brass Gold")
    expect(paletteName("#e08a2c")).toBe("Amber")
    expect(paletteName("#e05a7a")).toBe("Berry")
    expect(paletteName("#7db85c")).toBe("Moss Sprout")
    expect(paletteName("#38b6ff")).toBe("Potion Blue")
    expect(paletteName("#a77be0")).toBe("Plum")
    expect(paletteName("#2fbfaf")).toBe("Teal")
    expect(paletteName("#38B6FF")).toBe("Potion Blue")
    expect(paletteName("#F2B33D")).toBe("Brass Gold")
  })

  it("returns null for non-palette hexes and invalid input", () => {
    expect(paletteName("#241a14")).toBeNull()
    expect(paletteName("#123456")).toBeNull()
    expect(paletteName("#ffffff")).toBeNull()
    expect(paletteName("")).toBeNull()
    expect(paletteName("red")).toBeNull()
    expect(paletteName(null as unknown as string)).toBeNull()
    expect(paletteName(undefined as unknown as string)).toBeNull()
  })

  it("labels editor cells: empty, palette name or custom colour", () => {
    expect(logoCellLabel(null)).toBe("empty")
    expect(logoCellLabel(undefined)).toBe("empty")
    expect(logoCellLabel("#38b6ff")).toBe("Potion Blue")
    expect(logoCellLabel("#38B6FF")).toBe("Potion Blue")
    expect(logoCellLabel("#fff6e5")).toBe("Snow")
    expect(logoCellLabel("#123456")).toBe("custom colour")
    expect(logoCellLabel("#241a14")).toBe("custom colour")
    expect(logoCellLabel("not-a-colour")).toBe("custom colour")
  })
})

describe("fnv1a32", () => {
  it("matches the standard FNV-1a 32-bit test vectors (pinned)", () => {
    expect(fnv1a32("")).toBe(2166136261) // 0x811c9dc5
    expect(fnv1a32("a")).toBe(3826002220) // 0xe40c292c
    expect(fnv1a32("b")).toBe(3876335077) // 0xe70c2de5
    expect(fnv1a32("c")).toBe(3859557458) // 0xe60c2c52
    expect(fnv1a32("foobar")).toBe(3214735720) // 0xbf9cf968
  })

  it("pins the seeds used by defaultPattern and sigilColors", () => {
    expect(fnv1a32("mix-1")).toBe(2867237519)
    expect(fnv1a32("mix-7")).toBe(2833682281)
    expect(fnv1a32("mix-12")).toBe(3321429895)
    expect(fnv1a32("mix-42")).toBe(2884373158)
    expect(fnv1a32("water")).toBe(1237752336)
    expect(fnv1a32("1")).toBe(873244444)
    expect(fnv1a32("2")).toBe(923577301)
    expect(fnv1a32("3")).toBe(906799682)
    expect(fnv1a32("42")).toBe(2279835011)
  })

  it("hashes UTF-8 bytes, so non-ASCII input is well defined", () => {
    expect(fnv1a32("é")).toBe(513665217) // 0xc3 0xa9
    expect(fnv1a32("🧪")).toBe(1477923181) // f0 9f a7 aa
  })

  it("returns unsigned 32-bit integers and coerces non-string input", () => {
    for (const input of ["", "a", "mix-42", "water", "🧪🧪🧪", "x".repeat(200)]) {
      const hash = fnv1a32(input)
      expect(Number.isInteger(hash)).toBe(true)
      expect(hash).toBeGreaterThanOrEqual(0)
      expect(hash).toBeLessThanOrEqual(0xffffffff)
    }
    expect(fnv1a32(42 as unknown as string)).toBe(fnv1a32("42"))
    expect(fnv1a32(null as unknown as string)).toBe(fnv1a32("null"))
  })
})

describe("xorshift32", () => {
  it("matches the pinned sequence from state 1", () => {
    let state = 1
    const sequence: number[] = []
    for (let i = 0; i < 6; i++) {
      state = xorshift32(state)
      sequence.push(state)
    }
    expect(sequence).toEqual([270369, 67634689, 2647435461, 307599695, 2398689233, 745495504])
    expect(xorshift32(0x9e3779b9)).toBe(1359758873)
  })

  it("keeps 0 as a fixed point", () => {
    expect(xorshift32(0)).toBe(0)
  })

  it("coerces to unsigned 32-bit state", () => {
    expect(xorshift32(-1)).toBe(xorshift32(0xffffffff))
    expect(xorshift32(0xffffffff)).toBe(253983)
    expect(xorshift32(0x1_0000_0001)).toBe(xorshift32(1))
    expect(xorshift32(Number.NaN)).toBe(0)
    expect(xorshift32(270369)).toBe(67634689)
  })

  it("stays within the unsigned 32-bit range and never repeats immediately for non-zero states", () => {
    let state = 0x12345678
    for (let i = 0; i < 100; i++) {
      const next = xorshift32(state)
      expect(next).toBeGreaterThanOrEqual(0)
      expect(next).toBeLessThanOrEqual(0xffffffff)
      expect(next).not.toBe(state)
      state = next
    }
  })
})

describe("defaultPattern", () => {
  it("pins the initial pattern for mix-1 (pinned vector)", () => {
    expect(encodeDraft(defaultPattern("mix-1"))).toEqual([
      "4670..0764",
      "2...22...2",
      "54.0440.45",
      "7........7",
      ".75744757.",
      ".00....00.",
      "7..7..7..7",
      "25.3443.52",
      "..1.33.1..",
      "3.25..52.3",
    ])
  })

  it("pins the patterns for mix-7, mix-42 and water (pinned vectors)", () => {
    expect(encodeDraft(defaultPattern("mix-7"))).toEqual([
      "4.67..76.4",
      "26..55..62",
      "55......55",
      "7300..0037",
      "..42..24..",
      "...3663...",
      "276.22.672",
      "177....771",
      "..0....0..",
      "5..7777..5",
    ])
    expect(encodeDraft(defaultPattern("mix-42"))).toEqual([
      "2025335202",
      "..........",
      ".76.44.67.",
      "5440..0445",
      "476....674",
      "20......02",
      "3........3",
      "4.05..50.4",
      ".0.3..3.0.",
      "0.66..66.0",
    ])
    expect(encodeDraft(defaultPattern("water"))).toEqual([
      "....33....",
      ".47....74.",
      "6031441306",
      ".21344312.",
      ".10411401.",
      "..6.00.6..",
      "...5225...",
      "203.77.302",
      "4.7.11.7.4",
      ".0.6006.0.",
    ])
  })

  it("counts the filled cells of mix-1 (56 of 100, pinned)", () => {
    const filled = defaultPattern("mix-1")
      .flat()
      .filter((cell) => cell !== null).length
    expect(filled).toBe(56)
  })

  it("is mirror-symmetric (columns 0–4 mirrored to 9–5) for every seed", () => {
    for (const seed of ["mix-1", "mix-2", "mix-3", "mix-42", "water", "seed-0", "", "🧪"]) {
      expectMirrorSymmetric(defaultPattern(seed))
    }
  })

  it("is deterministic and returns fresh objects on each call", () => {
    const a = defaultPattern("mix-9")
    const b = defaultPattern("mix-9")
    expect(a).toEqual(b)
    expect(a).not.toBe(b)
    for (let row = 0; row < 10; row++) expect(a[row]).not.toBe(b[row])

    a[0][0] = "#000000"
    expect(defaultPattern("mix-9")[0][0]).toBe(b[0][0])
  })

  it("treats numeric and string seeds with the same text identically", () => {
    expect(defaultPattern(12)).toEqual(defaultPattern("12"))
    expect(defaultPattern(0)).toEqual(defaultPattern("0"))
  })

  it("uses only palette colours or null cells, and never produces a blank grid", () => {
    for (let i = 0; i < 60; i++) {
      const draft = defaultPattern(`mix-${i}`)
      for (const cell of draft.flat()) {
        if (cell !== null) expect(PALETTE_8).toContain(cell)
      }
      expect(draft.flat().some((cell) => cell !== null)).toBe(true)
    }
  })

  it("fills each mirrored cell pair with probability ≈ 0.55", () => {
    let filled = 0
    let total = 0
    for (let i = 0; i < 200; i++) {
      for (const cell of defaultPattern(`sample-${i}`).flat()) {
        total++
        if (cell !== null) filled++
      }
    }
    const ratio = filled / total
    expect(ratio).toBeGreaterThan(0.47)
    expect(ratio).toBeLessThan(0.63)
  })

  it("serializes to a valid 10×10 grid with nulls mapped to #241a14", () => {
    const draft = defaultPattern("mix-1")
    const grid = serializeLogoDraft(draft)
    expect(isValidLogoGrid(grid)).toBe(true)
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 10; col++) {
        expect(grid[row][col]).toBe(draft[row][col] ?? "#241a14")
      }
    }
  })
})

describe("randomSeed / randomLogoDraft", () => {
  it("uses crypto.getRandomValues when available", () => {
    const getRandomValues = vi.fn((buffer: Uint32Array) => {
      buffer[0] = 12345
      return buffer
    })
    vi.stubGlobal("crypto", { getRandomValues })

    const seed = randomSeed()
    expect(seed).toBe(`rand-${(12345).toString(36)}`)
    expect(seed).toBe("rand-9ix")
    expect(getRandomValues).toHaveBeenCalledTimes(1)
    const arg = getRandomValues.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Uint32Array)
    expect(arg).toHaveLength(1)
  })

  it("falls back to Date + Math.random when crypto is unavailable", () => {
    vi.stubGlobal("crypto", undefined)
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    vi.spyOn(Math, "random").mockReturnValue(0.5)

    const seed = randomSeed()
    // Date.now() = T0, Math.floor(0.5 * 2^32) = 2147483648 = "zik0zk" in base 36.
    expect(seed).toBe(`rand-${T0.toString(36)}-zik0zk`)
    expect(seed.startsWith("rand-")).toBe(true)
  })

  it("falls back to Date + Math.random when getRandomValues throws", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: () => {
        throw new Error("crypto unavailable")
      },
    })
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    vi.spyOn(Math, "random").mockReturnValue(0.25)

    const seed = randomSeed()
    expect(seed).toBe(`rand-${T0.toString(36)}-${Math.floor(0.25 * 0x1_0000_0000).toString(36)}`)
  })

  it("produces distinct seeds across calls", () => {
    const seeds = new Set(Array.from({ length: 5 }, () => randomSeed()))
    expect(seeds.size).toBeGreaterThan(1)
    for (const seed of seeds) {
      expect(typeof seed).toBe("string")
      expect(seed.length).toBeGreaterThan(5)
    }
  })

  it("randomLogoDraft(seed) is exactly defaultPattern(seed)", () => {
    expect(randomLogoDraft("mix-1")).toEqual(defaultPattern("mix-1"))
    expect(randomLogoDraft(42)).toEqual(defaultPattern(42))
    // Falsy seeds are real seeds (only null/undefined mean "pick a fresh one").
    expect(randomLogoDraft(0)).toEqual(defaultPattern(0))
    expect(randomLogoDraft("")).toEqual(defaultPattern(""))
    expect(encodeDraft(randomLogoDraft("mix-1"))).toEqual([
      "4670..0764",
      "2...22...2",
      "54.0440.45",
      "7........7",
      ".75744757.",
      ".00....00.",
      "7..7..7..7",
      "25.3443.52",
      "..1.33.1..",
      "3.25..52.3",
    ])
    expect(randomLogoDraft("mix-1")).not.toEqual(randomLogoDraft("mix-2"))
  })

  it("randomLogoDraft() without a seed uses randomSeed() and is mirror-symmetric", () => {
    const getRandomValues = vi.fn((buffer: Uint32Array) => {
      buffer[0] = 12345
      return buffer
    })
    vi.stubGlobal("crypto", { getRandomValues })

    const draft = randomLogoDraft()
    expect(encodeDraft(draft)).toEqual([
      "233.44.332",
      ".26744762.",
      ".501..105.",
      ".53533535.",
      "3221..1223",
      "3304..4033",
      ".01.66.10.",
      "60.4..4.06",
      "5233..3325",
      "4........4",
    ])
    expect(draft).toEqual(defaultPattern("rand-9ix"))
    expectMirrorSymmetric(draft)
    expect(isValidLogoGrid(serializeLogoDraft(draft))).toBe(true)
  })

  it("randomLogoDraft() asks for fresh randomness on every call", () => {
    let next = 0
    const values = [7, 99, 4242]
    const getRandomValues = vi.fn((buffer: Uint32Array) => {
      buffer[0] = values[next++ % values.length]
      return buffer
    })
    vi.stubGlobal("crypto", { getRandomValues })

    const first = randomLogoDraft()
    const second = randomLogoDraft()
    expect(getRandomValues).toHaveBeenCalledTimes(2)
    expect(first).toEqual(defaultPattern("rand-7"))
    expect(second).toEqual(defaultPattern("rand-2r"))
    expect(first).not.toEqual(second)
  })
})

describe("sigilColors (sigilFallbackColors)", () => {
  it("is also exported as sigilFallbackColors", () => {
    expect(sigilFallbackColors).toBe(sigilColors)
  })

  it("pins the gem template (seed 'water' / 7) in the liquid accent", () => {
    expect(encodeSigil(sigilColors("water", "liquid"), "#38b6ff")).toEqual([
      "..........",
      "....##....",
      "...####...",
      "..######..",
      ".########.",
      ".########.",
      "..######..",
      "...####...",
      "....##....",
      "..........",
    ])
    expect(sigilColors(7, "liquid")).toEqual(sigilColors("water", "liquid"))
  })

  it("pins the ring template (seed 1) in the solid accent", () => {
    const grid = sigilColors(1, "solid")
    expect(encodeSigil(grid, "#a97142")).toEqual([
      "..........",
      "...####...",
      "..######..",
      ".########.",
      ".##....##.",
      ".##....##.",
      ".########.",
      "..######..",
      "...####...",
      "..........",
    ])
    expect(grid[4][1]).toBe("#a97142")
    expect(grid[4][3]).toBe("#241a14")
  })

  it("pins the flask template (seed 2) in the gas accent", () => {
    expect(encodeSigil(sigilColors(2, "gas"), "#9fe3ff")).toEqual([
      "..........",
      "..##..##..",
      "..##..##..",
      ".########.",
      ".#..##..#.",
      ".#..##..#.",
      ".#..##..#.",
      ".########.",
      ".########.",
      "..........",
    ])
  })

  it("pins the spark template (seed 3)", () => {
    expect(encodeSigil(sigilColors(3, "liquid"), "#38b6ff")).toEqual([
      "..........",
      "....##....",
      "....##....",
      "....##....",
      ".########.",
      ".########.",
      "....##....",
      "....##....",
      "....##....",
      "..........",
    ])
  })

  it("pins the shield template (seed 0)", () => {
    expect(encodeSigil(sigilColors(0, "solid"), "#a97142")).toEqual([
      "..........",
      ".########.",
      ".########.",
      ".########.",
      ".########.",
      "..######..",
      "...####...",
      "....##....",
      "..........",
      "..........",
    ])
  })

  it("pins the hourglass template (seed 42)", () => {
    expect(encodeSigil(sigilColors(42, "solid"), "#a97142")).toEqual([
      "..........",
      ".########.",
      ".########.",
      "..##..##..",
      "...#..#...",
      "...#..#...",
      "..##..##..",
      ".########.",
      ".########.",
      "..........",
    ])
  })

  it("produces all 6 distinct templates across representative ids", () => {
    const patterns = [0, 2, 3, 1, 42, 7].map((id) =>
      encodeSigil(sigilColors(id, "liquid"), "#38b6ff").join("/")
    )
    expect(new Set(patterns).size).toBe(6)
  })

  it("tints by material type: solid, gas, liquid, and neutral for unknown/empty types", () => {
    expect(sigilColors(1, "solid")[1][3]).toBe("#a97142")
    expect(sigilColors(1, "gas")[1][3]).toBe("#9fe3ff")
    expect(sigilColors(1, "liquid")[1][3]).toBe("#38b6ff")

    for (const type of ["", null, undefined, "unknown", "plasma", "SOLID"]) {
      const grid = sigilColors(1, type)
      expect(grid[1][3]).toBe(SIGIL_UNKNOWN_ACCENT)
      expect(grid[1][3]).toBe("#f2dfb8")
      expect(isValidLogoGrid(grid)).toBe(true)
    }
  })

  it("returns a valid 10×10 grid using only Night Walnut and the accent", () => {
    for (const type of ["solid", "gas", "liquid", ""]) {
      const accent = sigilColors(1, type)[1][3]
      const grid = sigilColors(1, type)
      expect(isValidLogoGrid(grid)).toBe(true)
      expect(grid).toHaveLength(10)
      for (const row of grid) {
        expect(row).toHaveLength(10)
        for (const cell of row) expect([ERASER_HEX, accent]).toContain(cell)
      }
      // Rows/columns 0 and 9 stay background: every emblem sits inside the box.
      expect(grid[0]).toEqual(Array<string>(10).fill(ERASER_HEX))
      expect(grid[9]).toEqual(Array<string>(10).fill(ERASER_HEX))
      for (const row of grid) {
        expect(row[0]).toBe(ERASER_HEX)
        expect(row[9]).toBe(ERASER_HEX)
      }
    }
  })

  it("is mirror-symmetric for every id and template", () => {
    for (let id = 0; id < 40; id++) {
      const grid = sigilColors(id, "liquid")
      expectMirrorSymmetric(grid)
      // Never blank: the emblem has at least one accent cell.
      expect(grid.flat().some((cell) => cell === "#38b6ff")).toBe(true)
    }
  })

  it("is deterministic, returns fresh grids, and treats numeric and string ids alike", () => {
    const a = sigilColors(42, "solid")
    const b = sigilColors(42, "solid")
    expect(a).toEqual(b)
    expect(a).not.toBe(b)
    for (let row = 0; row < 10; row++) expect(a[row]).not.toBe(b[row])

    a[1][1] = "#000000"
    expect(sigilColors(42, "solid")[1][1]).toBe(b[1][1])

    expect(sigilColors("42", "solid")).toEqual(sigilColors(42, "solid"))
  })

  it("accepts string keys (seeded material names)", () => {
    expect(sigilColors("water", "liquid")).toEqual(sigilColors(7, "liquid"))
    expect(sigilColors("water", "liquid")[4][4]).toBe("#38b6ff")
    expect(isValidLogoGrid(sigilColors("dried_weed", "solid"))).toBe(true)
  })

  it("falls back to the empty key for nullish material ids", () => {
    const expected = sigilColors("", "solid")
    expect(sigilColors(null as unknown as number, "solid")).toEqual(expected)
    expect(sigilColors(undefined as unknown as number, "solid")).toEqual(expected)
    expect([...expected.flat()].some((cell) => cell === "#a97142")).toBe(true)
  })

  it("matches the pinned seed → template mapping (fnv1a32(id) % 6)", () => {
    // Justifies which template each pinned vector above exercises.
    expect(fnv1a32("water") % 6).toBe(0)
    expect(fnv1a32("2") % 6).toBe(1)
    expect(fnv1a32("3") % 6).toBe(2)
    expect(fnv1a32("0") % 6).toBe(3)
    expect(fnv1a32("1") % 6).toBe(4)
    expect(fnv1a32("42") % 6).toBe(5)
  })
})
