/**
 * Gameplay client/UI store (Zustand v5) — design `04` §6.2 (+ §8, §9, §10.3).
 *
 * Owns ONLY client/UI state: the active layer (overlays are not routes), the
 * hub display mode, the sound flag, per-mixer session drafts, the touch
 * tap-to-pick selection, the world drag state, the robot pickup queue, the
 * chest open nonce and the level-up badge. No server payload (profile,
 * inventory, market, mixers, mixes, robot events) is ever copied in here —
 * TanStack Query owns all server state (`04` §1 F2).
 *
 * Design additions beyond the §6.2 skeleton (all required elsewhere in `04`):
 * - `chestNonce` — §9 `<Physics key={openNonce}>`; bumped on every chest open
 *   so reopening disposes the old bodies and replays the coin spill.
 * - `buyerCue` + `startBuyerRobotCue()` / `claimBuyerRobotCue()` /
 *   `clearBuyerRobotCues()` — §10.3 "Buyer side ... `startBuyerRobotCue()`"
 *   and C9. Buyer cues are client-only, never persisted and never acked. A cue
 *   being played occupies `robot.playingId` with a negative synthetic id
 *   (`isBuyerCueId(id)`), so `Robot`/`RobotTrack` hide when `playingId` is
 *   null and `robot.playingId` still means "one robot is playing".
 *
 * Persistence: only `robot.playedIds` is written to `sessionStorage`
 * (`chem-factory.robot-played.v1`) so a reload never replays a walk. Drafts,
 * selection, drag, buyer cues and sound are in-memory only.
 */

import { create } from "zustand"
import { storageKey } from "@/lib/storage"

/** Mixer slot index (1–4). Keys `drafts`, `layer.slot` and `layer.mixId`. */
export type MixerSlot = 1 | 2 | 3 | 4

/** Display mode of `/play`: 3D hub or full 2D fallback (`?mode=2d`). */
export type GameMode = "3d" | "2d"

/** DOM hotspot ids (`04` §8.4). `'notices'` is a top utility, not a station. */
export type StationId =
  | "banner"
  | "shelf-1"
  | "shelf-2"
  | "shelf-3"
  | "shelf-4"
  | "mixer-1"
  | "mixer-2"
  | "mixer-3"
  | "mixer-4"
  | "chest"
  | "market"
  | "discoveries"

/** Where focus returns after the topmost layer closes (`closeLayer`). */
export type FocusTarget = StationId | "notices"

/** Single active overlay; overlays are never routes (`04` §1 F1). */
export type Layer =
  | { kind: "none" }
  | { kind: "mixer"; slot: MixerSlot; invoker: StationId }
  | { kind: "inventory"; section: number; invoker: StationId }
  | { kind: "market"; tab: "buy" | "sell"; materialId?: number; invoker: StationId }
  | { kind: "discoveries"; invoker: StationId }
  | { kind: "chest"; invoker: StationId }
  | { kind: "player"; invoker: "banner" }
  | { kind: "notices"; invoker: "notices" }
  | { kind: "name"; mixId: number; mode: "pick" | "nameOnly"; invoker: StationId }

export type LayerKind = Layer["kind"]

/** Dragged world object (`04` §8.2; same shape as `dropRules.ts`). */
export type DragSource =
  | { kind: "slot"; slotIndex: number; materialId: number }
  | {
      kind: "result"
      mixerId: number
      mixId: number
      materialId: number | null
      isNew: boolean
    }

/** Screen-space drop zones (`04` §8.2). */
export type DropTargetId =
  | "shelves"
  | "stall"
  | "mixer-1"
  | "mixer-2"
  | "mixer-3"
  | "mixer-4"

/** Mix amount bounds: always 1..10 (no mixer batch upgrade, C2). */
export const MIX_AMOUNT_MIN = 1
export const MIX_AMOUNT_MAX = 10
export const DEFAULT_MIX_AMOUNT = 1

/** Pointer travel (px) before an armed pointer-down becomes an active drag. */
export const DRAG_THRESHOLD_PX = 7

/** `sessionStorage` key for robot ids that already played their walk. */
export const ROBOT_PLAYED_STORAGE_KEY = storageKey("robot-played")

/** Per-mixer ingredient wells + amount (session only). A === B is allowed. */
export interface Draft {
  a: number | null
  b: number | null
  amount: number
}

/** Fresh draft for a mixer slot with no session draft yet. Never mutated. */
export const DEFAULT_DRAFT: Readonly<Draft> = Object.freeze({
  a: null,
  b: null,
  amount: DEFAULT_MIX_AMOUNT,
})

