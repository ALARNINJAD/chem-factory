/**
 * Client-side discoveries cache (design 04 §2 C6, §6.3, §10.2; cozy UX §3.3;
 * FE-4j).
 *
 * There is no recipes / discoveries endpoint. This module remembers the
 * materials *this browser* has discovered — owned/named/picked materials:
 * inventory (slots and aggregate list), named mixes, naming responses and
 * robot events (materials the player sold, which they owned) — and keeps a
 * small note list in `localStorage` under `chem-factory.discoveries.v2`.
 *
 * Economy v2: shop browsing is **not** a discovery. Market listings (admin
 * or other players' rows) are never recorded. The storage key/version was
 * bumped from v1 to v2 because v1 caches could contain market-only entries;
 * old v1 data is ignored (the player's owned inventory/mixes repopulate the
 * board on the next sync).
 *
 * Contract:
 * - One entry per `materialId` (deduped). Unnamed mixes (`material_id: 0`,
 *   `is_new: true`, empty name) are never recorded.
 * - Display order: favorites first, then latest discovery (`seenAt` desc,
 *   `order` desc as tie-break, `materialId` asc as the final deterministic
 *   key). `seenAt` is the discovery time and stays stable when a material is
 *   seen again, so polling never reshuffles the board; `lastSeenAt` tracks
 *   the most recent sighting and drives LRU eviction at `MAX_DISCOVERIES`
 *   (200 entries; least-recently-seen go first).
 * - Favorites: inventory, mixes and naming are authoritative (they are the
 *   caches `useToggleFavorite` patches optimistically and rolls back). Robot
 *   events can only add a favorite, never clear one.
 * - No invented totals: nothing here knows how many materials exist, so the
 *   board shows `DISCOVERIES {n}` with no denominator.
 * - Storage is best-effort: corrupted JSON/shape is ignored, malformed
 *   entries are dropped, and storage failures fall back to the in-memory
 *   cache without throwing.
 *
 * Pure TypeScript: no React / Three imports; `localStorage` is reached only
 * through the never-throwing helpers in `lib/storage`.
 */

import type {
  InventoryExport,
  LogoGrid,
  MaterialMeta,
  MaterialType,
  Mix,
  MixesResponse,
  RobotEventsResponse,
} from "@/api/types"
import { isValidLogoGrid, LOGO_SIZE } from "@/lib/logo"
import { readJson, removeKey, storageKey, writeJson } from "@/lib/storage"

/**
 * `chem-factory.discoveries.v2` — namespaced, versioned storage key (C6).
 * v2 drops the v1 cache (which could include browsed market listings); v1
 * keys are left untouched and ignored.
 */
export const DISCOVERIES_STORAGE_KEY = storageKey("discoveries", 2)

/** Envelope version stored next to `entries`; mismatches start empty. */
export const DISCOVERIES_STORAGE_VERSION = 2

/** LRU cap on stored discoveries (design 04 §6.3; cozy UX §3.3). */
export const MAX_DISCOVERIES = 200

/** Maximum notes pinned on the discovery board and listed by the card. */
export const MAX_PINNED_NOTES = 7

/**
 * Minimum gap before a re-observation bumps `lastSeenAt` (ms). Keeps 5–20 s
 * query polling from rewriting storage / notifying subscribers on every tick
 * while still keeping LRU eviction fresh to the minute.
 */
export const LAST_SEEN_RESOLUTION_MS = 60_000

/** Material type as stored in a discovery; `""` only for unknown meta. */
export type DiscoveryType = MaterialType | ""

/** Where a material sighting came from (owned/named/picked sources only). */
export type DiscoverySource =
  "inventory" | "mixes" | "naming" | "robotEvents"

