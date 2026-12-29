import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  anEmptySlotItem,
  makeAdminMarketListing,
  makeInventoryExport,
  makeMarketListing,
  makeMix,
  makeRobotEvent,
  makeSlotItem,
  makeUnnamedMix,
  aValidLogo,
} from "@/test/factories"
import { storageKey } from "@/lib/storage"
import {
  DISCOVERIES_STORAGE_KEY,
  DISCOVERIES_STORAGE_VERSION,
  LAST_SEEN_RESOLUTION_MS,
  MAX_DISCOVERIES,
  MAX_PINNED_NOTES,
  clearDiscoveries,
  collectSeenMaterials,
  mergeDiscoveries,
  pinnedNotes,
  readDiscoveries,
  recordDiscoveriesFromSources,
  recordDiscovery,
  recordMixDiscovery,
  setDiscoveryFavorite,
  sortDiscoveries,
  subscribe,
} from "./discoveries"
import type {
  DiscoveryEntry,
  DiscoverySources,
  MaterialObservation,
} from "./discoveries"

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0)

function envelope(): { version: number; entries: DiscoveryEntry[] } | null {
  const raw = localStorage.getItem(DISCOVERIES_STORAGE_KEY)
  return raw === null
    ? null
    : (JSON.parse(raw) as { version: number; entries: DiscoveryEntry[] })
}

function seedFullSources(): DiscoverySources {
  const slots = [
    makeSlotItem({
      slot_index: 1,
      material_id: 101,
      material_name: "Glowing Dust",
      material_type: "solid",
      favorite: true,
      sold_count: 2,
    }),
    anEmptySlotItem({ slot_index: 2 }),
  ]
  return {
    inventory: makeInventoryExport({ slots }),
    mixes: {
      mixes: [
        makeMix({
          id: 501,
          material_id: 201,
          material_name: "Sunlit Tonic",
          material_type: "liquid",
          favorite: true,
          sold_count: 7,
        }),
        makeUnnamedMix({ id: 502 }),
      ],
    },
    namedMixes: [
      makeMix({
        id: 503,
        material_id: 202,
        material_name: "Moon Dew",
        material_type: "gas",
        sold_count: 0,
      }),
    ],
    robotEvents: {
      events: [
        makeRobotEvent({
          id: 701,
          material_id: 301,
          material_name: "Sold Sap",
          material_type: "solid",
          sold_count: 5,
        }),
      ],
    },
  }
}

const observation = (
  materialId: number,
  overrides: Partial<MaterialObservation> = {}
): MaterialObservation => ({
  materialId,
  name: `Material ${materialId}`,
  type: "solid",
  logo: null,
  favorite: false,
  soldCount: 0,
  favoriteAuthoritative: true,
  ...overrides,
})

const entry = (
  materialId: number,
  overrides: Partial<DiscoveryEntry> = {}
): DiscoveryEntry => ({
  materialId,
  name: `Material ${materialId}`,
  type: "solid",
  logo: null,
  favorite: false,
  soldCount: 0,
  seenAt: T0,
  lastSeenAt: T0,
  order: materialId,
  ...overrides,
})

beforeEach(() => {
  localStorage.clear()
  clearDiscoveries()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  clearDiscoveries()
})

describe("storage contract", () => {
  it("uses the namespaced discoveries.v2 key and C6 limits", () => {
    expect(DISCOVERIES_STORAGE_KEY).toBe("chem-factory.discoveries.v2")
    expect(DISCOVERIES_STORAGE_VERSION).toBe(2)
    expect(DISCOVERIES_STORAGE_KEY).toBe(storageKey("discoveries", 2))
    expect(MAX_DISCOVERIES).toBe(200)
    expect(MAX_PINNED_NOTES).toBe(7)
  })

  it("starts empty without touching storage and keeps a stable snapshot", () => {
    const first = readDiscoveries()
    expect(first).toEqual([])
    expect(readDiscoveries()).toBe(first)
    expect(pinnedNotes()).toEqual([])
    expect(localStorage.getItem(DISCOVERIES_STORAGE_KEY)).toBeNull()
  })
})