/** Touch/tap-to-pick selection (`04` §8.3); cleared on open/close/back. */
export interface Selection {
  slotIndex: number
  materialId: number
}

/** Active world drag (`04` §6.2, §8.1). `null` when idle. */
export interface DragState {
  source: DragSource
  pointerId: number
  startX: number
  startY: number
  x: number
  y: number
  /** `false` while armed (≤ 7 px travel); `true` once the drag threshold passes. */
  active: boolean
  overZone: DropTargetId | null
}

/** Input for `beginDrag`: the store derives `active` and `overZone`. */
export type BeginDragInput = Omit<DragState, "active" | "overZone">

/** Robot queue state (`04` §10.3). `playedIds` persists in sessionStorage. */
export interface RobotState {
  /** Server event id or negative synthetic buyer-cue id currently walking. */
  playingId: number | null
  /** Ids that already played; never played again, dropped if acked elsewhere. */
  playedIds: number[]
  /** Mirrors `layer.kind === 'notices'` (kept in sync by the layer actions). */
  noticesOpen: boolean
}

/** Buyer-side sold-out robot cues (client-only, FIFO, never persisted). */
export interface BuyerCueState {
  /** Cues waiting to play. */
  pending: number
  /** How many cues have been claimed (mints unique negative playing ids). */
  issued: number
}

/** Level-up badge (`{level, at}` epoch ms); auto-clear lives in the watcher. */
export interface LevelUpState {
  level: number
  at: number
}

export interface GameState {
  layer: Layer
  mode: GameMode
  soundOn: boolean
  /** Keyed by mixer slot (session only; missing key = `DEFAULT_DRAFT`). */
  drafts: Record<number, Draft>
  selection: Selection | null
  drag: DragState | null
  robot: RobotState
  buyerCue: BuyerCueState
  /** Incremented on every `openLayer({kind:'chest'})` (`<Physics key={…}>`). */
  chestNonce: number
  levelUp: LevelUpState | null
  pendingFocus: FocusTarget | null

  /**
   * Opens (or switches to) a layer. Clears `selection` and any stale
   * `pendingFocus`; syncs `robot.noticesOpen`; bumps `chestNonce` for chest.
   * Never touches `drag` so `openLayer` may run before `endDrag()` (§8.2).
   */
  openLayer(layer: Layer): void
  /**
   * Closes the active layer → `{kind:'none'}` and sets `pendingFocus` to its
   * `invoker` (or `'notices'`). No-op while already at the hub.
   */
  closeLayer(): void
  /**
   * Hard return to the hub: closes any layer (restoring `pendingFocus` to its
   * invoker) and clears `selection` and `drag`.
   */
  backToHub(): void
  setMode(mode: GameMode): void
  toggleSound(): void
  /**
   * Merges a patch into the slot's draft (creating it from `DEFAULT_DRAFT`).
   * `amount` is rounded and clamped to 1..10; non-finite amounts and invalid
   * material ids are ignored; `a === b` is allowed (same ingredient twice).
   */
  setDraft(slot: MixerSlot, patch: Partial<Draft>): void
  /** Removes the slot's draft (Start Mix success / Clear). No-op if absent. */
  clearDraft(slot: MixerSlot): void
  setSelection(selection: Selection | null): void
  /**
   * Starts an armed drag. Ignored while another drag exists, for an invalid
   * source/pointerId or non-finite coordinates. `active` is true right away
   * when the input is already past `DRAG_THRESHOLD_PX` from `startX/startY`.
   */
  beginDrag(input: BeginDragInput): void
  /** Updates pointer position; flips `active` true once travel passes 7 px. */
  moveDrag(x: number, y: number): void
  /** Sets (or clears with `null`) the hovered drop zone. No-op without drag. */
  setDragTarget(zone: DropTargetId | null): void
  cancelDrag(): void
  /** Clears the drag and returns the snapshot that was active (or `null`). */
  endDrag(): DragState | null
  /**
   * Starts playing a server robot event. Ignored unless idle, id is a
   * positive integer and the id has not already played (dedupe).
   */
  robotPlayStart(id: number): void
  /**
   * Finishes a walk: clears `playingId` when it matches and records the id in
   * `playedIds` (persisted). Negative buyer-cue ids are forgotten instead.
   */
  robotPlayEnd(id: number): void
  /**
   * Ack confirmed (or 404 = already gone): stops the robot if it is playing
   * that id and remembers it as played so a stale poll can never replay it.
   */
  robotRemove(id: number): void
  /**
   * Called with the ids of the first `robotEvents` fetch: drops `playedIds`
   * that are not in the list (acknowledged elsewhere).
   */
  robotResetIfUnknown(ids: number[]): void
  /** Buyer side (C9): enqueues one sold-out robot walk (no ack needed). */
  startBuyerRobotCue(): void
  /**
   * Claims the next buyer cue when no robot is playing and returns the
   * synthetic negative id assigned to `robot.playingId`, else `null`.
   */
  claimBuyerRobotCue(): number | null
  /** Drops pending buyer cues (2D / reduced-motion skip). */
  clearBuyerRobotCues(): void
  setLevelUp(level: number): void
  clearLevelUp(): void
  clearPendingFocus(): void
}