/** One remembered material (design 04 §6.3 entry + timestamps/order). */
export interface DiscoveryEntry {
  materialId: number
  name: string
  type: DiscoveryType
  /** 10×10 lowercase `#rrggbb` grid, or `null` (badge falls back to sigil). */
  logo: LogoGrid | null
  favorite: boolean
  /** Material `sold_count` from the latest meta (monotonic, shown if > 0). */
  soldCount: number
  /**
   * Discovery time (epoch ms). Set once when the material is first recorded
   * and kept stable on re-observations; the "latest" sort key (design §6.3
   * `seenAt`).
   */
  seenAt: number
  /** Last time any source reported the material (epoch ms). LRU key. */
  lastSeenAt: number
  /** Monotonic discovery sequence; breaks ties within one millisecond. */
  order: number
}

/**
 * One deduped material sighting extracted from query data (see
 * {@link collectSeenMaterials}). Pure, serializable data.
 */
export interface MaterialObservation {
  materialId: number
  name: string
  type: DiscoveryType
  logo: LogoGrid | null
  favorite: boolean
  soldCount: number
  /**
   * `true` when `favorite` comes from inventory/mixes/naming; `false` when
   * the material was only seen in robot events (favorite may then only turn
   * on, never off).
   */
  favoriteAuthoritative: boolean
}

/**
 * Query data accepted by {@link collectSeenMaterials} (all optional). Market
 * listings are deliberately absent: browsing the shop is not a discovery
 * (economy v2).
 */
export interface DiscoverySources {
  /** `qk.inventory` data: filled slots and/or the aggregate list (owned). */
  inventory?: Pick<InventoryExport, "slots" | "inventory_list"> | null
  /** `qk.mixes` data: named mixes are recorded, unnamed ones skipped. */
  mixes?: Pick<MixesResponse, "mixes"> | null
  /** `qk.robotEvents` data: seller pickup notices (materials you owned). */
  robotEvents?: Pick<RobotEventsResponse, "events"> | null
  /** Extra named mixes, e.g. the `Mix` returned by a naming response. */
  namedMixes?: readonly Mix[] | null
}

/** Single-material input for {@link recordDiscovery}. */
export interface DiscoveryInput {
  materialId: number
  name: string
  type?: string | null
  logo?: unknown
  favorite?: boolean
  soldCount?: number
}

/** Options shared by the writing helpers (clock override for tests). */
export interface DiscoveryWriteOptions {
  /** Clock override (epoch ms); defaults to `Date.now()`. */
  now?: number
}

/** Options for {@link mergeDiscoveries} (pure). */
export interface MergeOptions extends DiscoveryWriteOptions {
  /** Entry cap; defaults to {@link MAX_DISCOVERIES}. */
  maxEntries?: number
}

const MATERIAL_TYPE_SET: ReadonlySet<string> = new Set([
  "solid",
  "gas",
  "liquid",
])

/** Shared empty snapshot (never mutated; safe for `useSyncExternalStore`). */
export const EMPTY_DISCOVERIES: readonly DiscoveryEntry[] = Object.freeze([])

// ---------------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------------

function normalizeName(name: unknown): string {
  return typeof name === "string" ? name.trim() : ""
}

function normalizeType(type: unknown): DiscoveryType {
  return typeof type === "string" && MATERIAL_TYPE_SET.has(type)
    ? (type as MaterialType)
    : ""
}

function normalizeLogo(logo: unknown): LogoGrid | null {
  if (!isValidLogoGrid(logo)) return null
  return logo.map((row) => row.map((cell) => cell.toLowerCase()))
}

function sameLogo(a: LogoGrid | null, b: LogoGrid | null): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  for (let row = 0; row < LOGO_SIZE; row++) {
    for (let col = 0; col < LOGO_SIZE; col++) {
      if (a[row][col] !== b[row][col]) return false
    }
  }
  return true
}

function toNonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0
}

function toTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
}

// ---------------------------------------------------------------------------
// Collecting sightings (pure)
// ---------------------------------------------------------------------------