describe("collectSeenMaterials", () => {
  it("collects owned inventory slots, named mixes, naming responses and robot events", () => {
    const observations = collectSeenMaterials(seedFullSources())
    expect(observations.map((item) => item.materialId)).toEqual([
      101, 201, 202, 301,
    ])
    expect(observations[0]).toMatchObject({
      name: "Glowing Dust",
      type: "solid",
      favorite: true,
      soldCount: 2,
      favoriteAuthoritative: true,
    })
    expect(observations[0].logo).toEqual(aValidLogo())
    expect(observations[1]).toMatchObject({
      name: "Sunlit Tonic",
      favorite: true,
      soldCount: 7,
    })
    expect(observations[2]).toMatchObject({ name: "Moon Dew", type: "gas" })
    expect(observations[3]).toMatchObject({ name: "Sold Sap", soldCount: 5 })
  })

  it("never records market listings (shop browsing is not a discovery)", () => {
    // A legacy caller still passing a market source must not leak shop rows.
    const legacySources = {
      inventory: { slots: [], inventory_list: null },
      market: {
        market_list: [
          makeMarketListing({ material_id: 102, material_name: "Fizzy Tonic" }),
          makeAdminMarketListing({ material_id: 103, material_name: "Amber Resin" }),
        ],
      },
    } as unknown as DiscoverySources
    expect(collectSeenMaterials(legacySources)).toEqual([])
    recordDiscoveriesFromSources(legacySources, { now: T0 })
    expect(readDiscoveries()).toEqual([])
    expect(localStorage.getItem(DISCOVERIES_STORAGE_KEY)).toBeNull()
  })

  it("skips unnamed mixes, empty slots and nameless rows, and tolerates null lists", () => {
    const sources: DiscoverySources = {
      inventory: { slots: [], inventory_list: null },
      mixes: {
        mixes: [
          makeUnnamedMix(),
          makeMix({ material_id: 0, material_name: "Ghost" }),
        ],
      },
      namedMixes: [
        makeMix({ material_name: "" }),
        makeMix({ material_id: 501, material_name: "Kept" }),
      ],
      robotEvents: { events: null },
    }
    expect(
      collectSeenMaterials(sources).map((item) => item.materialId)
    ).toEqual([501])
    expect(collectSeenMaterials({})).toEqual([])
  })

  it("dedupes by material_id and lets owned inventory/mixes favorite flags win over stale robot events", () => {
    const observations = collectSeenMaterials({
      inventory: {
        slots: [
          makeSlotItem({
            material_id: 101,
            material_type: "",
            favorite: false,
            sold_count: 1,
            material_logo: null,
          }),
          makeSlotItem({
            slot_index: 2,
            material_id: 101,
            material_type: "",
            favorite: false,
            sold_count: 3,
            material_logo: null,
          }),
        ],
        inventory_list: null,
      },
      mixes: {
        mixes: [
          makeMix({
            id: 501,
            material_id: 101,
            material_name: "Glowing Dust",
            material_type: "liquid",
            favorite: false,
            sold_count: 2,
            material_logo: aValidLogo(),
          }),
        ],
      },
      robotEvents: {
        events: [
          makeRobotEvent({ material_id: 101, favorite: true }),
          makeRobotEvent({ id: 702, material_id: 301, favorite: true }),
        ],
      },
    })
    expect(observations).toHaveLength(2)
    expect(observations[0]).toMatchObject({
      materialId: 101,
      favorite: false,
      favoriteAuthoritative: true,
      soldCount: 3,
      type: "liquid",
    })
    expect(observations[0].logo).toEqual(aValidLogo())
    expect(observations[1]).toMatchObject({
      materialId: 301,
      favorite: true,
      favoriteAuthoritative: false,
    })
  })

  it("rejects malformed logos and trims names", () => {
    const [obs] = collectSeenMaterials({
      mixes: {
        mixes: [
          makeMix({
            material_name: "  Spark Moss  ",
            material_logo: [["#fff"]] as never,
          }),
        ],
      },
    })
    expect(obs.name).toBe("Spark Moss")
    expect(obs.logo).toBeNull()
  })
})

