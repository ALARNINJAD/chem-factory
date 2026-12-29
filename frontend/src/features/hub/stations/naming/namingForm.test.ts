import { describe, expect, it } from "vitest"
import { ApiError, NetworkError } from "@/api/errors"
import { ERASER_HEX, PALETTE_8, defaultPattern, isValidLogoGrid } from "@/lib/logo"
import type { LogoDraft } from "@/lib/logo"
import { makeMix, makeUnnamedMix } from "@/test/factories"
import {
  MIX_TIME_DEFAULT,
  NAMING_COPY,
  PRICE_DEFAULT,
  PRICE_MAX,
  PRICE_MIN,
  TYPE_DEFAULT,
  buildNewMaterialRequest,
  createInitialNamingForm,
  isMixNamed,
  isNamingDirty,
  mapNamingError,
  mapPickFailure,
  nameError,
  parseWholeNumber,
  priceError,
  priceErrorMessage,
  priceHelperText,
  resolvePriceMax,
  resolveSuggestedPrice,
  runeLength,
  showNameCounter,
  validateNaming,
} from "./namingForm"
import type { NamingForm } from "./namingForm"

function validForm(overrides: Partial<NamingForm> = {}): NamingForm {
  return { ...createInitialNamingForm("501"), name: "Glowmoss Tonic", ...overrides }
}

describe("namingForm defaults and helpers", () => {
  it("starts from UX defaults and the seeded mirror-symmetric pattern for the mix", () => {
    const form = createInitialNamingForm(501)
    expect(form).toMatchObject({
      name: "",
      price: PRICE_DEFAULT,
      mixTime: MIX_TIME_DEFAULT,
      type: TYPE_DEFAULT,
      favorite: false,
    })
    expect(form.type).toBe("liquid")
    expect(form.cells).toEqual(defaultPattern("mix-501"))
    expect(form.cells).toHaveLength(10)
    expect(form.cells.every((row) => row.length === 10)).toBe(true)
  })

  it("seeds the price from the unnamed mix's suggested_price and max_price bounds", () => {
    const form = createInitialNamingForm(501, { suggestedPrice: 100, maxPrice: 120 })
    expect(form.price).toBe("100")
    expect(form).toMatchObject({
      name: "",
      mixTime: MIX_TIME_DEFAULT,
      type: TYPE_DEFAULT,
      favorite: false,
    })
    expect(form.cells).toEqual(defaultPattern("mix-501"))
  })

  it("falls back to 25 without a positive suggestion and never starts above the cap", () => {
    expect(createInitialNamingForm(501, {}).price).toBe("25")
    expect(createInitialNamingForm(501, { maxPrice: 120 }).price).toBe("25")
    for (const suggestedPrice of [0, -5, 1.5, Number.NaN]) {
      expect(createInitialNamingForm(501, { suggestedPrice, maxPrice: 120 }).price, String(suggestedPrice)).toBe("25")
    }
    // Suggested above the cap or cap below the fallback clamps to the cap.
    expect(createInitialNamingForm(501, { suggestedPrice: 500, maxPrice: 120 }).price).toBe("120")
    expect(createInitialNamingForm(501, { maxPrice: 10 }).price).toBe("10")
    expect(createInitialNamingForm(501, { suggestedPrice: 100, maxPrice: 0 }).price).toBe("100")
    expect(resolveSuggestedPrice({ suggestedPrice: 100, maxPrice: 120 })).toBe(100)
    expect(resolveSuggestedPrice({ suggestedPrice: 100 })).toBe(100)
    expect(resolveSuggestedPrice()).toBe(25)
    expect(PRICE_MIN).toBe(1)
  })

  it("resolves the naming cap, error copy and price helper from the bounds", () => {
    expect(resolvePriceMax(120)).toBe(120)
    expect(resolvePriceMax(undefined)).toBe(PRICE_MAX)
    expect(resolvePriceMax(0)).toBe(PRICE_MAX)
    expect(resolvePriceMax(-3)).toBe(PRICE_MAX)
    expect(priceErrorMessage(120)).toBe("Price must be between 1 and 120 coins.")
    expect(priceErrorMessage()).toBe(NAMING_COPY.errors.price)
    expect(priceHelperText({ suggestedPrice: 100, maxPrice: 120 })).toBe(
      "Suggested 100 coins · up to 120 coins for this recipe."
    )
    expect(priceHelperText({ maxPrice: 120 })).toBe("Up to 120 coins for this recipe.")
    expect(priceHelperText()).toBe("Up to 1,000,000 coins for this recipe.")
  })

  it("counts Unicode code points (runes), not UTF-16 units", () => {
    expect(runeLength("Glowmoss")).toBe(8)
    expect(runeLength("🧪✨")).toBe(2)
    expect(runeLength("e\u0301")).toBe(2)
    expect(showNameCounter("a".repeat(39))).toBe(false)
    expect(showNameCounter("a".repeat(40))).toBe(true)
  })

  it("parses only whole non-negative numbers", () => {
    expect(parseWholeNumber("0")).toBe(0)
    expect(parseWholeNumber(" 007 ")).toBe(7)
    expect(parseWholeNumber("1000000")).toBe(1_000_000)
    for (const raw of ["", "  ", "-1", "1.5", "1e6", "abc", "1,000", "+5"]) {
      expect(parseWholeNumber(raw), raw).toBeNull()
    }
  })
})

