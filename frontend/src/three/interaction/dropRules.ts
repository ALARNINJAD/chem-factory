/**
 * Pure drop-rule matrix for hub drag/drop (design 04 §8.1–8.2, FE-3a; UX §4.1,
 * §4.3, §4.6, §5).
 *
 * No React / Three / DOM / store-runtime imports: the snapshot is injected, so
 * the matrix is deterministic and unit-testable. Target ids are the canonical
 * `DropTargetId` shared with `game.store.ts` and `three/anchors.ts`:
 * `shelves | stall | mixer-1..4`.
 *
 * Matrix (§8.2):
 * | source → target      | ok when                                                          |
 * |----------------------|------------------------------------------------------------------|
 * | slot → mixer-n       | owned && idle (active_mix === null) && free well && stock covers  |
 * |                      | the resulting draft (A === B consumes 2 × amount)                |
 * | slot → stall         | slot still holds the material (opens Sell prefilled; stall-full   |
 * |                      | is handled inline by the Sell tab, §C4)                          |
 * | result → shelves     | mix ready (active_mix.mix_id === mixId, or legacy mixer_id null   |
 * |                      | and ready_at passed) && the whole amount fits the shelves         |
 * | anything else        | never → `That doesn’t go there.`                                 |
 *
 * Every allowed drop returns an actionable {@link DropIntent}; every rejection
 * carries a stable {@link DropErrorCode} plus human toast copy in `reason`
 * (design field) and its alias `message` (brief field).
 */
import type { MarketExport, Mix, MixerState, SlotItem } from "@/api/types"
import { sectionOfSlot } from "@/lib/container"
import type {
  DragSource,
  Draft,
  DropTargetId,
  MixerSlot,
  Selection,
} from "@/stores/game.store"

export type { DragSource, DropTargetId } from "@/stores/game.store"

// ── Target ids ───────────────────────────────────────────────────────────────

/** The four mixer drop targets in slot order. */
export const MIXER_DROP_TARGETS = [
  "mixer-1",
  "mixer-2",
  "mixer-3",
  "mixer-4",
] as const satisfies readonly DropTargetId[]

export type MixerDropTargetId = (typeof MIXER_DROP_TARGETS)[number]

/** Every drop target in canonical order (shelves, stall, mixers 1–4). */
export const DROP_TARGET_IDS = [
  "shelves",
  "stall",
  ...MIXER_DROP_TARGETS,
] as const satisfies readonly DropTargetId[]

const DROP_TARGET_SET: ReadonlySet<string> = new Set(DROP_TARGET_IDS)

/** True when `value` is one of the six drop targets. */
export function isDropTargetId(value: unknown): value is DropTargetId {
  return typeof value === "string" && DROP_TARGET_SET.has(value)
}

/** True for `mixer-1` … `mixer-4`. */
export function isMixerDropTarget(value: unknown): value is MixerDropTargetId {
  return (
    typeof value === "string" &&
    (MIXER_DROP_TARGETS as readonly string[]).includes(value)
  )
}

/** Mixer slot (1–4) of a `mixer-n` target, else `null`. */
export function mixerSlotOfTarget(target: DropTargetId): MixerSlot | null {
  if (!isMixerDropTarget(target)) return null
  return Number(target.slice("mixer-".length)) as MixerSlot
}

// ── Snapshot & result types ──────────────────────────────────────────────────

/**
 * Everything `canDrop` reads (design §8.2 `DropSnapshot`). Collections may be
 * stale mid-drag: the rules fail closed (`stale_source`, `mix_not_ready`).
 */
export interface DropSnapshot {
  /** Inventory slots (empty slots included). */
  readonly slots: readonly SlotItem[]
  /** Always four mixer states, slot 1..4. */
  readonly mixers: readonly MixerState[]
  /** Mix details (amount / readiness / naming state). */
  readonly mixes: readonly Mix[]
  /** Market export (not needed to allow `slot → stall`; kept per §8.2). */
  readonly market: MarketExport
  /** Per-mixer session drafts keyed by slot; missing key = empty draft. */
  readonly drafts: Readonly<Record<number, Draft>>
  /** Touch/tap-to-pick selection; informational only, never blocks a drag. */
  readonly selection?: Selection | null
  /**
   * "Now" in epoch ms for legacy-mix readiness (`ready_at`). Defaults to
   * `Date.now()`; pass it explicitly for deterministic results.
   */
  readonly now?: number
}

