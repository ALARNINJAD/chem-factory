import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readJson, removeKey, storageKey, writeJson } from "./storage"

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("storageKey", () => {
  it("namespaces and versions keys", () => {
    expect(storageKey("session")).toBe("chem-factory.session.v1")
    expect(storageKey("discoveries", 2)).toBe("chem-factory.discoveries.v2")
  })
})

describe("JSON storage helpers", () => {
  it("round-trips JSON values", () => {
    const key = storageKey("roundtrip")
    const value = { token: "abc", userId: 7, nested: [1, "two", null] }

    expect(writeJson(key, value)).toBe(true)
    expect(readJson(key, null)).toEqual(value)
    expect(readJson(key, "fallback")).toEqual(value)
  })

  it("returns the fallback when the key is missing", () => {
    expect(readJson(storageKey("missing"), { empty: true })).toEqual({
      empty: true,
    })
  })

  it("returns the fallback for corrupted JSON", () => {
    const key = storageKey("corrupt")
    localStorage.setItem(key, "{not valid json")

    expect(readJson(key, "fallback")).toBe("fallback")
  })

  it("treats a stored JSON null as a value, not a missing entry", () => {
    const key = storageKey("nullish")

    expect(writeJson(key, null)).toBe(true)
    expect(readJson<string | null>(key, "fallback")).toBeNull()
  })

  it("removes keys", () => {
    const key = storageKey("removable")
    expect(writeJson(key, 1)).toBe(true)

    expect(removeKey(key)).toBe(true)
    expect(localStorage.getItem(key)).toBeNull()
    expect(removeKey(key)).toBe(true)
  })

  it("returns false when the value cannot be serialized", () => {
    const key = storageKey("unserializable")
    const circular: Record<string, unknown> = {}
    circular.self = circular

    expect(writeJson(key, circular)).toBe(false)
    expect(writeJson(key, undefined)).toBe(false)
    expect(writeJson(key, () => {})).toBe(false)
    expect(localStorage.getItem(key)).toBeNull()
  })

  it("swallows quota errors on write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })

    expect(writeJson(storageKey("quota"), { big: true })).toBe(false)
  })

  it("swallows blocked-storage errors on read and remove", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })

    expect(readJson(storageKey("blocked"), "fallback")).toBe("fallback")
    expect(removeKey(storageKey("blocked"))).toBe(false)
  })

  it("degrades gracefully when localStorage is unavailable", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })

    expect(readJson(storageKey("unavailable"), "fallback")).toBe("fallback")
    expect(writeJson(storageKey("unavailable"), 1)).toBe(false)
    expect(removeKey(storageKey("unavailable"))).toBe(false)
  })
})