function observeFromMeta(
  materialId: unknown,
  name: unknown,
  meta: MaterialMeta,
  source: DiscoverySource
): MaterialObservation | null {
  if (
    typeof materialId !== "number" ||
    !Number.isInteger(materialId) ||
    materialId <= 0
  ) {
    return null
  }
  const cleanName = normalizeName(name)
  if (cleanName === "") return null
  return {
    materialId,
    name: cleanName,
    type: normalizeType(meta.material_type),
    logo: normalizeLogo(meta.material_logo),
    favorite: meta.favorite === true,
    soldCount: toNonNegativeInt(meta.sold_count),
    favoriteAuthoritative: source !== "robotEvents",
  }
}

function observeFromMix(
  mix: Mix,
  source: "mixes" | "naming"
): MaterialObservation | null {
  // Unnamed mixes carry zeroed meta (`material_id: 0`, empty name, is_new).
  if (mix.is_new === true) return null
  return observeFromMeta(mix.material_id, mix.material_name, mix, source)
}

interface ObservationAccumulator {
  materialId: number
  name: string
  type: DiscoveryType
  logo: LogoGrid | null
  hasAuthoritativeFavorite: boolean
  authoritativeFavorite: boolean
  eventFavorite: boolean
  soldCount: number
}

function accumulate(
  target: ObservationAccumulator,
  obs: MaterialObservation
): void {
  if (target.name === "" && obs.name !== "") target.name = obs.name
  if (target.type === "" && obs.type !== "") target.type = obs.type
  if (target.logo === null && obs.logo !== null) target.logo = obs.logo
  if (obs.favoriteAuthoritative) {
    target.hasAuthoritativeFavorite = true
    target.authoritativeFavorite = target.authoritativeFavorite || obs.favorite
  } else {
    target.eventFavorite = target.eventFavorite || obs.favorite
  }
  target.soldCount = Math.max(target.soldCount, obs.soldCount)
}

/**
 * Extracts one deduped observation per material from any combination of
 * inventory (slots + aggregate list), named mixes, extra named mixes (naming
 * responses) and robot events. Market listings are never a source: only
 * materials the player owns, named or picked count as discoveries.
 *
 * Rules:
 * - Empty inventory slots, unnamed mixes (`is_new: true` or `material_id <= 0`)
 *   and entries without a name are skipped.
 * - Logos are validated (10×10 hex grid, lowercased) or stored as `null`.
 * - Duplicate sightings collapse into one observation: first non-empty
 *   name/type/logo wins, `soldCount` is the max, and `favorite` is
 *   authoritative when any non-robot source saw the material
 *   (`favorite = any authoritative favorite`), otherwise robot events may
 *   only turn it on.
 * - Output order is deterministic: inventory slots, inventory list, mixes,
 *   named mixes, robot events (first appearance of each material).
 */
export function collectSeenMaterials(
  sources: DiscoverySources
): MaterialObservation[] {
  const byId = new Map<number, ObservationAccumulator>()

  const add = (obs: MaterialObservation | null) => {
    if (obs === null) return
    const existing = byId.get(obs.materialId)
    if (existing !== undefined) {
      accumulate(existing, obs)
      return
    }
    byId.set(obs.materialId, {
      materialId: obs.materialId,
      name: obs.name,
      type: obs.type,
      logo: obs.logo,
      hasAuthoritativeFavorite: obs.favoriteAuthoritative,
      authoritativeFavorite: obs.favoriteAuthoritative && obs.favorite,
      eventFavorite: !obs.favoriteAuthoritative && obs.favorite,
      soldCount: obs.soldCount,
    })
  }

  for (const slot of sources.inventory?.slots ?? []) {
    add(
      observeFromMeta(slot.material_id, slot.material_name, slot, "inventory")
    )
  }
  for (const item of sources.inventory?.inventory_list ?? []) {
    add(
      observeFromMeta(item.material_id, item.material_name, item, "inventory")
    )
  }
  for (const mix of sources.mixes?.mixes ?? []) {
    add(observeFromMix(mix, "mixes"))
  }
  for (const mix of sources.namedMixes ?? []) {
    add(observeFromMix(mix, "naming"))
  }
  for (const event of sources.robotEvents?.events ?? []) {
    add(
      observeFromMeta(
        event.material_id,
        event.material_name,
        event,
        "robotEvents"
      )
    )
  }

  return Array.from(byId.values(), (acc) => ({
    materialId: acc.materialId,
    name: acc.name,
    type: acc.type,
    logo: acc.logo,
    favorite: acc.hasAuthoritativeFavorite
      ? acc.authoritativeFavorite
      : acc.eventFavorite,
    soldCount: acc.soldCount,
    favoriteAuthoritative: acc.hasAuthoritativeFavorite,
  }))
}