/** Stable rejection codes (one per invalid-drop case in §8.2 + stale data). */
export type DropErrorCode =
  /** Never-allowed source → target pair, unknown target, missing mixer state. */
  | "invalid_target"
  /** Owned check failed: `Mixer {n} is locked — unlock it for {cost} coins.` */
  | "mixer_locked"
  /** `active_mix.status === "mixing"` (includes local finishing): busy. */
  | "mixer_busy"
  /** `active_mix.status === "ready"`: collect the ready brew first. */
  | "mixer_ready"
  /** Draft wells A and B are both filled. */
  | "wells_full"
  /** Owned quantity cannot cover the draft after this drop (A === B → 2×). */
  | "insufficient_stock"
  /** Result does not fit the shelves (partial slots + empty slots). */
  | "shelves_full"
  /** Result source is not server-ready, or its mix record is unavailable. */
  | "mix_not_ready"
  /** Dragged shelf slot no longer holds that material (inventory refetched). */
  | "stale_source"

/** Invoker station for drops that open a layer from a shelf slot (§8.2). */
export type ShelfInvoker = "shelf-1" | "shelf-2" | "shelf-3" | "shelf-4"

/** Invoker station for result drops that open the naming layer. */
export type MixerInvoker = `mixer-${MixerSlot}`

/**
 * Actionable result of an allowed drop. FE-3c executes it:
 * - `fillDraft`: `setDraft(mixerId, draftPatch)` + `openLayer({kind:'mixer', slot: mixerId, invoker})`
 * - `pickResult`: `pickMix({id: mixId})`
 * - `nameResult`: `openLayer({kind:'name', mixId, mode:'pick', invoker})`
 * - `openSell`: `openLayer({kind:'market', tab:'sell', materialId, invoker})`
 */
export type DropIntent =
  | {
      readonly kind: "fillDraft"
      readonly mixerId: MixerSlot
      readonly materialId: number
      readonly slotIndex: number
      /** Well this drop fills (`a` when A was empty, otherwise `b`). */
      readonly well: "a" | "b"
      /** Patch for `setDraft(mixerId, patch)` — only the chosen well. */
      readonly draftPatch: { readonly a: number } | { readonly b: number }
      readonly invoker: ShelfInvoker
      /** Live-region copy, e.g. "Glowmoss added to Mixer 1 as Ingredient A. …". */
      readonly announce: string
    }
  | {
      readonly kind: "pickResult"
      readonly mixerId: number
      readonly mixId: number
      readonly materialId: number
      readonly amount: number
    }
  | {
      readonly kind: "nameResult"
      readonly mixerId: number
      readonly mixId: number
      readonly mode: "pick"
      readonly invoker: MixerInvoker
    }
  | {
      readonly kind: "openSell"
      readonly materialId: number
      readonly slotIndex: number
      readonly invoker: ShelfInvoker
    }

export interface DropAllowed {
  readonly ok: true
  readonly intent: DropIntent
}

export interface DropRejected {
  readonly ok: false
  readonly code: DropErrorCode
  /** Toast/live-region copy (design §8.2 field). */
  readonly reason: string
  /** Alias of `reason` (brief field). */
  readonly message: string
}

export type DropResult = DropAllowed | DropRejected

// ── Copy constants (exact §8.2 / UX §4.1 strings) ────────────────────────────

const COPY_WRONG_TARGET = "That doesn\u2019t go there."
const COPY_BUSY = "That cauldron is busy."
const COPY_COLLECT_FIRST = "Collect the ready brew first."
const COPY_WELLS_FULL = "Both wells are full. Remove one first."
const COPY_SHELVES_FULL =
  "Your shelves are full \u2014 sell something or unlock a shelf."
