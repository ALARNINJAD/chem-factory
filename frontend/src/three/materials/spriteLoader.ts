/**
 * Sprite / texture loader (design 04 §7.3, §13.2).
 *
 * `useSprite(assetId)` never suspends and never blocks first render:
 * 1. It returns the procedural fallback synchronously (from `textures.ts`,
 *    or `null` when the asset has no standalone fallback and the component
 *    renders a procedural mesh instead).
 * 2. If `VITE_ASSET_BASE_URL` resolves to a URL, it loads
 *    `${ASSET_BASE_URL}/${ASSETS[assetId]}` via `THREE.TextureLoader`
 *    (`crossOrigin = "anonymous"`) with an 8 s timeout.
 * 3. On success the texture is configured nearest / no mipmaps / sRGB and
 *    swapped in through a module cache (`useSyncExternalStore`); on any
 *    failure or timeout the procedural fallback simply stays — silently, with
 *    no console noise, no retries and no error boundary.
 *
 * Sheet assets (`SHEET_SPECS`: robot sheet, coin spin, sparkle/steam sheets,
 * container atlas) expose `frame(col, row)` which returns a cached clone with
 * `repeat = (1/cols, 1/rows)` and `offset = (col/cols, 1 − (row+1)/rows)`
 * (`flipY = true`, HVR §7). Non-sheet assets ignore `frame`.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import * as THREE from "three"

import {
  ASSETS,
  assetUrl,
  isAssetId,
  type AssetId,
  type AssetKey,
} from "@/assets/manifest"
import {
  isProceduralId,
  proceduralFallbackFor,
  type ProceduralId,
} from "./textures"

/** Remote sprite requests are abandoned silently after this many ms. */
export const SPRITE_LOAD_TIMEOUT_MS = 8000

// ── Sprite sheets ────────────────────────────────────────────────────────────

/** Grid layout of a sprite-sheet texture. */
export interface SheetSpec {
  readonly cols: number
  readonly rows: number
}

/** Sheet grids from AM/HVR (frame sizes in comments). */
export const SHEET_SPECS = {
  /** 256×128, 8×4 of 32×32 (HVR §7, C25). */
  robotSheet: { cols: 8, rows: 4 },
  /** 64×16, 4×1 of 16×16 (AM §3.4). */
  coinSpin: { cols: 4, rows: 1 },
  /** 64×16, 4×1 of 16×16 (AM §3.7). */
  sparkleSheet: { cols: 4, rows: 1 },
  /** 64×16, 4×1 of 16×16 (AM §3.7). */
  steamSheet: { cols: 4, rows: 1 },
  /** 128×32, 4×1 of 32×32 (AM §3.6). */
  containerAtlas: { cols: 4, rows: 1 },
} as const satisfies Partial<Record<AssetId, SheetSpec>>

/** Asset ids that are sprite sheets. */
export type SheetAssetId = keyof typeof SHEET_SPECS

/** Sheet layout for an asset id, or `null` when it is not a sheet. */
export function sheetSpecFor(assetId: AssetId | string): SheetSpec | null {
  if (!isAssetId(assetId)) return null
  return Object.prototype.hasOwnProperty.call(SHEET_SPECS, assetId)
    ? SHEET_SPECS[assetId as SheetAssetId]
    : null
}

// ── Source resolution ────────────────────────────────────────────────────────

/** Where a sprite comes from, derived purely from the manifest + env. */
export interface SpriteSource {
  /** Validated logical asset id, or `null` for an unknown id. */
  readonly assetId: AssetId | null
  /** MinIO object key, or `null` for an unknown id. */
  readonly objectKey: AssetKey | null
  /** Absolute URL to request, or `null` when disabled/unknown. */
  readonly url: string | null
  /** Sheet grid when the asset is a sprite sheet. */
  readonly sheet: SheetSpec | null
  /** True when `textures.ts` has a procedural fallback for this asset. */
  readonly procedural: boolean
}

const UNKNOWN_SOURCE: SpriteSource = {
  assetId: null,
  objectKey: null,
  url: null,
  sheet: null,
  procedural: false,
}

/**
 * Resolves the remote URL, sheet grid and procedural-fallback flag for a
 * logical asset id. Pure: reads `env.assetBaseUrl` through `assetUrl`, does
 * not touch Canvases or the network.
 */