// ---------------------------------------------------------------------------
// Ordering, merging and eviction (pure)
// ---------------------------------------------------------------------------

/**
 * Display order (C6 / design §6.3): favorites first, then latest discovery
 * (`seenAt` desc), newest recorded first within one millisecond (`order`
 * desc), then `materialId` asc for a deterministic total order. Returns a new
 * array; entry objects are not cloned.
 */
export function sortDiscoveries(
  entries: readonly DiscoveryEntry[]
): DiscoveryEntry[] {
  return [...entries].sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
    if (a.seenAt !== b.seenAt) return b.seenAt - a.seenAt
    if (a.order !== b.order) return b.order - a.order
    return a.materialId - b.materialId
  })
}

/**
 * Up to `max` notes for the discovery board: favorites first, then latest
 * (same order as {@link sortDiscoveries}). Pure; defaults to the cached
 * entries and {@link MAX_PINNED_NOTES} (7).
 */
export function pinnedNotes(
  entries: readonly DiscoveryEntry[] = readDiscoveries(),
  max: number = MAX_PINNED_NOTES
): DiscoveryEntry[] {
  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0
  if (limit === 0) return []
  return sortDiscoveries(entries).slice(0, limit)
}

/** Keeps the `maxEntries` most recently seen entries (LRU eviction). */
function evictLeastRecentlySeen(
  entries: readonly DiscoveryEntry[],
  maxEntries: number
): DiscoveryEntry[] {
  if (entries.length <= maxEntries) return [...entries]
  const ranked = [...entries].sort(
    (a, b) =>
      a.lastSeenAt - b.lastSeenAt ||
      a.seenAt - b.seenAt ||
      a.order - b.order ||
      a.materialId - b.materialId
  )
  return maxEntries <= 0 ? [] : ranked.slice(ranked.length - maxEntries)
}

function mergeObservation(
  prev: DiscoveryEntry,
  obs: MaterialObservation,
  now: number
): DiscoveryEntry {
  const name = obs.name !== "" ? obs.name : prev.name
  const type = obs.type !== "" ? obs.type : prev.type
  const logo =
    obs.logo === null
      ? prev.logo
      : sameLogo(prev.logo, obs.logo)
        ? prev.logo
        : obs.logo
  const favorite = obs.favoriteAuthoritative
    ? obs.favorite
    : prev.favorite || obs.favorite
  const soldCount = Math.max(prev.soldCount, obs.soldCount)
  const lastSeenAt =
    now - prev.lastSeenAt >= LAST_SEEN_RESOLUTION_MS ? now : prev.lastSeenAt

  if (
    name === prev.name &&
    type === prev.type &&
    logo === prev.logo &&
    favorite === prev.favorite &&
    soldCount === prev.soldCount &&
    lastSeenAt === prev.lastSeenAt
  ) {
    // Reuse the existing object so unchanged polls never write or notify.
    return prev
  }
  return { ...prev, name, type, logo, favorite, soldCount, lastSeenAt }
}

/**
 * Pure merge of `observations` into `existing` at clock `now`.
 *
 * - New materials get `seenAt = lastSeenAt = now` and the next `order`.
 * - Known materials keep `seenAt`/`order`; name/type/logo/soldCount follow the
 *   latest sighting, `favorite` follows authoritative sources (robot events
 *   only turn it on), and `lastSeenAt` bumps at most once per
 *   {@link LAST_SEEN_RESOLUTION_MS}.
 * - Unchanged entries are returned by reference (cheap change detection).
 * - After merging, the least-recently-seen entries are dropped past the cap
 *   (`maxEntries`, default {@link MAX_DISCOVERIES}).
 *
 * Returns a new array in display order ({@link sortDiscoveries}).
 */