const COPY_NOT_READY = "That brew isn\u2019t ready yet."
const COPY_STALE_SOURCE =
  "Your shelves changed \u2014 that item isn\u2019t there anymore."

const MIX_AMOUNT_MIN = 1
const MIX_AMOUNT_MAX = 10
const DEFAULT_DRAFT_AMOUNT = 1

function reject(code: DropErrorCode, reason: string): DropRejected {
  return { ok: false, code, reason, message: reason }
}

// ── Pure helpers (also exported for FE-3c / FE-4b reuse) ─────────────────────

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/** A filled ingredient well, or `null` for an empty/invalid well. */
function ingredientOrNull(value: unknown): number | null {
  return isPositiveInt(value) ? value : null
}

/** Draft amount clamped exactly like `game.store.setDraft` (1..10, default 1). */
function normalizeDraftAmount(amount: unknown): number {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return DEFAULT_DRAFT_AMOUNT
  }
  return Math.min(MIX_AMOUNT_MAX, Math.max(MIX_AMOUNT_MIN, Math.round(amount)))
}

/** Usable capacity of a slot (`0` when missing/invalid → fails closed). */
function slotCapacity(slot: SlotItem): number {
  return typeof slot.capacity === "number" &&
    Number.isFinite(slot.capacity) &&
    slot.capacity > 0
    ? slot.capacity
    : 0
}

/** True for an empty inventory slot (`material_id: null`, no amount). */
function isEmptySlot(slot: SlotItem): boolean {
  return (
    slot.material_id === null &&
    !(typeof slot.amount === "number" && slot.amount > 0)
  )
}

/** Total owned units of `materialId` across all slots. */
export function ownedQuantity(
  slots: readonly SlotItem[],
  materialId: number
): number {
  let total = 0
  for (const slot of slots) {
    if (slot.material_id !== materialId) continue
    if (
      typeof slot.amount === "number" &&
      Number.isFinite(slot.amount) &&
      slot.amount > 0
    ) {
      total += slot.amount
    }
  }
  return total
}

/**
 * Server slot rule (§8.2, UX §4.1 step 9): can the whole `amount` of
 * `materialId` be placed? Matching partial slots (`amount < capacity`, never
 * overfull ones) absorb part of it in ascending `slot_index` order, then empty
 * slots take the rest. `materialId === null` = a NEW/unnamed material: only
 * empty slots may be used (unnamed results therefore need an empty slot).
 */
export function canFitSlots(
  slots: readonly SlotItem[],
  materialId: number | null,
  amount: number
): boolean {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return false
  }
  const ordered = [...slots].sort((a, b) => a.slot_index - b.slot_index)
  let remaining = amount

  if (materialId !== null && isPositiveInt(materialId)) {
    for (const slot of ordered) {
      if (slot.material_id !== materialId) continue
      const capacity = slotCapacity(slot)
      if (!(capacity > slot.amount) || !(slot.amount > 0)) continue
      remaining -= capacity - slot.amount
      if (remaining <= 0) return true
    }
  }

  for (const slot of ordered) {
    if (!isEmptySlot(slot)) continue
    remaining -= slotCapacity(slot)
    if (remaining <= 0) return true
  }
  return remaining <= 0
}

/** Invoker for a shelf-slot drop: section of the slot clamped to shelf 1–4. */
export function shelfInvoker(slotIndex: number): ShelfInvoker {
  const section = sectionOfSlot(slotIndex) ?? 1
  const clamped = Math.min(4, Math.max(1, section))
  return `shelf-${clamped}` as ShelfInvoker
}

/** Invoker for a mixer result drop (`mixer-n`; invalid ids fall back to 1). */
export function mixerInvoker(mixerId: number): MixerInvoker {
  const slot: MixerSlot =
    mixerId === 2 || mixerId === 3 || mixerId === 4 ? mixerId : 1
  return `mixer-${slot}`
}