export function resolveSpriteSource(
  assetId: AssetId | string,
  options: { enabled?: boolean } = {}
): SpriteSource {
  if (!isAssetId(assetId)) return UNKNOWN_SOURCE
  const enabled = options.enabled ?? true
  return {
    assetId,
    objectKey: ASSETS[assetId],
    url: enabled ? assetUrl(ASSETS[assetId]) : null,
    sheet: sheetSpecFor(assetId),
    procedural: isProceduralId(assetId),
  }
}

// ── Texture configuration ────────────────────────────────────────────────────

/**
 * Applies the pixel pipeline to a loaded sprite texture: nearest min/mag
 * filter, no mipmaps, sRGB colour space, clamped wrapping (`flipY` stays
 * `true`), and flags it for re-upload.
 */
export function configureSpriteTexture<T extends THREE.Texture>(texture: T): T {
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}

/** Loads one remote texture; rejects on network/CORS/decode errors. */
export type LoadSpriteTexture = (url: string) => Promise<THREE.Texture>

/** Default loader: `THREE.TextureLoader` with `crossOrigin = "anonymous"`. */
export function defaultLoadSpriteTexture(url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    let settled = false
    const loader = new THREE.TextureLoader()
    loader.setCrossOrigin("anonymous")
    loader.load(
      url,
      (texture) => {
        if (settled) {
          safeDispose(texture)
          return
        }
        settled = true
        resolve(texture)
      },
      undefined,
      (error: unknown) => {
        if (settled) return
        settled = true
        reject(error instanceof Error ? error : new Error("Sprite load failed"))
      }
    )
  })
}

function safeDispose(texture: THREE.Texture | null | undefined): void {
  if (!texture) return
  try {
    texture.dispose()
  } catch {
    // Disposal must never break loading; ignore backend errors.
  }
}

// ── Snapshots & store ────────────────────────────────────────────────────────

/** Remote load state of an asset. `unknown` = not a manifest asset id. */
export type SpriteStatus = "idle" | "loading" | "loaded" | "failed" | "unknown"

/** Which kind of texture a snapshot currently holds. */
export type SpriteSourceKind = "remote" | "procedural" | "none"

/** Immutable view of one asset, referentially stable until its state changes. */
export interface SpriteSnapshot {
  readonly assetId: AssetId | null
  /** Remote texture when loaded, else the procedural fallback, else `null`. */
  readonly texture: THREE.Texture | null
  readonly status: SpriteStatus
  readonly source: SpriteSourceKind
  readonly sheet: SheetSpec | null
}

const UNKNOWN_SNAPSHOT: SpriteSnapshot = {
  assetId: null,
  texture: null,
  status: "unknown",
  source: "none",
  sheet: null,
}

/** Injectable dependencies of {@link createSpriteStore}. */
export interface SpriteStoreDeps {
  /** Remote texture loader. */
  load: LoadSpriteTexture
  /** Timeout before a pending load is abandoned (default 8000 ms). */
  timeoutMs?: number
  /** Procedural fallback provider (default: `proceduralFallbackFor`). */
  fallbackFor?: (assetId: AssetId) => THREE.Texture | null
  /** Source resolver (default: `resolveSpriteSource`, reading env). */
  resolveSource?: (assetId: AssetId) => SpriteSource
  /** Timer injection (tests). Default `setTimeout`. */
  setTimer?: (callback: () => void, ms: number) => unknown
  /** Timer injection (tests). Default `clearTimeout`. */
  clearTimer?: (handle: unknown) => void
}

/** Shared sprite cache: procedural-first with silent remote upgrade. */
export interface SpriteStore {
  /** Registers a change listener; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void
  /** Stable snapshot for an asset id (safe to pass to `useSyncExternalStore`). */
  getSnapshot(assetId: AssetId | string): SpriteSnapshot
  /** Starts loading the remote texture once (no-op when loading/loaded/disabled). */
  ensure(assetId: AssetId | string): void
  /** Calls {@link ensure} for each id. */
  preload(assetIds: readonly AssetId[]): void
  /** Loaded remote texture, or `null` when not (yet) loaded. */
  getRemoteTexture(assetId: AssetId | string): THREE.Texture | null
  /** Clears the cache (disposing remote textures) so assets can be retried. */
  reset(): void
}