describe("validateNaming boundaries", () => {
  it("rejects blank and whitespace-only names", () => {
    for (const name of ["", "   ", "\n\t "]) {
      const result = validateNaming(validForm({ name }))
      expect(result.valid).toBe(false)
      expect(result.errors.name).toBe(NAMING_COPY.errors.nameRequired)
      expect(result.firstInvalid).toBe("name")
    }
  })

  it("accepts 50 runes (ASCII, emoji) and rejects 51", () => {
    expect(nameError("a".repeat(50))).toBeNull()
    expect(nameError("🧪".repeat(50))).toBeNull()
    expect(nameError(`${"a".repeat(50)}b`)).toBe(NAMING_COPY.errors.nameTooLong)
    expect(nameError("🧪".repeat(51))).toBe(NAMING_COPY.errors.nameTooLong)
    // Stored/sent as typed: surrounding spaces are kept, not trimmed.
    expect(nameError("  Glowmoss  ")).toBeNull()
    expect(validateNaming(validForm({ name: "  Glowmoss  " })).valid).toBe(true)
  })

  it("validates price as an integer in 1..1,000,000 (0 is invalid)", () => {
    for (const price of ["1", "25", "999999", "1000000"]) {
      expect(validateNaming(validForm({ price })).errors.price, price).toBeUndefined()
    }
    for (const price of ["0", "", " ", "-1", "1000001", "1.5", "1e6", "abc", "+5"]) {
      const result = validateNaming(validForm({ price }))
      expect(result.valid, price).toBe(false)
      expect(result.errors.price, price).toBe(NAMING_COPY.errors.price)
    }
    expect(NAMING_COPY.errors.price).toBe("Price must be between 1 and 1,000,000 coins.")
    expect(priceError("0")).toBe(NAMING_COPY.errors.price)
    expect(validateNaming(validForm({ price: "0" })).firstInvalid).toBe("price")
  })

  it("validates price against the recipe's max_price bounds", () => {
    expect(priceError("1", 120)).toBeNull()
    expect(priceError("120", 120)).toBeNull()
    expect(priceError("0", 120)).toBe("Price must be between 1 and 120 coins.")
    expect(priceError("121", 120)).toBe("Price must be between 1 and 120 coins.")

    const bounds = { maxPrice: 120 }
    expect(validateNaming(validForm({ price: "120" }), bounds).valid).toBe(true)
    for (const price of ["0", "121", "1000000"]) {
      const result = validateNaming(validForm({ price }), bounds)
      expect(result.valid, price).toBe(false)
      expect(result.errors.price, price).toBe("Price must be between 1 and 120 coins.")
    }
    // Invalid/missing bounds keep the 1,000,000 fallback cap.
    expect(priceError("1000000", 0)).toBeNull()
    expect(priceError("121", 0)).toBeNull()
    expect(priceError("121", Number.NaN)).toBeNull()
  })

  it("validates mix time as an integer in 1..3600", () => {
    for (const mixTime of ["1", "30", "3600"]) {
      expect(validateNaming(validForm({ mixTime })).errors.mixTime, mixTime).toBeUndefined()
    }
    for (const mixTime of ["", "0", "-5", "3601", "2.5", "abc"]) {
      const result = validateNaming(validForm({ mixTime }))
      expect(result.valid, mixTime).toBe(false)
      expect(result.errors.mixTime, mixTime).toBe(NAMING_COPY.errors.mixTime)
    }
  })

  it("reports the first invalid field in name → price → mixTime order", () => {
    const allBad = validateNaming(validForm({ name: " ", price: "-1", mixTime: "0" }))
    expect(allBad.firstInvalid).toBe("name")
    expect(Object.keys(allBad.errors).sort()).toEqual(["mixTime", "name", "price"])
    expect(validateNaming(validForm({ price: "-1", mixTime: "0" })).firstInvalid).toBe("price")
    expect(validateNaming(validForm({ mixTime: "0" })).firstInvalid).toBe("mixTime")
    expect(validateNaming(validForm()).firstInvalid).toBeNull()
  })

  it("rejects an unknown material type", () => {
    const result = validateNaming(validForm({ type: "plasma" as NamingForm["type"] }))
    expect(result.valid).toBe(false)
    expect(result.errors.type).toBe(NAMING_COPY.errors.type)
  })
})