/** True for a result the player still has to name (`isNew` or no material). */
function isUnnamedResult(
  source: Extract<DragSource, { kind: "result" }>,
  mix: Mix
): boolean {
  return (
    source.isNew ||
    source.materialId === null ||
    source.materialId <= 0 ||
    mix.is_new ||
    mix.material_id <= 0
  )
}

/**
 * Readiness of a dragged result (§8.2):
 * - legacy mix (`mixer_id === null`, occupies no cauldron): `ready_at` passed
 *   (falls back to `remaining_seconds <= 0` when `ready_at` is unparseable);
 * - mixer mix: that mixer's `active_mix.mix_id === mixId` and server status
 *   `ready` (a locally "finishing" mixing job is NOT ready).
 */
function isResultReady(
  source: Extract<DragSource, { kind: "result" }>,
  mix: Mix,
  snapshot: DropSnapshot
): boolean {
  if (mix.mixer_id === null) {
    const readyAt = Date.parse(mix.ready_at)
    if (Number.isFinite(readyAt)) {
      return readyAt <= (snapshot.now ?? Date.now())
    }
    return (
      typeof mix.remaining_seconds === "number" && mix.remaining_seconds <= 0
    )
  }
  const mixer = snapshot.mixers.find((m) => m.slot === source.mixerId)
  const active = mixer?.active_mix ?? null
  return (
    active !== null &&
    active.mix_id === source.mixId &&
    active.status === "ready"
  )
}

// ── Matrix branches ──────────────────────────────────────────────────────────

type SlotSource = Extract<DragSource, { kind: "slot" }>
type ResultSource = Extract<DragSource, { kind: "result" }>

function canDropSlotOnMixer(
  source: SlotSource,
  slotItem: SlotItem,
  slot: MixerSlot,
  snapshot: DropSnapshot
): DropResult {
  const mixer = snapshot.mixers.find((m) => m.slot === slot)
  if (!mixer) return reject("invalid_target", COPY_WRONG_TARGET)

  if (!mixer.owned) {
    const cost = mixer.purchase_cost
    const copy =
      typeof cost === "number" && Number.isFinite(cost) && cost >= 0
        ? `Mixer ${slot} is locked \u2014 unlock it for ${cost} coins.`
        : `Mixer ${slot} is locked.`
    return reject("mixer_locked", copy)
  }

  const active = mixer.active_mix
  if (active !== null && active !== undefined) {
    return active.status === "ready"
      ? reject("mixer_ready", COPY_COLLECT_FIRST)
      : reject("mixer_busy", COPY_BUSY)
  }

  const draft = snapshot.drafts?.[slot]
  const a = ingredientOrNull(draft?.a)
  const b = ingredientOrNull(draft?.b)
  if (a !== null && b !== null) return reject("wells_full", COPY_WELLS_FULL)

  const well: "a" | "b" = a === null ? "a" : "b"
  const nextA = well === "a" ? source.materialId : a
  const nextB = well === "b" ? source.materialId : b
  const amount = normalizeDraftAmount(draft?.amount)

  // Same ingredient in both wells is allowed and consumes 2 × amount (UX §4.1).
  const uses =
    Number(nextA === source.materialId) + Number(nextB === source.materialId)
  const required = amount * uses
  const owned = ownedQuantity(snapshot.slots, source.materialId)
  const name =
    (slotItem.material_name ?? "").trim() ||
    (
      snapshot.slots.find((s) => s.material_id === source.materialId)
        ?.material_name ?? ""
    ).trim() ||
    "that ingredient"

  if (owned < required) {
    const reason =
      uses >= 2
        ? `Using ${name} twice needs ${required} \u2014 you only have ${owned}.`
        : `You only have ${owned} of ${name} \u2014 this needs ${required}.`
    return reject("insufficient_stock", reason)
  }

  const announce =
    well === "a"
      ? `${name} added to Mixer ${slot} as Ingredient A. Add a second ingredient.`
      : `${name} added to Mixer ${slot} as Ingredient B. Ready to start mixing.`

  return {
    ok: true,
    intent: {
      kind: "fillDraft",
      mixerId: slot,
      materialId: source.materialId,
      slotIndex: source.slotIndex,
      well,
      draftPatch:
        well === "a" ? { a: source.materialId } : { b: source.materialId },
      invoker: shelfInvoker(source.slotIndex),
      announce,
    },
  }
}