export function mergeDiscoveries(
  existing: readonly DiscoveryEntry[],
  observations: readonly MaterialObservation[],
  options: MergeOptions = {}
): DiscoveryEntry[] {
  const now = options.now ?? Date.now()
  const cap = Math.max(0, Math.floor(options.maxEntries ?? MAX_DISCOVERIES))
  const byId = new Map<number, DiscoveryEntry>()
  let maxOrder = 0
  for (const entry of existing) {
    if (!byId.has(entry.materialId)) byId.set(entry.materialId, entry)
    if (entry.order > maxOrder) maxOrder = entry.order
  }

  for (const obs of observations) {
    if (
      !Number.isInteger(obs.materialId) ||
      obs.materialId <= 0 ||
      normalizeName(obs.name) === ""
    ) {
      continue
    }
    const prev = byId.get(obs.materialId)
    if (prev === undefined) {
      maxOrder += 1
      byId.set(obs.materialId, {
        materialId: obs.materialId,
        name: obs.name,
        type: obs.type,
        logo: obs.logo,
        favorite: obs.favorite,
        soldCount: obs.soldCount,
        seenAt: now,
        lastSeenAt: now,
        order: maxOrder,
      })
      continue
    }
    const next = mergeObservation(prev, obs, now)
    if (next !== prev) byId.set(obs.materialId, next)
  }

  const merged = evictLeastRecentlySeen(Array.from(byId.values()), cap)
  return sortDiscoveries(merged)
}

// ---------------------------------------------------------------------------
// In-memory cache + localStorage persistence
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function sanitizeEntry(value: unknown): DiscoveryEntry | null {
  if (!isRecord(value)) return null
  const materialId = value.materialId
  if (
    typeof materialId !== "number" ||
    !Number.isInteger(materialId) ||
    materialId <= 0
  ) {
    return null
  }
  const name = normalizeName(value.name)
  if (name === "") return null
  const seenAt = toTimestamp(value.seenAt)
  if (seenAt === null) return null
  const lastSeenRaw = toTimestamp(value.lastSeenAt)
  const orderRaw = toTimestamp(value.order)
  return {
    materialId,
    name,
    type: normalizeType(value.type),
    logo: normalizeLogo(value.logo),
    favorite: value.favorite === true,
    soldCount: toNonNegativeInt(value.soldCount),
    seenAt,
    lastSeenAt: lastSeenRaw === null ? seenAt : Math.max(lastSeenRaw, seenAt),
    order: orderRaw === null ? 0 : Math.floor(orderRaw),
  }
}

/** Reads + validates the stored envelope; any corruption yields `[]`. */
function loadFromStorage(): DiscoveryEntry[] {
  const raw = readJson<unknown>(DISCOVERIES_STORAGE_KEY, null)
  if (
    !isRecord(raw) ||
    raw.version !== DISCOVERIES_STORAGE_VERSION ||
    !Array.isArray(raw.entries)
  ) {
    return []
  }
  const seen = new Set<number>()
  const entries: DiscoveryEntry[] = []
  for (const item of raw.entries) {
    const entry = sanitizeEntry(item)
    if (entry === null || seen.has(entry.materialId)) continue
    seen.add(entry.materialId)
    entries.push(entry)
  }
  return sortDiscoveries(evictLeastRecentlySeen(entries, MAX_DISCOVERIES))
}

let cache: readonly DiscoveryEntry[] | null = null
const listeners = new Set<() => void>()

function currentEntries(): readonly DiscoveryEntry[] {
  if (cache === null) cache = loadFromStorage()
  return cache
}

function persist(entries: readonly DiscoveryEntry[]): void {
  // Best-effort: when storage is unavailable/quota-full the in-memory cache
  // still serves the current session.
  writeJson(DISCOVERIES_STORAGE_KEY, {
    version: DISCOVERIES_STORAGE_VERSION,
    entries,
  })
}