describe("ordering and merging", () => {
  it("sorts favorites first, then latest discovery, then order, then material id", () => {
    const entries = [
      entry(1, { seenAt: 100, order: 1 }),
      entry(2, { seenAt: 300, order: 3 }),
      entry(3, { seenAt: 200, order: 2, favorite: true }),
      entry(4, { seenAt: 200, order: 5 }),
      entry(5, { seenAt: 200, order: 5 }),
      entry(6, { seenAt: 200, order: 5, favorite: true }),
    ]
    const original = [...entries]
    expect(sortDiscoveries(entries).map((item) => item.materialId)).toEqual([
      6, 3, 2, 4, 5, 1,
    ])
    expect(entries).toEqual(original)
  })

  it("records new materials in order and persists an envelope", () => {
    recordDiscoveriesFromSources(seedFullSources(), { now: T0 })
    const entries = readDiscoveries()
    // Favorites (201, 101) first — newest recorded first — then the rest.
    expect(entries.map((item) => item.materialId)).toEqual([
      201, 101, 301, 202,
    ])
    expect(
      entries.every((item) => item.seenAt === T0 && item.lastSeenAt === T0)
    ).toBe(true)
    expect(entries.map((item) => item.order)).toEqual([2, 1, 4, 3])
    expect(envelope()).toEqual({ version: 2, entries })
  })

  it("dedupes on re-observation, keeps seenAt stable and bumps lastSeenAt at resolution", () => {
    recordDiscovery({ materialId: 101, name: "Glowing Dust" }, { now: T0 })
    const listener = vi.fn()
    const unsubscribe = subscribe(listener)

    recordDiscovery(
      { materialId: 101, name: "Glowing Dust" },
      { now: T0 + 5_000 }
    )
    expect(listener).not.toHaveBeenCalled()
    expect(readDiscoveries()[0].lastSeenAt).toBe(T0)

    recordDiscovery(
      { materialId: 101, name: "Glowing Dust", favorite: true },
      { now: T0 + 10_000 }
    )
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readDiscoveries()).toHaveLength(1)
    expect(readDiscoveries()[0]).toMatchObject({
      favorite: true,
      seenAt: T0,
      lastSeenAt: T0,
      order: 1,
    })

    recordDiscovery(
      { materialId: 101, name: "Glowing Dust", favorite: true },
      { now: T0 + LAST_SEEN_RESOLUTION_MS }
    )
    expect(listener).toHaveBeenCalledTimes(2)
    expect(readDiscoveries()[0]).toMatchObject({
      seenAt: T0,
      lastSeenAt: T0 + LAST_SEEN_RESOLUTION_MS,
    })
    unsubscribe()
  })

  it("keeps favorites first then latest across calls, including same-millisecond ties", () => {
    recordDiscovery({ materialId: 101, name: "A" }, { now: T0 })
    recordDiscovery({ materialId: 102, name: "B" }, { now: T0 + 1_000 })
    recordDiscovery({ materialId: 103, name: "C" }, { now: T0 + 2_000 })
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([
      103, 102, 101,
    ])

    expect(setDiscoveryFavorite(101, true)).toBe(true)
    expect(setDiscoveryFavorite(101, true)).toBe(false)
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([
      101, 103, 102,
    ])
    expect(envelope()?.entries.map((item) => item.materialId)).toEqual([
      101, 103, 102,
    ])

    setDiscoveryFavorite(101, false)
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([
      103, 102, 101,
    ])

    recordDiscoveriesFromSources(
      {
        inventory: {
          slots: [
            makeSlotItem({ material_id: 201 }),
            makeSlotItem({ slot_index: 2, material_id: 202 }),
          ],
          inventory_list: null,
        },
      },
      { now: T0 + 2_000 }
    )
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([
      202, 201, 103, 102, 101,
    ])
  })

  it("syncs favorites from authoritative meta both ways; robot events can only add one", () => {
    const inv = (favorite: boolean) => ({
      inventory: {
        slots: [makeSlotItem({ material_id: 101, favorite })],
        inventory_list: null,
      },
    })
    recordDiscoveriesFromSources(inv(false), { now: T0 })
    recordDiscoveriesFromSources(inv(true), { now: T0 + 1_000 })
    expect(readDiscoveries()[0].favorite).toBe(true)
    recordDiscoveriesFromSources(inv(false), { now: T0 + 2_000 })
    expect(readDiscoveries()[0].favorite).toBe(false)

    const event = (favorite: boolean) => ({
      robotEvents: { events: [makeRobotEvent({ material_id: 301, favorite })] },
    })
    recordDiscoveriesFromSources(event(false), { now: T0 })
    recordDiscoveriesFromSources(event(true), { now: T0 + 1_000 })
    expect(
      readDiscoveries().find((item) => item.materialId === 301)?.favorite
    ).toBe(true)
    recordDiscoveriesFromSources(event(false), { now: T0 + 2_000 })
    expect(
      readDiscoveries().find((item) => item.materialId === 301)?.favorite
    ).toBe(true)
  })

  it("counts sold_count monotonically and ignores bad observations in mergeDiscoveries", () => {
    const existing = [entry(101, { soldCount: 5 })]
    const merged = mergeDiscoveries(
      existing,
      [
        observation(101, { soldCount: 2 }),
        observation(0),
        observation(102, { name: "  " }),
      ],
      { now: T0 + LAST_SEEN_RESOLUTION_MS }
    )
    expect(merged).toHaveLength(1)
    expect(merged[0].soldCount).toBe(5)
    expect(merged[0].lastSeenAt).toBe(T0 + LAST_SEEN_RESOLUTION_MS)
  })
})