function canDropResultOnShelves(
  source: ResultSource,
  snapshot: DropSnapshot
): DropResult {
  const mix = snapshot.mixes.find((m) => m.id === source.mixId)
  if (!mix) return reject("mix_not_ready", COPY_NOT_READY)
  if (!isResultReady(source, mix, snapshot)) {
    return reject("mix_not_ready", COPY_NOT_READY)
  }
  const amount = mix.amount
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return reject("mix_not_ready", COPY_NOT_READY)
  }

  const unnamed = isUnnamedResult(source, mix)
  // Unnamed results need an empty slot; named ones follow the slot rule.
  const fitId = unnamed ? null : source.materialId
  if (!canFitSlots(snapshot.slots, fitId, amount)) {
    return reject("shelves_full", COPY_SHELVES_FULL)
  }

  if (unnamed) {
    return {
      ok: true,
      intent: {
        kind: "nameResult",
        mixerId: source.mixerId,
        mixId: source.mixId,
        mode: "pick",
        invoker: mixerInvoker(source.mixerId),
      },
    }
  }

  return {
    ok: true,
    intent: {
      kind: "pickResult",
      mixerId: source.mixerId,
      mixId: source.mixId,
      materialId: source.materialId as number,
      amount,
    },
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Pure drop matrix (design §8.2). Never throws: malformed sources/targets and
 * stale snapshots return `{ ok: false }` with copy.
 */
export function canDrop(
  source: DragSource,
  target: DropTargetId,
  snapshot: DropSnapshot
): DropResult {
  if (source.kind === "slot") {
    if (!isPositiveInt(source.materialId) || !isPositiveInt(source.slotIndex)) {
      return reject("stale_source", COPY_STALE_SOURCE)
    }
    const slotItem = snapshot.slots.find(
      (s) =>
        s.slot_index === source.slotIndex &&
        s.material_id === source.materialId &&
        typeof s.amount === "number" &&
        s.amount > 0
    )
    if (!slotItem) return reject("stale_source", COPY_STALE_SOURCE)

    if (target === "stall") {
      return {
        ok: true,
        intent: {
          kind: "openSell",
          materialId: source.materialId,
          slotIndex: source.slotIndex,
          invoker: shelfInvoker(source.slotIndex),
        },
      }
    }
    if (target === "shelves") return reject("invalid_target", COPY_WRONG_TARGET)
    const slot = mixerSlotOfTarget(target)
    if (slot === null) return reject("invalid_target", COPY_WRONG_TARGET)
    return canDropSlotOnMixer(source, slotItem, slot, snapshot)
  }

  if (source.kind === "result") {
    if (target === "shelves") return canDropResultOnShelves(source, snapshot)
    return reject("invalid_target", COPY_WRONG_TARGET)
  }

  return reject("invalid_target", COPY_WRONG_TARGET)
}

/** Alias of {@link canDrop} (brief name); identical signature and result. */
export function resolveDrop(
  source: DragSource,
  target: DropTargetId,
  snapshot: DropSnapshot
): DropResult {
  return canDrop(source, target, snapshot)
}

/**
 * Ids of every currently valid target for `source`, in canonical order
 * (`shelves`, `stall`, `mixer-1..4`). Useful for valid-ring rendering and the
 * "Valid targets: …" live-region announcement.
 */
export function validDropTargets(
  source: DragSource,
  snapshot: DropSnapshot
): DropTargetId[] {
  return DROP_TARGET_IDS.filter((id) => canDrop(source, id, snapshot).ok)
}

/** Canonical `mixer-n` target id for a slot 1–4. */
export function mixerDropTarget(slot: MixerSlot): MixerDropTargetId {
  return `mixer-${slot}`
}