function notify(): void {
  for (const listener of Array.from(listeners)) listener()
}

function sameEntries(
  a: readonly DiscoveryEntry[],
  b: readonly DiscoveryEntry[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function applyObservations(
  observations: readonly MaterialObservation[],
  options: DiscoveryWriteOptions
): DiscoveryEntry[] {
  const current = currentEntries()
  if (observations.length === 0) return current as DiscoveryEntry[]
  const next = mergeDiscoveries(current, observations, options)
  if (sameEntries(current, next)) return current as DiscoveryEntry[]
  cache = next
  persist(next)
  notify()
  return next
}

// ---------------------------------------------------------------------------
// Public store API
// ---------------------------------------------------------------------------

/**
 * Current discoveries in display order (favorites first, then latest).
 * Lazily loads from `localStorage` once; the returned array reference is
 * stable until the cache changes, so it is safe for `useSyncExternalStore`.
 * Treat the result as read-only.
 */
export function readDiscoveries(): DiscoveryEntry[] {
  return currentEntries() as DiscoveryEntry[]
}

/**
 * Subscribes to cache changes (record, clear, favorite sync). Returns an
 * unsubscribe function. Compatible with `useSyncExternalStore(subscribe, …)`.
 */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Records every discovered material in the given query data (inventory slots
 * + list, named mixes, optional naming responses, robot events — never
 * market listings). Writes + notifies only when something actually changed,
 * so it is safe to call on every poll. Returns the current entries.
 */
export function recordDiscoveriesFromSources(
  sources: DiscoverySources,
  options: DiscoveryWriteOptions = {}
): DiscoveryEntry[] {
  return applyObservations(collectSeenMaterials(sources), options)
}

/**
 * Records a single named material (design §6.3 `recordDiscovery`). Invalid
 * ids/names are ignored. Returns the current entries.
 */
export function recordDiscovery(
  input: DiscoveryInput,
  options: DiscoveryWriteOptions = {}
): DiscoveryEntry[] {
  if (!Number.isInteger(input.materialId) || input.materialId <= 0) {
    return currentEntries() as DiscoveryEntry[]
  }
  const name = normalizeName(input.name)
  if (name === "") return currentEntries() as DiscoveryEntry[]
  return applyObservations(
    [
      {
        materialId: input.materialId,
        name,
        type: normalizeType(input.type),
        logo: normalizeLogo(input.logo),
        favorite: input.favorite === true,
        soldCount: toNonNegativeInt(input.soldCount),
        favoriteAuthoritative: true,
      },
    ],
    options
  )
}

/**
 * Records the named `Mix` returned by a naming response (`PATCH
 * /mixer/new`). Unnamed mixes are ignored. Returns the current entries.
 */
export function recordMixDiscovery(
  mix: Mix,
  options: DiscoveryWriteOptions = {}
): DiscoveryEntry[] {
  const observation = observeFromMix(mix, "naming")
  return applyObservations(observation === null ? [] : [observation], options)
}

/**
 * Syncs the cached favorite flag for one already-discovered material
 * (optimistic toggle, rollback, or server reconcile). Unknown ids are
 * ignored. Returns `true` when the flag changed.
 */
export function setDiscoveryFavorite(
  materialId: number,
  favorite: boolean
): boolean {
  const current = currentEntries()
  const existing = current.find((entry) => entry.materialId === materialId)
  if (existing === undefined || existing.favorite === favorite) return false
  const next = sortDiscoveries(
    current.map((entry) =>
      entry.materialId === materialId ? { ...entry, favorite } : entry
    )
  )
  cache = next
  persist(next)
  notify()
  return true
}

/**
 * Forgets every discovery on this device: removes the storage key and
 * notifies subscribers. When the key is gone the next read starts from empty
 * storage (so a later `localStorage` seed is picked up again); if removal
 * fails the in-memory cache is emptied and stays authoritative.
 */
export function clearDiscoveries(): void {
  cache = removeKey(DISCOVERIES_STORAGE_KEY) ? null : EMPTY_DISCOVERIES
  notify()
}