describe("pinned notes and cap", () => {
  it("pins at most 7 notes by default, honors max and never mutates the input", () => {
    for (let id = 1; id <= 9; id++) {
      recordDiscovery(
        { materialId: id, name: `Brew ${id}` },
        { now: T0 + id * 1_000 }
      )
    }
    setDiscoveryFavorite(1, true)
    const entries = readDiscoveries()
    const snapshot = [...entries]
    expect(pinnedNotes().map((item) => item.materialId)).toEqual([
      1, 9, 8, 7, 6, 5, 4,
    ])
    expect(pinnedNotes(entries, 3).map((item) => item.materialId)).toEqual([
      1, 9, 8,
    ])
    expect(pinnedNotes(entries, 0)).toEqual([])
    expect(entries).toEqual(snapshot)
  })

  it("evicts the least-recently-seen entries past the cap", () => {
    const existing = [
      entry(1, { seenAt: T0, lastSeenAt: T0 }),
      entry(2, { seenAt: T0 + 1_000, lastSeenAt: T0 + 1_000 }),
      entry(3, { seenAt: T0 + 2_000, lastSeenAt: T0 + 2_000 }),
    ]
    const evicted = mergeDiscoveries(existing, [observation(4)], {
      now: T0 + 3_000,
      maxEntries: 3,
    })
    expect(evicted.map((item) => item.materialId).sort()).toEqual([2, 3, 4])

    // Re-seeing material 1 at a later clock makes it fresh again: material 2
    // becomes the least recently seen and is evicted instead.
    const refreshed = mergeDiscoveries(
      existing,
      [observation(1), observation(5)],
      {
        now: T0 + 70_000,
        maxEntries: 3,
      }
    )
    expect(refreshed.map((item) => item.materialId).sort()).toEqual([1, 3, 5])
  })

  it("caps the persisted cache at 200 keeping the newest discoveries", () => {
    for (let id = 1; id <= MAX_DISCOVERIES + 5; id++) {
      recordDiscovery(
        { materialId: id, name: `Brew ${id}` },
        { now: T0 + id * 1_000 }
      )
    }
    const entries = readDiscoveries()
    expect(entries).toHaveLength(MAX_DISCOVERIES)
    expect(entries.some((item) => item.materialId === 5)).toBe(false)
    expect(entries.some((item) => item.materialId === 6)).toBe(true)
    expect(entries[0].materialId).toBe(MAX_DISCOVERIES + 5)
    expect(envelope()?.entries).toHaveLength(MAX_DISCOVERIES)
  })
})