describe("buildNewMaterialRequest", () => {
  it("returns null for an invalid form", () => {
    expect(buildNewMaterialRequest(validForm({ name: "  " }), 501)).toBeNull()
    expect(buildNewMaterialRequest(validForm({ price: "0" }), 501)).toBeNull()
    expect(buildNewMaterialRequest(validForm({ price: "1000001" }), 501)).toBeNull()
    expect(buildNewMaterialRequest(validForm({ mixTime: "0" }), 501)).toBeNull()
  })

  it("honours max_price bounds while keeping the same request shape", () => {
    const bounds = { suggestedPrice: 100, maxPrice: 120 }
    expect(buildNewMaterialRequest(validForm({ price: "121" }), 501, bounds)).toBeNull()
    expect(buildNewMaterialRequest(validForm({ price: "0" }), 501, bounds)).toBeNull()
    const request = buildNewMaterialRequest(validForm({ price: "120" }), 501, bounds)
    expect(request).toEqual({
      id: 501,
      name: "Glowmoss Tonic",
      price: 120,
      mix_time: 30,
      type: "liquid",
      logo: expect.any(Array),
      favorite: false,
    })
    expect(Object.keys(request!).sort()).toEqual(
      ["favorite", "id", "logo", "mix_time", "name", "price", "type"]
    )
  })

  it("sends all fields explicitly with the name as typed and a 10×10 hex logo", () => {
    const cells: LogoDraft = Array.from({ length: 10 }, () => Array<string | null>(10).fill(null))
    cells[0][0] = PALETTE_8[3]
    cells[9][9] = "#AbCdEf"
    const request = buildNewMaterialRequest(
      {
        name: "  Glowmoss Tonic  ",
        price: "1000000",
        mixTime: "3600",
        type: "gas",
        favorite: true,
        cells,
      },
      501
    )
    expect(request).not.toBeNull()
    expect(request!.id).toBe(501)
    expect(request!.name).toBe("  Glowmoss Tonic  ")
    expect(request!.price).toBe(1_000_000)
    expect(request!.mix_time).toBe(3600)
    expect(request!.type).toBe("gas")
    expect(request!.favorite).toBe(true)

    const logo = request!.logo!
    expect(isValidLogoGrid(logo)).toBe(true)
    expect(logo).toHaveLength(10)
    expect(logo.every((row) => row.length === 10)).toBe(true)
    expect(logo.flat().every((hex) => /^#[0-9a-f]{6}$/.test(hex))).toBe(true)
    expect(logo.flat().filter((hex) => hex === ERASER_HEX)).toHaveLength(98)
    expect(logo[0][0]).toBe(PALETTE_8[3])
    expect(logo[9][9]).toBe("#abcdef")
    // All three defaults are explicitly present (C13).
    expect(request).toHaveProperty("type")
    expect(request).toHaveProperty("logo")
    expect(request).toHaveProperty("favorite")
  })
})

describe("isNamingDirty", () => {
  it("is false for identical forms and true for any field or single-cell change", () => {
    const initial = createInitialNamingForm(501)
    expect(isNamingDirty(initial, initial)).toBe(false)
    expect(isNamingDirty({ ...initial, cells: initial.cells.map((r) => r.slice()) }, initial)).toBe(false)
    expect(isNamingDirty({ ...initial, name: "Glow" }, initial)).toBe(true)
    expect(isNamingDirty({ ...initial, price: "26" }, initial)).toBe(true)
    expect(isNamingDirty({ ...initial, mixTime: "31" }, initial)).toBe(true)
    expect(isNamingDirty({ ...initial, type: "solid" }, initial)).toBe(true)
    expect(isNamingDirty({ ...initial, favorite: true }, initial)).toBe(true)
    const edited = initial.cells.map((row) => row.slice())
    edited[4][4] = (edited[4][4] ?? null) === null ? "#fff6e5" : null
    expect(isNamingDirty({ ...initial, cells: edited }, initial)).toBe(true)
  })
})

describe("error copy mapping", () => {
  it("maps naming failures to friendly, field-aware copy", () => {
    const taken = mapNamingError(new ApiError(409, "material name already taken"))
    expect(taken).toMatchObject({
      kind: "name-taken",
      field: "name",
      fieldError: NAMING_COPY.errors.nameTaken,
      refetch: false,
      close: false,
    })

    const already = mapNamingError(new ApiError(409, "mix already named"))
    expect(already).toMatchObject({ kind: "already-named", title: NAMING_COPY.errors.alreadyNamed, refetch: true })
    expect(already.close).toBe(false)

    for (const status of [404, 403]) {
      expect(mapNamingError(new ApiError(status, "mix not found"))).toMatchObject({
        kind: "gone",
        title: NAMING_COPY.errors.gone,
        refetch: true,
        close: true,
      })
    }

    const fields = [
      ["invalid material name", "name", NAMING_COPY.errors.nameRequired],
      ["invalid material price", "price", NAMING_COPY.errors.price],
      ["invalid material mix time", "mixTime", NAMING_COPY.errors.mixTime],
      ["invalid material type", "type", NAMING_COPY.errors.type],
      ["invalid material logo", "logo", NAMING_COPY.errors.logo],
    ] as const
    for (const [code, field, message] of fields) {
      const info = mapNamingError(new ApiError(400, code))
      expect(info, code).toMatchObject({ kind: "field", field, fieldError: message })
    }

    expect(mapNamingError(new ApiError(400, "invalid request body"))).toMatchObject({
      kind: "invalid-body",
      title: NAMING_COPY.errors.invalidBody,
      refetch: false,
    })
    expect(mapNamingError(new NetworkError())).toMatchObject({
      kind: "offline",
      title: NAMING_COPY.errors.offline,
      refetch: false,
      close: false,
    })
    expect(mapNamingError(new ApiError(500, "unexpected error"))).toMatchObject({
      kind: "server",
      title: NAMING_COPY.errors.generic,
      refetch: true,
    })
    expect(mapNamingError(new Error("boom"))).toMatchObject({ kind: "server", refetch: true })
    expect(mapNamingError(new ApiError(401, "unauthorized"))).toMatchObject({ kind: "session" })
  })

  it("maps pick failures on the Named! card and the already-named card", () => {
    const full = mapPickFailure(new ApiError(409, "inventory full"), "Glowmoss")
    expect(full.kind).toBe("inventory-full")
    expect(full.message).toBe(
      "Glowmoss is saved. Your shelves are full — pick it up when you have room."
    )
    expect(full.refetch).toBe(true)

    const offline = mapPickFailure(new NetworkError("timeout"), "Glowmoss")
    expect(offline.kind).toBe("offline")
    expect(offline.message).toContain("Glowmoss is saved.")
    expect(offline.message).toContain("offline")

    const generic = mapPickFailure(new ApiError(500, "unexpected error"), "Glowmoss")
    expect(generic.kind).toBe("generic")
    expect(generic.message).toBe("Glowmoss is saved. We couldn’t pick it up just now — try again.")
    expect(mapPickFailure(null, "Glowmoss").kind).toBe("generic")

    const namedFull = mapPickFailure(new ApiError(409, "inventory full"), "Sunlit Tonic", true)
    expect(namedFull).toMatchObject({
      kind: "inventory-full",
      title: "Your shelves are full",
      message: "Your shelves are full — sell something or unlock a shelf.",
    })
    expect(mapPickFailure(new ApiError(404, "mix not found"), "Sunlit Tonic", true).kind).toBe("gone")
    expect(mapPickFailure(new NetworkError(), "Sunlit Tonic", true).kind).toBe("offline")
  })
})

describe("isMixNamed", () => {
  it("treats unnamed mixes as nameable and named mixes as pick-only", () => {
    expect(isMixNamed(makeUnnamedMix())).toBe(false)
    expect(isMixNamed(makeMix())).toBe(true)
    expect(isMixNamed(makeUnnamedMix({ material_name: "Already" }))).toBe(true)
    expect(isMixNamed(makeMix({ is_new: true, material_name: "" }))).toBe(false)
  })
})
