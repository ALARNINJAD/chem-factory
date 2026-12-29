import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  DISCOVERY_SEEN_STORAGE_KEY,
  clearDiscoverySeen,
  markDiscoveriesSeen,
  readDiscoverySeen,
  seedIfUnseeded,
  unseenDiscoveryIds,
} from "./discoverySeen"

beforeEach(() => {
  vi.restoreAllMocks()
  try {
    sessionStorage.clear()
  } catch {
    /* ignore */
  }
  clearDiscoverySeen()
})

describe("discoverySeen", () => {
  it("starts unseeded and empty", () => {
    expect(readDiscoverySeen()).toEqual({ seeded: false, seen: [] })
  })

  it("seeds once so existing discoveries are not new", () => {
    seedIfUnseeded([2, 1, 2])
    expect(unseenDiscoveryIds([1, 2, 3])).toEqual([3])
    expect(readDiscoverySeen()).toEqual({ seeded: true, seen: [1, 2] })
  })

  it("marks seeded even for an empty first load", () => {
    seedIfUnseeded([])
    expect(readDiscoverySeen().seeded).toBe(true)
    expect(unseenDiscoveryIds([5])).toEqual([5])
    seedIfUnseeded([5])
    expect(unseenDiscoveryIds([5])).toEqual([5])
  })

  it("marks discoveries seen and persists the union", () => {
    seedIfUnseeded([1, 2])
    markDiscoveriesSeen([3])
    expect(unseenDiscoveryIds([1, 2, 3])).toEqual([])
    expect(JSON.parse(sessionStorage.getItem(DISCOVERY_SEEN_STORAGE_KEY) ?? "null")).toEqual({
      seeded: true,
      seen: [1, 2, 3],
    })
  })

  it("treats corrupt stored JSON as unseeded", () => {
    sessionStorage.setItem(DISCOVERY_SEEN_STORAGE_KEY, "{nope")
    expect(readDiscoverySeen()).toEqual({ seeded: false, seen: [] })
  })

  it("keeps working in memory when sessionStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    expect(() => seedIfUnseeded([1, 2])).not.toThrow()
    expect(unseenDiscoveryIds([1, 2, 3])).toEqual([3])
    expect(() => markDiscoveriesSeen([3])).not.toThrow()
    expect(unseenDiscoveryIds([1, 2, 3])).toEqual([])
  })
})