interface SpriteEntry {
  readonly assetId: AssetId
  readonly source: SpriteSource
  status: "idle" | "loading" | "loaded" | "failed"
  remote: THREE.Texture | null
  fallbackResolved: boolean
  fallback: THREE.Texture | null
  snapshot: SpriteSnapshot
}

/**
 * Creates an isolated sprite store. The app uses one shared default store;
 * tests inject a fake loader, fallback provider and timers to verify the
 * load / swap / failure / timeout / cache / reset behaviour without WebGL.
 */
export function createSpriteStore(deps: SpriteStoreDeps): SpriteStore {
  const timeoutMs = deps.timeoutMs ?? SPRITE_LOAD_TIMEOUT_MS
  const load = deps.load
  const fallbackFor = deps.fallbackFor ?? proceduralFallbackFor
  const resolveSource =
    deps.resolveSource ?? ((assetId: AssetId) => resolveSpriteSource(assetId))
  const setTimer =
    deps.setTimer ??
    ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer =
    deps.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))

  const entries = new Map<AssetId, SpriteEntry>()
  const listeners = new Set<() => void>()
  let generation = 0

  function emit(): void {
    for (const listener of [...listeners]) listener()
  }

  function refresh(entry: SpriteEntry): void {
    if (!entry.fallbackResolved) {
      entry.fallbackResolved = true
      try {
        entry.fallback = fallbackFor(entry.assetId)
      } catch {
        entry.fallback = null
      }
    }
    const remote = entry.status === "loaded" ? entry.remote : null
    const texture = remote ?? entry.fallback
    entry.snapshot = {
      assetId: entry.assetId,
      texture,
      status: entry.status,
      source: remote ? "remote" : entry.fallback ? "procedural" : "none",
      sheet: entry.source.sheet,
    }
  }

  function getOrCreateEntry(assetId: AssetId): SpriteEntry {
    const existing = entries.get(assetId)
    if (existing) return existing
    const entry: SpriteEntry = {
      assetId,
      source: resolveSource(assetId),
      status: "idle",
      remote: null,
      fallbackResolved: false,
      fallback: null,
      snapshot: {
        assetId,
        texture: null,
        status: "idle",
        source: "none",
        sheet: null,
      },
    }
    refresh(entry)
    entries.set(assetId, entry)
    return entry
  }

  function fail(entry: SpriteEntry): void {
    entry.status = "failed"
    refresh(entry)
    emit()
  }

  function ensure(assetId: AssetId | string): void {
    if (!isAssetId(assetId)) return
    const entry = getOrCreateEntry(assetId)
    const url = entry.source.url
    if (entry.status !== "idle" || !url) return

    entry.status = "loading"
    refresh(entry)
    emit()

    const startedGeneration = generation
    let settled = false
    let timerActive = true
    // `stopTimer` is only invoked asynchronously, after the timer handle below
    // has been assigned.
    const stopTimer = (): void => {
      if (!timerActive) return
      timerActive = false
      clearTimer(timerHandle)
    }

    const timerHandle: unknown = setTimer(() => {
      timerActive = false
      if (settled || startedGeneration !== generation) return
      settled = true
      fail(entry)
    }, timeoutMs)

    let pending: Promise<THREE.Texture>
    try {
      pending = load(url)
    } catch (error) {
      pending = Promise.reject(error)
    }

    pending.then(
      (texture) => {
        if (settled) {
          safeDispose(texture)
          return
        }
        settled = true
        stopTimer()
        if (startedGeneration !== generation) {
          safeDispose(texture)
          return
        }
        configureSpriteTexture(texture)
        entry.remote = texture
        entry.status = "loaded"
        refresh(entry)
        emit()
      },
      () => {
        if (settled) return
        settled = true
        stopTimer()
        if (startedGeneration !== generation) return
        fail(entry)
      }
    )
  }

  function getSnapshot(assetId: AssetId | string): SpriteSnapshot {
    if (!isAssetId(assetId)) return UNKNOWN_SNAPSHOT
    return getOrCreateEntry(assetId).snapshot
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot,
    ensure,
    preload(assetIds) {
      for (const assetId of assetIds) ensure(assetId)
    },
    getRemoteTexture(assetId) {
      if (!isAssetId(assetId)) return null
      const entry = entries.get(assetId)
      return entry && entry.status === "loaded" ? entry.remote : null
    },
    reset() {
      generation += 1
      for (const entry of entries.values()) {
        if (entry.status === "loaded") safeDispose(entry.remote)
      }
      entries.clear()
      emit()
    },
  }
}