describe("naming responses, favorite sync and clearing", () => {
  it("records single discoveries and named mixes returned by naming responses", () => {
    recordDiscovery(
      {
        materialId: 401,
        name: "  Star Sap ",
        type: "gas",
        logo: aValidLogo(),
        favorite: true,
        soldCount: 3,
      },
      { now: T0 }
    )
    expect(readDiscoveries()[0]).toMatchObject({
      materialId: 401,
      name: "Star Sap",
      type: "gas",
      favorite: true,
      soldCount: 3,
      seenAt: T0,
    })
    expect(readDiscoveries()[0].logo).toEqual(aValidLogo())

    recordMixDiscovery(makeUnnamedMix({ id: 502 }), { now: T0 + 1 })
    recordMixDiscovery(
      makeMix({
        id: 503,
        material_id: 402,
        material_name: "Moon Dew",
        material_type: "gas",
      }),
      { now: T0 + 2 }
    )
    // 401 is a favorite, so it pins above the newer non-favorite 402.
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([401, 402])

    recordDiscovery({ materialId: 0, name: "Nope" }, { now: T0 + 3 })
    recordDiscovery({ materialId: 403, name: "   " }, { now: T0 + 3 })
    expect(readDiscoveries()).toHaveLength(2)
  })

  it("updates an existing favorite flag without touching other fields", () => {
    recordDiscovery(
      { materialId: 101, name: "Glowing Dust", soldCount: 4 },
      { now: T0 }
    )
    const listener = vi.fn()
    const unsubscribe = subscribe(listener)
    expect(setDiscoveryFavorite(999, true)).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    expect(setDiscoveryFavorite(101, true)).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readDiscoveries()[0]).toMatchObject({
      favorite: true,
      soldCount: 4,
      seenAt: T0,
    })
    unsubscribe()
  })

  it("clears storage, memory and notifies subscribers", () => {
    recordDiscovery(
      { materialId: 101, name: "Glowing Dust", favorite: true },
      { now: T0 }
    )
    const listener = vi.fn()
    const unsubscribe = subscribe(listener)
    clearDiscoveries()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readDiscoveries()).toEqual([])
    expect(localStorage.getItem(DISCOVERIES_STORAGE_KEY)).toBeNull()
    expect(pinnedNotes()).toEqual([])
    unsubscribe()
    clearDiscoveries()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe("corrupt and unavailable storage", () => {
  it("returns an empty cache for invalid JSON or wrong envelopes", () => {
    for (const raw of [
      "{not json",
      "[]",
      "null",
      JSON.stringify({ version: 1, entries: [] }),
      JSON.stringify({ version: 3, entries: [] }),
      JSON.stringify({ version: 2, entries: "nope" }),
    ]) {
      clearDiscoveries()
      localStorage.setItem(DISCOVERIES_STORAGE_KEY, raw)
      expect(readDiscoveries()).toEqual([])
    }
  })

  it("ignores legacy v1 caches so old market-browsing entries never reappear", () => {
    const legacyKey = storageKey("discoveries", 1)
    const legacyEntries = [
      entry(101, { name: "Glowing Dust" }),
      entry(102, { name: "Fizzy Tonic" }),
      entry(103, { name: "Amber Resin" }),
    ]
    localStorage.setItem(
      legacyKey,
      JSON.stringify({ version: 1, entries: legacyEntries })
    )

    // The v1 key is not read: nothing from the shop-only board survives.
    expect(readDiscoveries()).toEqual([])
    expect(envelope()).toBeNull()

    // The next sync repopulates v2 from materials the player actually owns.
    recordDiscoveriesFromSources(
      {
        inventory: {
          slots: [makeSlotItem({ slot_index: 1, material_id: 101 })],
          inventory_list: null,
        },
      },
      { now: T0 }
    )
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([101])
    expect(envelope()).toEqual({
      version: 2,
      entries: readDiscoveries(),
    })
    // Legacy storage is left untouched and remains ignored.
    expect(localStorage.getItem(legacyKey)).not.toBeNull()
  })

  it("drops malformed entries, dedupes ids, sanitizes fields and loads sorted", () => {
    const valid = {
      materialId: 101,
      name: "Glowing Dust",
      type: "solid",
      logo: aValidLogo(),
      favorite: false,
      soldCount: 2,
      seenAt: 100,
      lastSeenAt: 100,
      order: 1,
    }
    const favorite = {
      materialId: 102,
      name: "Fizzy Tonic",
      type: "bogus",
      logo: [["#fff"]],
      favorite: true,
      soldCount: -4,
      seenAt: 200,
      lastSeenAt: 50,
      order: 2,
    }
    const duplicate = { ...valid, name: "Second Copy", seenAt: 999 }
    localStorage.setItem(
      DISCOVERIES_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        entries: [
          valid,
          null,
          { materialId: 0, name: "Zero", seenAt: 1 },
          { materialId: 5, name: "  ", seenAt: 1 },
          { materialId: 6, name: "No Time" },
          { materialId: 7, name: "Bad Time", seenAt: "yesterday" },
          favorite,
          duplicate,
        ],
      })
    )
    expect(readDiscoveries()).toEqual([
      { ...favorite, type: "", logo: null, soldCount: 0, lastSeenAt: 200 },
      valid,
    ])
  })

  it("caps oversized stored caches to the 200 most recently seen entries", () => {
    const entries = Array.from({ length: MAX_DISCOVERIES + 3 }, (_, index) => ({
      ...entry(index + 1),
      seenAt: index + 1,
      lastSeenAt: index + 1,
      order: index + 1,
    }))
    localStorage.setItem(
      DISCOVERIES_STORAGE_KEY,
      JSON.stringify({ version: 2, entries })
    )
    const loaded = readDiscoveries()
    expect(loaded).toHaveLength(MAX_DISCOVERIES)
    expect(loaded.some((item) => item.materialId === 3)).toBe(false)
    expect(loaded[0].materialId).toBe(MAX_DISCOVERIES + 3)
  })

  it("keeps working in memory when writes fail", () => {
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota exceeded")
      })
    expect(() =>
      recordDiscovery({ materialId: 101, name: "Glowing Dust" }, { now: T0 })
    ).not.toThrow()
    expect(readDiscoveries().map((item) => item.materialId)).toEqual([101])
    expect(readDiscoveries()[0].name).toBe("Glowing Dust")
    setItem.mockRestore()
    clearDiscoveries()
    expect(readDiscoveries()).toEqual([])
  })

  it("starts empty when storage reads throw", () => {
    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked")
      })
    expect(readDiscoveries()).toEqual([])
    getItem.mockRestore()
    clearDiscoveries()
  })
})
