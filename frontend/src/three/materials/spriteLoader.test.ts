import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as THREE from "three"
import { ASSETS, type AssetId } from "@/assets/manifest"
import {
  SHEET_SPECS,
  SPRITE_LOAD_TIMEOUT_MS,
  clearSpriteFrameCache,
  configureSpriteTexture,
  createSpriteStore,
  frameTexture,
  getSpriteStore,
  resetSpriteStore,
  resolveSpriteSource,
  sheetSpecFor,
  type LoadSpriteTexture,
  type SheetSpec,
  type SpriteStore,
  type SpriteStoreDeps,
} from "./spriteLoader"

const flush = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })

function fakeTexture(name = "tex"): THREE.Texture {
  const texture = new THREE.Texture()
  texture.name = name
  return texture
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function manualTimers() {
  let nextId = 1
  const pending = new Map<number, { callback: () => void; ms: number }>()
  return {
    pending,
    setTimer(callback: () => void, ms: number): unknown {
      const id = nextId++
      pending.set(id, { callback, ms })
      return id
    },
    clearTimer(handle: unknown): void {
      pending.delete(handle as number)
    },
    fire(handle: unknown): void {
      const timer = pending.get(handle as number)
      if (!timer) throw new Error(`no pending timer ${String(handle)}`)
      pending.delete(handle as number)
      timer.callback()
    },
  }
}

function setup(overrides: Partial<SpriteStoreDeps> = {}) {
  const load = vi.fn<LoadSpriteTexture>()
  const fallback = fakeTexture("procedural")
  const fallbackFor = vi.fn<(assetId: AssetId) => THREE.Texture | null>(
    () => fallback
  )
  const timers = manualTimers()
  const store = createSpriteStore({
    load,
    fallbackFor,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...overrides,
  })
  return { store, load, fallback, fallbackFor, timers }
}

function snapshotOf(store: SpriteStore, id: string) {
  return store.getSnapshot(id)
}

beforeEach(() => {
  vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.test/cf/")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  clearSpriteFrameCache()
})

describe("resolveSpriteSource", () => {
  it("resolves the env-based URL from the manifest object key", () => {
    expect(resolveSpriteSource("tierWoody")).toEqual({
      assetId: "tierWoody",
      objectKey: ASSETS.tierWoody,
      url: "https://cdn.test/cf/game/v1/sprites/mixers/tier-01-woody.png",
      sheet: null,
      procedural: false,
    })
    expect(resolveSpriteSource("heroLanding").url).toBe(
      "https://cdn.test/cf/landing/v1/images/landing-hero.png"
    )
    expect(resolveSpriteSource("woodFloor")).toMatchObject({
      procedural: true,
      sheet: null,
    })
    expect(resolveSpriteSource("fogVignette").url).toBe(
      "https://cdn.test/cf/game/v1/ui/fog-vignette.png"
    )
  })

  it("attaches the sheet grid for sprite sheets", () => {
    expect(resolveSpriteSource("robotSheet").sheet).toEqual({
      cols: 8,
      rows: 4,
    })
    expect(resolveSpriteSource("coinSpin").sheet).toEqual({ cols: 4, rows: 1 })
    expect(resolveSpriteSource("sparkleSheet").sheet).toEqual({
      cols: 4,
      rows: 1,
    })
    expect(resolveSpriteSource("steamSheet").sheet).toEqual({
      cols: 4,
      rows: 1,
    })
    expect(resolveSpriteSource("containerAtlas").sheet).toEqual({
      cols: 4,
      rows: 1,
    })
    expect(resolveSpriteSource("containerSolidBowl").sheet).toBeNull()
  })

  it("returns a null URL when loading is disabled (final rollback path)", () => {
    const source = resolveSpriteSource("robotSheet", { enabled: false })
    expect(source).toEqual({
      assetId: "robotSheet",
      objectKey: ASSETS.robotSheet,
      url: null,
      sheet: { cols: 8, rows: 4 },
      procedural: false,
    })
  })

  it("returns the unknown source for ids that are not in the manifest", () => {
    const unknown = {
      assetId: null,
      objectKey: null,
      url: null,
      sheet: null,
      procedural: false,
    }
    for (const bad of ["nope", "toString", "__proto__", "", "asset-manifest"]) {
      expect(resolveSpriteSource(bad)).toEqual(unknown)
    }
  })
})

describe("sheetSpecFor", () => {
  it("knows the five sheets and rejects everything else", () => {
    expect(Object.keys(SHEET_SPECS).sort()).toEqual(
      [
        "coinSpin",
        "containerAtlas",
        "robotSheet",
        "sparkleSheet",
        "steamSheet",
      ].sort()
    )
    for (const [id, spec] of Object.entries(SHEET_SPECS)) {
      expect(sheetSpecFor(id)).toEqual(spec)
    }
    expect(sheetSpecFor("tierWoody")).toBeNull()
    expect(sheetSpecFor("nope")).toBeNull()
    expect(sheetSpecFor("hasOwnProperty")).toBeNull()
  })
})

describe("configureSpriteTexture", () => {
  it("applies nearest/no-mips/sRGB/clamped wrapping and flags re-upload", () => {
    const texture = fakeTexture()
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.colorSpace = THREE.NoColorSpace
    const versionBefore = texture.version

    expect(configureSpriteTexture(texture)).toBe(texture)
    expect(texture.magFilter).toBe(THREE.NearestFilter)
    expect(texture.minFilter).toBe(THREE.NearestFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(texture.wrapT).toBe(THREE.ClampToEdgeWrapping)
    expect(texture.flipY).toBe(true)
    expect(texture.version).toBeGreaterThan(versionBefore)
  })
})

describe("frameTexture", () => {
  const robot: SheetSpec = { cols: 8, rows: 4 }

  it("returns null for a null texture and the texture itself for non-sheets", () => {
    expect(frameTexture(null, robot, 0, 0)).toBeNull()
    const texture = fakeTexture()
    expect(frameTexture(texture, null, 3, 2)).toBe(texture)
    expect(frameTexture(texture, { cols: 0, rows: 0 }, 3, 2)).toBe(texture)
  })

  it("frames a sheet with repeat (1/cols, 1/rows) and top-left-origin UV offsets", () => {
    const texture = configureSpriteTexture(fakeTexture("sheet"))
    const frame = frameTexture(texture, robot, 2, 1)
    expect(frame).not.toBeNull()
    expect(frame).not.toBe(texture)
    expect(frame?.repeat.x).toBeCloseTo(1 / 8)
    expect(frame?.repeat.y).toBeCloseTo(1 / 4)
    expect(frame?.offset.x).toBeCloseTo(2 / 8)
    expect(frame?.offset.y).toBeCloseTo(1 - 2 / 4) // 1 − (row+1)/rows
    expect(frame?.flipY).toBe(true)
    expect(frame?.magFilter).toBe(THREE.NearestFilter)
    // The base texture is never mutated.
    expect(texture.repeat.x).toBe(1)
    expect(texture.repeat.y).toBe(1)
    expect(texture.offset.x).toBe(0)
    expect(texture.offset.y).toBe(0)

    const first = frameTexture(texture, robot, 0, 0)
    expect(first?.offset.x).toBeCloseTo(0)
    expect(first?.offset.y).toBeCloseTo(0.75)
    const last = frameTexture(texture, robot, 7, 3)
    expect(last?.offset.x).toBeCloseTo(7 / 8)
    expect(last?.offset.y).toBeCloseTo(0)
  })

  it("caches clones per texture + frame and returns distinct clones for distinct frames", () => {
    const texture = fakeTexture()
    const a = frameTexture(texture, robot, 2, 1)
    const b = frameTexture(texture, robot, 2, 1)
    const c = frameTexture(texture, robot, 3, 1)
    expect(a).toBe(b)
    expect(c).not.toBe(a)
    expect(frameTexture(texture, { cols: 4, rows: 1 }, 2, 0)).not.toBe(a)
  })

  it("clamps fractional / out-of-range frames and maps non-finite values to 0", () => {
    const texture = fakeTexture()
    const zero = frameTexture(texture, robot, 0, 0)
    expect(frameTexture(texture, robot, -3, -9)).toBe(zero)
    expect(
      frameTexture(texture, robot, Number.NaN, Number.POSITIVE_INFINITY)
    ).toBe(zero)
    expect(frameTexture(texture, robot, 2.9, 1.2)).toBe(
      frameTexture(texture, robot, 2, 1)
    )
    const max = frameTexture(texture, robot, 99, 99)
    expect(max?.offset.x).toBeCloseTo(7 / 8)
    expect(max?.offset.y).toBeCloseTo(0)
  })

  it("clearSpriteFrameCache disposes clones and resets the cache", () => {
    const texture = fakeTexture()
    const first = frameTexture(texture, robot, 1, 0)
    if (!first) throw new Error("expected a frame clone")
    const dispose = vi.spyOn(first, "dispose")
    clearSpriteFrameCache()
    expect(dispose).toHaveBeenCalledTimes(1)
    const second = frameTexture(texture, robot, 1, 0)
    expect(second).not.toBe(first)
  })
})

describe("createSpriteStore", () => {
  const floorUrl = "https://cdn.test/cf/game/v1/textures/wood-floor.png"

  it("starts idle with the procedural fallback (stable snapshot references)", () => {
    const { store, fallback, fallbackFor, load } = setup()
    const snap = store.getSnapshot("woodFloor")
    expect(snap).toEqual({
      assetId: "woodFloor",
      texture: fallback,
      status: "idle",
      source: "procedural",
      sheet: null,
    })
    expect(store.getSnapshot("woodFloor")).toBe(snap)
    expect(fallbackFor).toHaveBeenCalledTimes(1)
    expect(load).not.toHaveBeenCalled()
    expect(store.getRemoteTexture("woodFloor")).toBeNull()
  })

  it("reports source 'none' when there is no procedural fallback", () => {
    const { store } = setup({ fallbackFor: () => null })
    const snap = store.getSnapshot("plaque")
    expect(snap.texture).toBeNull()
    expect(snap.source).toBe("none")
    expect(snap.status).toBe("idle")
  })

  it("survives a throwing fallback provider", () => {
    const { store } = setup({
      fallbackFor: () => {
        throw new Error("no canvas")
      },
    })
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      texture: null,
      source: "none",
    })
  })

  it("loads once, configures the remote texture and swaps it in", async () => {
    const { store, load, fallback, timers } = setup()
    const remote = fakeTexture("remote")
    load.mockResolvedValue(remote)
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.ensure("woodFloor")
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith(floorUrl)
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      status: "loading",
      texture: fallback,
      source: "procedural",
    })
    expect(timers.pending.size).toBe(1)

    await flush()

    expect(store.getSnapshot("woodFloor")).toEqual({
      assetId: "woodFloor",
      texture: remote,
      status: "loaded",
      source: "remote",
      sheet: null,
    })
    expect(store.getRemoteTexture("woodFloor")).toBe(remote)
    expect(remote.magFilter).toBe(THREE.NearestFilter)
    expect(remote.minFilter).toBe(THREE.NearestFilter)
    expect(remote.generateMipmaps).toBe(false)
    expect(remote.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(remote.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(timers.pending.size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2) // loading + loaded

    // Cached: later calls never refetch or re-emit.
    const loadedSnap = store.getSnapshot("woodFloor")
    store.ensure("woodFloor")
    store.preload(["woodFloor"])
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot("woodFloor")).toBe(loadedSnap)

    unsubscribe()
    store.reset()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("carries the sheet spec on every snapshot", () => {
    const { store } = setup()
    expect(store.getSnapshot("robotSheet").sheet).toEqual({ cols: 8, rows: 4 })
    expect(store.getSnapshot("robotSheet").source).toBe("procedural")
  })

  it("fails silently (no console noise, no retry) and keeps the procedural fallback", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { store, load, fallback, timers } = setup()
    load.mockRejectedValue(new Error("404 / CORS"))
    const listener = vi.fn()
    store.subscribe(listener)

    store.ensure("woodFloor")
    await flush()

    expect(store.getSnapshot("woodFloor")).toEqual({
      assetId: "woodFloor",
      texture: fallback,
      status: "failed",
      source: "procedural",
      sheet: null,
    })
    expect(store.getRemoteTexture("woodFloor")).toBeNull()
    expect(timers.pending.size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()

    // No retry storm: a failed asset stays failed until reset().
    store.ensure("woodFloor")
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("handles a loader that throws synchronously", async () => {
    const { store, fallback } = setup({
      load: () => {
        throw new Error("boom")
      },
    })
    store.ensure("woodFloor")
    await flush()
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      status: "failed",
      source: "procedural",
      texture: fallback,
    })
  })

  it(`abandons a pending load after ${SPRITE_LOAD_TIMEOUT_MS} ms and disposes a late texture`, async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const pending = deferred<THREE.Texture>()
    const { store, load, fallback, timers } = setup()
    load.mockReturnValue(pending.promise)
    const listener = vi.fn()
    store.subscribe(listener)

    store.ensure("woodFloor")
    const [timerHandle] = [...timers.pending.keys()]
    expect(timers.pending.get(timerHandle)?.ms).toBe(SPRITE_LOAD_TIMEOUT_MS)
    timers.fire(timerHandle)

    expect(store.getSnapshot("woodFloor")).toEqual({
      assetId: "woodFloor",
      texture: fallback,
      status: "failed",
      source: "procedural",
      sheet: null,
    })
    expect(listener).toHaveBeenCalledTimes(2) // loading + failed (timeout)

    const late = fakeTexture("late")
    const dispose = vi.spyOn(late, "dispose")
    pending.resolve(late)
    await flush()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(store.getRemoteTexture("woodFloor")).toBeNull()
    expect(store.getSnapshot("woodFloor").status).toBe("failed")
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot("woodFloor").texture).toBe(fallback)
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it("ignores a rejection that arrives after the timeout", async () => {
    const pending = deferred<THREE.Texture>()
    const { store, load, timers } = setup()
    load.mockReturnValue(pending.promise)
    store.ensure("woodFloor")
    const [timerHandle] = [...timers.pending.keys()]
    timers.fire(timerHandle)
    pending.reject(new Error("too late"))
    await flush()
    expect(store.getSnapshot("woodFloor").status).toBe("failed")
  })

  it("does not start loading when the source resolver is disabled", () => {
    const fallback = fakeTexture()
    const load = vi.fn<LoadSpriteTexture>()
    const store = createSpriteStore({
      load,
      fallbackFor: () => fallback,
      resolveSource: (assetId) =>
        resolveSpriteSource(assetId, { enabled: false }),
    })
    store.ensure("woodFloor")
    expect(load).not.toHaveBeenCalled()
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      status: "idle",
      source: "procedural",
      texture: fallback,
    })
  })

  it("ignores unknown asset ids without touching the loader", () => {
    const { store, load } = setup()
    expect(store.getSnapshot("nope")).toEqual({
      assetId: null,
      texture: null,
      status: "unknown",
      source: "none",
      sheet: null,
    })
    expect(store.getSnapshot("toString").status).toBe("unknown")
    store.ensure("nope")
    store.preload(["nope" as AssetId, "toString" as AssetId])
    expect(load).not.toHaveBeenCalled()
    expect(store.getRemoteTexture("nope")).toBeNull()
  })

  it("preload starts every valid asset once", () => {
    const { store, load } = setup()
    load.mockReturnValue(new Promise(() => {}))
    store.preload(["woodFloor", "sparkle", "woodFloor"])
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls.map(([url]) => url)).toEqual([
      "https://cdn.test/cf/game/v1/textures/wood-floor.png",
      "https://cdn.test/cf/game/v1/sprites/fx/sparkle.png",
    ])
  })

  it("reset disposes loaded remote textures and clears the cache", async () => {
    const { store, load, fallback } = setup()
    const remote = fakeTexture("remote")
    const dispose = vi.spyOn(remote, "dispose")
    load.mockResolvedValueOnce(remote)
    store.ensure("woodFloor")
    await flush()
    expect(store.getSnapshot("woodFloor").texture).toBe(remote)

    const listener = vi.fn()
    store.subscribe(listener)
    store.reset()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getRemoteTexture("woodFloor")).toBeNull()

    const fresh = store.getSnapshot("woodFloor")
    expect(fresh).toMatchObject({
      status: "idle",
      source: "procedural",
      texture: fallback,
    })

    // After a reset the asset can be requested again.
    const second = fakeTexture("second")
    load.mockResolvedValueOnce(second)
    store.ensure("woodFloor")
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot("woodFloor").texture).toBe(second)
  })

  it("drops a stale in-flight load and its timeout when reset happens mid-flight", async () => {
    const pending = deferred<THREE.Texture>()
    const { store, load, timers } = setup()
    load.mockReturnValueOnce(pending.promise)
    const listener = vi.fn()
    store.ensure("woodFloor")
    const [staleTimer] = [...timers.pending.keys()]
    store.subscribe(listener)
    store.reset()
    expect(listener).toHaveBeenCalledTimes(1)
    // The stale timer is still armed, but its callback is generation-guarded.
    expect(timers.pending.size).toBe(1)

    // A fresh load starts right after the reset; firing the stale timer must
    // not fail the new entry.
    const pendingNext = deferred<THREE.Texture>()
    load.mockReturnValueOnce(pendingNext.promise)
    store.ensure("woodFloor")
    expect(timers.pending.size).toBe(2)
    timers.fire(staleTimer)
    expect(store.getSnapshot("woodFloor").status).toBe("loading")

    const next = fakeTexture("next")
    pendingNext.resolve(next)
    await flush()
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      status: "loaded",
      source: "remote",
      texture: next,
    })

    const stale = fakeTexture("stale")
    const dispose = vi.spyOn(stale, "dispose")
    pending.resolve(stale)
    await flush()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot("woodFloor").texture).toBe(next)
    expect(store.getRemoteTexture("woodFloor")).toBe(next)
    // reset + fresh loading + fresh loaded; the stale load emits nothing.
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it("lets a reset clear a previously failed asset so it can load again", async () => {
    const { store, load } = setup()
    load.mockRejectedValueOnce(new Error("down"))
    store.ensure("woodFloor")
    await flush()
    expect(store.getSnapshot("woodFloor").status).toBe("failed")

    store.reset()
    const remote = fakeTexture("recovered")
    load.mockResolvedValueOnce(remote)
    store.ensure("woodFloor")
    await flush()
    expect(store.getSnapshot("woodFloor")).toMatchObject({
      status: "loaded",
      source: "remote",
      texture: remote,
    })
  })

  it("uses setTimeout/clearTimeout by default (timers are cleared on success)", async () => {
    const load = vi.fn<LoadSpriteTexture>().mockResolvedValue(fakeTexture())
    const store = createSpriteStore({
      load,
      fallbackFor: () => null,
      timeoutMs: 50,
    })
    store.ensure("woodFloor")
    await flush()
    expect(store.getSnapshot("woodFloor").status).toBe("loaded")
  })

  it("times out with real timers when the loader never settles", async () => {
    vi.useFakeTimers()
    try {
      const load = vi
        .fn<LoadSpriteTexture>()
        .mockReturnValue(new Promise(() => {}))
      const store = createSpriteStore({
        load,
        fallbackFor: () => null,
        timeoutMs: 25,
      })
      store.ensure("woodFloor")
      expect(store.getSnapshot("woodFloor").status).toBe("loading")
      vi.advanceTimersByTime(24)
      expect(store.getSnapshot("woodFloor").status).toBe("loading")
      vi.advanceTimersByTime(1)
      expect(store.getSnapshot("woodFloor")).toMatchObject({
        status: "failed",
        source: "none",
        texture: null,
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("default shared store", () => {
  it("returns a singleton and resets safely without loading anything", () => {
    const a = getSpriteStore()
    const b = getSpriteStore()
    expect(a).toBe(b)
    expect(snapshotOf(a, "plaque")).toMatchObject({
      assetId: "plaque",
      status: "idle",
      texture: null,
      source: "none",
    })
    expect(() => resetSpriteStore()).not.toThrow()
    expect(snapshotOf(a, "plaque").status).toBe("idle")
  })
})