let defaultStore: SpriteStore | null = null

/** The shared app sprite store (created lazily on first use). */
export function getSpriteStore(): SpriteStore {
  if (!defaultStore) {
    defaultStore = createSpriteStore({
      load: defaultLoadSpriteTexture,
      fallbackFor: proceduralFallbackFor,
    })
  }
  return defaultStore
}

/** Clears the shared sprite cache so assets can be retried (tests / recovery). */
export function resetSpriteStore(): void {
  defaultStore?.reset()
}

// ── Sprite sheet framing ─────────────────────────────────────────────────────

let frameCache = new WeakMap<THREE.Texture, Map<string, THREE.Texture>>()
const frameClones = new Set<THREE.Texture>()

function clampFrameIndex(value: number, count: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(count - 1, Math.max(0, Math.trunc(value)))
}

/**
 * Returns the texture view for one sheet frame.
 *
 * - `texture === null` → `null`.
 * - Non-sheet textures → the texture itself (frame math is skipped).
 * - Sheet textures → a cached clone with `repeat = (1/cols, 1/rows)` and
 *   `offset = (col/cols, 1 − (row+1)/rows)` (top-left origin, `flipY = true`).
 *   Fractional/out-of-range coordinates are clamped into the grid; non-finite
 *   values map to frame 0.
 */
export function frameTexture(
  texture: THREE.Texture | null,
  sheet: SheetSpec | null,
  col: number,
  row: number
): THREE.Texture | null {
  if (!texture) return null
  if (!sheet || sheet.cols < 1 || sheet.rows < 1) return texture
  const c = clampFrameIndex(col, sheet.cols)
  const r = clampFrameIndex(row, sheet.rows)
  const key = `${c}:${r}`
  let frames = frameCache.get(texture)
  if (!frames) {
    frames = new Map()
    frameCache.set(texture, frames)
  }
  const cached = frames.get(key)
  if (cached) return cached
  const clone = texture.clone()
  clone.repeat.set(1 / sheet.cols, 1 / sheet.rows)
  clone.offset.set(c / sheet.cols, 1 - (r + 1) / sheet.rows)
  clone.needsUpdate = true
  frames.set(key, clone)
  frameClones.add(clone)
  return clone
}

/** Disposes every cached frame clone and clears the frame cache. */
export function clearSpriteFrameCache(): void {
  for (const clone of frameClones) safeDispose(clone)
  frameClones.clear()
  frameCache = new WeakMap()
}

// ── React hook ───────────────────────────────────────────────────────────────

/** Value returned by {@link useSprite}. */
export interface SpriteHandle {
  /** Remote texture if loaded, else the procedural fallback, else `null`. */
  readonly texture: THREE.Texture | null
  /** Cached sheet-frame view (see {@link frameTexture}); identity is stable. */
  frame(col: number, row: number): THREE.Texture | null
  readonly status: SpriteStatus
  readonly source: SpriteSourceKind
  readonly isSheet: boolean
}

/**
 * Subscribes a component to one sprite. Returns the procedural fallback
 * immediately, requests the remote texture after mount (once per asset,
 * shared by all callers) and re-renders when it arrives. Failures are silent.
 */
export function useSprite(assetId: AssetId): SpriteHandle {
  const store = getSpriteStore()
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe(onChange),
    [store]
  )
  const getSnapshot = useCallback(
    () => store.getSnapshot(assetId),
    [store, assetId]
  )
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  useEffect(() => {
    store.ensure(assetId)
  }, [store, assetId])

  const { texture, sheet, status, source } = snapshot
  const frame = useCallback(
    (col: number, row: number) => frameTexture(texture, sheet, col, row),
    [texture, sheet]
  )
  return useMemo<SpriteHandle>(
    () => ({ texture, frame, status, source, isSheet: sheet !== null }),
    [texture, frame, status, source, sheet]
  )
}

/** Re-exported for callers that only need the procedural-id type. */
export type { ProceduralId }