const DROP_TARGETS: ReadonlySet<string> = new Set<DropTargetId>([
  "shelves",
  "stall",
  "mixer-1",
  "mixer-2",
  "mixer-3",
  "mixer-4",
])

function isMixerSlot(value: unknown): value is MixerSlot {
  return value === 1 || value === 2 || value === 3 || value === 4
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function isDropTargetId(value: unknown): value is DropTargetId {
  return typeof value === "string" && DROP_TARGETS.has(value)
}

function isDragSource(value: unknown): value is DragSource {
  if (typeof value !== "object" || value === null) return false
  const source = value as Record<string, unknown>
  if (source.kind === "slot") {
    return isPositiveInt(source.slotIndex) && isPositiveInt(source.materialId)
  }
  if (source.kind === "result") {
    return (
      isPositiveInt(source.mixerId) &&
      isPositiveInt(source.mixId) &&
      (source.materialId === null || isPositiveInt(source.materialId)) &&
      typeof source.isNew === "boolean"
    )
  }
  return false
}

function clampAmount(amount: number): number {
  const rounded = Math.round(amount)
  return Math.min(MIX_AMOUNT_MAX, Math.max(MIX_AMOUNT_MIN, rounded))
}

function isPastThreshold(
  startX: number,
  startY: number,
  x: number,
  y: number
): boolean {
  return Math.hypot(x - startX, y - startY) > DRAG_THRESHOLD_PX
}

/** `true` for the synthetic negative ids of buyer-side robot cues. */
export function isBuyerCueId(id: number): boolean {
  return id < 0
}

function getSessionStorage(): Storage | null {
  try {
    if (typeof globalThis === "undefined") return null
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

function parsePlayedIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  for (const id of raw) {
    if (isPositiveInt(id)) seen.add(id)
  }
  return [...seen]
}

function loadPlayedIds(): number[] {
  const storage = getSessionStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(ROBOT_PLAYED_STORAGE_KEY)
    return raw === null ? [] : parsePlayedIds(JSON.parse(raw))
  } catch {
    return []
  }
}

function savePlayedIds(ids: number[]): void {
  const storage = getSessionStorage()
  if (!storage) return
  try {
    storage.setItem(ROBOT_PLAYED_STORAGE_KEY, JSON.stringify(ids))
  } catch {
    // Storage blocked/quota: the in-memory list still prevents replays.
  }
}

function clearPlayedIds(): void {
  const storage = getSessionStorage()
  if (!storage) return
  try {
    storage.removeItem(ROBOT_PLAYED_STORAGE_KEY)
  } catch {
    // Storage blocked: nothing to clear.
  }
}

type GameData = Pick<
  GameState,
  | "layer"
  | "mode"
  | "soundOn"
  | "drafts"
  | "selection"
  | "drag"
  | "robot"
  | "buyerCue"
  | "chestNonce"
  | "levelUp"
  | "pendingFocus"
>

function initialGameData(playedIds: number[] = loadPlayedIds()): GameData {
  return {
    layer: { kind: "none" },
    mode: "3d",
    soundOn: true,
    drafts: {},
    selection: null,
    drag: null,
    robot: { playingId: null, playedIds, noticesOpen: false },
    buyerCue: { pending: 0, issued: 0 },
    chestNonce: 0,
    levelUp: null,
    pendingFocus: null,
  }
}

export const useGameStore = create<GameState>()((set, get) => ({
  ...initialGameData(),

  openLayer: (layer) => {
    if (typeof layer !== "object" || layer === null) return
    const nextLayer: Layer = layer.kind === "none" ? { kind: "none" } : layer
    const state = get()
    set({
      layer: nextLayer,
      selection: null,
      pendingFocus: null,
      robot: {
        ...state.robot,
        noticesOpen: nextLayer.kind === "notices",
      },
      chestNonce:
        nextLayer.kind === "chest" ? state.chestNonce + 1 : state.chestNonce,
    })
  },

  closeLayer: () => {
    const state = get()
    if (state.layer.kind === "none") return
    set({
      layer: { kind: "none" },
      pendingFocus: state.layer.invoker,
      drag: null,
      robot: state.robot.noticesOpen
        ? { ...state.robot, noticesOpen: false }
        : state.robot,
    })
  },

  backToHub: () => {
    const state = get()
    const patch: Partial<GameData> = {}
    if (state.layer.kind !== "none") {
      patch.layer = { kind: "none" }
      patch.pendingFocus = state.layer.invoker
    }
    if (state.robot.noticesOpen) {
      patch.robot = { ...state.robot, noticesOpen: false }
    }
    if (state.selection !== null) patch.selection = null
    if (state.drag !== null) patch.drag = null
    if (Object.keys(patch).length > 0) set(patch)
  },

  setMode: (mode) => {
    if (mode !== "3d" && mode !== "2d") return
    const state = get()
    if (state.mode === mode) return
    set({ mode, drag: mode === "2d" ? null : state.drag })
  },

  toggleSound: () => {
    set({ soundOn: !get().soundOn })
  },

  setDraft: (slot, patch) => {
    if (!isMixerSlot(slot) || typeof patch !== "object" || patch === null) return
    const state = get()
    const existing = state.drafts[slot]
    const current = existing ?? DEFAULT_DRAFT
    const next: Draft = { ...current }
    if (patch.a === null || isPositiveInt(patch.a)) next.a = patch.a
    if (patch.b === null || isPositiveInt(patch.b)) next.b = patch.b
    if (typeof patch.amount === "number" && Number.isFinite(patch.amount)) {
      next.amount = clampAmount(patch.amount)
    }
    const changed =
      next.a !== current.a ||
      next.b !== current.b ||
      next.amount !== current.amount
    if (!changed) return
    set({ drafts: { ...state.drafts, [slot]: next } })
  },

  clearDraft: (slot) => {
    if (!isMixerSlot(slot)) return
    const state = get()
    if (!(slot in state.drafts)) return
    const drafts = { ...state.drafts }
    delete drafts[slot]
    set({ drafts })
  },

  setSelection: (selection) => {
    if (selection === null) {
      if (get().selection !== null) set({ selection: null })
      return
    }
    if (typeof selection !== "object") return
    if (
      !isPositiveInt(selection.slotIndex) ||
      !isPositiveInt(selection.materialId)
    ) {
      return
    }
    const state = get()
    if (
      state.selection?.slotIndex === selection.slotIndex &&
      state.selection?.materialId === selection.materialId
    ) {
      return
    }
    set({
      selection: {
        slotIndex: selection.slotIndex,
        materialId: selection.materialId,
      },
    })
  },

  beginDrag: (input) => {
    if (typeof input !== "object" || input === null) return
    if (get().drag !== null) return
    if (!isDragSource(input.source)) return
    const { pointerId, startX, startY, x, y } = input
    if (!Number.isSafeInteger(pointerId)) return
    if (
      !Number.isFinite(startX) ||
      !Number.isFinite(startY) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return
    }
    set({
      drag: {
        source: input.source,
        pointerId,
        startX,
        startY,
        x,
        y,
        active: isPastThreshold(startX, startY, x, y),
        overZone: null,
      },
    })
  },

  moveDrag: (x, y) => {
    const drag = get().drag
    if (drag === null || !Number.isFinite(x) || !Number.isFinite(y)) return
    const active =
      drag.active || isPastThreshold(drag.startX, drag.startY, x, y)
    if (drag.x === x && drag.y === y && drag.active === active) return
    set({ drag: { ...drag, x, y, active } })
  },

  setDragTarget: (zone) => {
    if (zone !== null && !isDropTargetId(zone)) return
    const drag = get().drag
    if (drag === null || drag.overZone === zone) return
    set({ drag: { ...drag, overZone: zone } })
  },

  cancelDrag: () => {
    if (get().drag !== null) set({ drag: null })
  },

  endDrag: () => {
    const drag = get().drag
    if (drag === null) return null
    set({ drag: null })
    return drag
  },

  robotPlayStart: (id) => {
    if (!isPositiveInt(id)) return
    const state = get()
    if (state.robot.playingId !== null) return
    if (state.robot.playedIds.includes(id)) return
    set({ robot: { ...state.robot, playingId: id } })
  },

  robotPlayEnd: (id) => {
    if (!Number.isSafeInteger(id) || id === 0) return
    const state = get()
    const robot = state.robot
    const playingId = robot.playingId === id ? null : robot.playingId
    if (isBuyerCueId(id)) {
      // Buyer cues are not server events: never persisted or remembered.
      if (playingId !== robot.playingId) set({ robot: { ...robot, playingId } })
      return
    }
    let playedIds = robot.playedIds
    if (!playedIds.includes(id)) {
      playedIds = [...playedIds, id]
      savePlayedIds(playedIds)
    }
    if (playingId === robot.playingId && playedIds === robot.playedIds) return
    set({ robot: { ...robot, playingId, playedIds } })
  },

  robotRemove: (id) => {
    if (!isPositiveInt(id)) return
    const state = get()
    const robot = state.robot
    let playedIds = robot.playedIds
    if (!playedIds.includes(id)) {
      // Acked events must never replay from a stale poll.
      playedIds = [...playedIds, id]
      savePlayedIds(playedIds)
    }
    const playingId = robot.playingId === id ? null : robot.playingId
    if (playedIds === robot.playedIds && playingId === robot.playingId) return
    set({ robot: { ...robot, playingId, playedIds } })
  },

  robotResetIfUnknown: (ids) => {
    const known = new Set<number>()
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (isPositiveInt(id)) known.add(id)
      }
    }
    const robot = get().robot
    const playedIds = robot.playedIds.filter((id) => known.has(id))
    if (playedIds.length === robot.playedIds.length) return
    savePlayedIds(playedIds)
    set({ robot: { ...robot, playedIds } })
  },

  startBuyerRobotCue: () => {
    const { buyerCue } = get()
    set({
      buyerCue: { pending: buyerCue.pending + 1, issued: buyerCue.issued },
    })
  },

  claimBuyerRobotCue: () => {
    const state = get()
    if (state.buyerCue.pending === 0) return null
    if (state.robot.playingId !== null) return null
    const playingId = -(state.buyerCue.issued + 1)
    set({
      buyerCue: {
        pending: state.buyerCue.pending - 1,
        issued: state.buyerCue.issued + 1,
      },
      robot: { ...state.robot, playingId },
    })
    return playingId
  },

  clearBuyerRobotCues: () => {
    const { buyerCue } = get()
    if (buyerCue.pending === 0) return
    set({ buyerCue: { ...buyerCue, pending: 0 } })
  },

  setLevelUp: (level) => {
    if (!isPositiveInt(level)) return
    set({ levelUp: { level, at: Date.now() } })
  },

  clearLevelUp: () => {
    if (get().levelUp !== null) set({ levelUp: null })
  },

  clearPendingFocus: () => {
    if (get().pendingFocus !== null) set({ pendingFocus: null })
  },
}))

/**
 * Resets every game-store field to its initial value and clears the
 * sessionStorage `playedIds` list. Call on logout (PlayerMenu / router hook)
 * and in tests.
 */
export function resetGameStore(): void {
  clearPlayedIds()
  useGameStore.setState(initialGameData([]))
}

/* -------------------------------------------------------------------------- */
/* Selectors                                                                  */
/* -------------------------------------------------------------------------- */

export const selectLayer = (state: GameState): Layer => state.layer

export const selectLayerKind = (state: GameState): LayerKind =>
  state.layer.kind

/** `true` in the hub pose (no overlay open) — world drag/drop is allowed. */
export const selectIsHub = (state: GameState): boolean =>
  state.layer.kind === "none"

/** Slot of the open Mixer layer, else `null`. */
export const selectActiveMixerSlot = (state: GameState): MixerSlot | null =>
  state.layer.kind === "mixer" ? state.layer.slot : null

export const selectMode = (state: GameState): GameMode => state.mode

export const selectSoundOn = (state: GameState): boolean => state.soundOn

/** Draft for a mixer slot; `DEFAULT_DRAFT` (stable ref) when none exists. */
export const selectDraft =
  (slot: MixerSlot) =>
  (state: GameState): Draft =>
    state.drafts[slot] ?? DEFAULT_DRAFT

export const selectSelection = (state: GameState): Selection | null =>
  state.selection

export const selectDrag = (state: GameState): DragState | null => state.drag

export const selectRobot = (state: GameState): RobotState => state.robot

export const selectRobotPlayingId = (state: GameState): number | null =>
  state.robot.playingId

export const selectChestOpen = (state: GameState): boolean =>
  state.layer.kind === "chest"

export const selectChestNonce = (state: GameState): number => state.chestNonce

export const selectLevelUp = (state: GameState): LevelUpState | null =>
  state.levelUp

export const selectPendingFocus = (state: GameState): FocusTarget | null =>
  state.pendingFocus
