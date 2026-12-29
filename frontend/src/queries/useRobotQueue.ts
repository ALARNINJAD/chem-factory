/**
 * Robot pickup queue (design 04 §10.3, C25; FE-4l).
 *
 * Owns the pure job selection + the store/queue actions for the tiny robot:
 *
 * - **Source of truth.** Unacknowledged seller events are read from the
 *   `qk.robotEvents` query cache (written by `useRobotEvents` polling /
 *   ack mutations) through `useSyncExternalStore` — this module never mounts
 *   an observer, fetches or polls. `playedIds`, `playingId`, `layer`, `mode`
 *   and the buyer cue counters live in `gameStore`; no server payload is
 *   copied into the store.
 * - **Head selection** (`selectNextRobotJob`, pure): seller events win over
 *   buyer cues; seller events are de-duplicated, filtered to unacked positive
 *   ids, sorted by id asc and skipped once listed in `playedIds` (at-least-once
 *   delivery + reload-safe dedupe). When no seller event is waiting, one
 *   pending buyer cue is the head (projected synthetic id `-(issued + 1)`).
 *   In 2D / reduced motion seller events are never consumed by the queue, so
 *   a pending buyer cue is settled on the spot ahead of them instead of
 *   waiting forever.
 * - **Playability.** A 3D walk (or buyer-cue claim) may start only while
 *   `playingId === null` and `layer.kind` is `'none'` or `'market'`. Modal /
 *   naming / notices layers pause *starting* new jobs; a walk already in
 *   progress simply runs to its end (the caller settles it through
 *   `endPlayback`). Only one job plays at a time; FIFO.
 * - **Reduced motion / 2D.** No travel and no walk frames: `shouldAnimate`
 *   is false and `shouldSwapInstant` true. Seller events are never consumed
 *   by the queue in that mode (they stay unacked for `NoticePanel`, whose
 *   "Got it" is enabled because `playingId` stays null). Buyer cues have no
 *   notice: `startPlayback()` claims one and ends it on the spot
 *   (`claimBuyerRobotCue()` → `robotPlayEnd(id)`), dropping it from the queue.
 * - **Ack is separate.** Only "Got it" in `NoticePanel` acks an event
 *   (`useAckRobotEvent` + `robotRemove`). A walk ending calls
 *   `robotPlayEnd(id)`, which records the id in `robot.playedIds`
 *   (sessionStorage) so a reload never replays it, but it does NOT
 *   acknowledge anything: an unacked event stays in notices forever, is
 *   skipped by the queue (no replay, including after a failed ack) and can be
 *   retried safely.
 *
 * The orchestration (auto-start on change, Robot end callback, notice
 * gating) lives in `src/features/hub/useRobotCue.ts`.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"

import type { NormalizedRobotEventsResponse } from "@/api/endpoints"
import type { RobotEvent } from "@/api/types"
import {
  useGameStore,
  type BuyerCueState,
  type GameMode,
  type LayerKind,
} from "@/stores/game.store"
import { qk } from "./keys"

/* -------------------------------------------------------------------------- */
/* Pure queue logic                                                           */
/* -------------------------------------------------------------------------- */

/** Layer kinds during which the robot may start a new walk (§10.3). */
export const ROBOT_QUEUE_LAYERS: readonly LayerKind[] = ["none", "market"]

/** `true` while the active layer lets the robot start a new job. */
export function layerAllowsRobot(
  layer: { readonly kind: LayerKind } | null | undefined
): boolean {
  return layer != null && (layer.kind === "none" || layer.kind === "market")
}

/**
 * Unacked seller events in FIFO order: positive safe-integer ids, not
 * acknowledged, de-duplicated by id (first occurrence wins) and sorted by id
 * asc. Never mutates `events`; returns a fresh array.
 */
export function sortRobotEvents(
  events: readonly RobotEvent[] | null | undefined
): RobotEvent[] {
  if (!events || events.length === 0) return []
  const byId = new Map<number, RobotEvent>()
  for (const event of events) {
    if (event == null) continue
    if (!Number.isSafeInteger(event.id) || event.id <= 0) continue
    if (event.acknowledged_at != null) continue
    if (!byId.has(event.id)) byId.set(event.id, event)
  }
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

/**
 * Seller events still waiting for their walk: unacked, FIFO, minus ids that
 * already played (`playedIds`).
 */
export function queuedSellerEvents(
  events: readonly RobotEvent[] | null | undefined,
  playedIds: readonly number[]
): RobotEvent[] {
  const played = new Set(playedIds)
  return sortRobotEvents(events).filter((event) => !played.has(event.id))
}

/** Input of the pure {@link selectNextRobotJob} selector. */
export interface RobotJobInput {
  /** Unacked seller events (any order; duplicates allowed). */
  events: readonly RobotEvent[] | null | undefined
  /** `gameStore.robot.playedIds` — ids that already walked or were acked. */
  playedIds: readonly number[]
  /** Active layer; only `none` and `market` allow starting a job. */
  layer: { readonly kind: LayerKind }
  /** `gameStore.mode` — `'2d'` never travels. */
  mode: GameMode
  /** Live `prefers-reduced-motion` — never travels. */
  reducedMotion: boolean
  /** `gameStore.robot.playingId` — non-null blocks starting another job. */
  playingId: number | null
  /** `gameStore.buyerCue` — client-only sold-out cues (no ack, no notice). */
  buyerCue: BuyerCueState
}

/** One selected robot job (head of the queue). */
export interface RobotJob {
  kind: "seller" | "buyer"
  /**
   * Seller event id, or for a buyer cue the negative synthetic id it will be
   * claimed with (`-(issued + 1)`; `claimBuyerRobotCue` re-confirms it).
   */
  id: number
  /** The seller event (`kind === 'seller'` only). */
  event?: RobotEvent
  /** Walk the 3D C25 track (true only in 3D without reduced motion). */
  shouldAnimate: boolean
  /** No travel: swap the crate / lane strip instantly (2D or reduced motion). */
  shouldSwapInstant: boolean
  /**
   * The queue may act on this job right now: start its 3D walk, or — for a
   * buyer cue with `shouldSwapInstant` — claim and end it on the spot.
   * Always false for a seller event when travel is skipped (it stays for the
   * notice panel), while another job plays, or while a modal layer is open.
   */
  canPlay: boolean
}

function pendingBuyerCues(buyerCue: BuyerCueState): number {
  const pending = Number.isFinite(buyerCue?.pending) ? buyerCue.pending : 0
  return Math.max(0, Math.floor(pending))
}

function nextBuyerCueId(buyerCue: BuyerCueState): number {
  const issued = Number.isFinite(buyerCue?.issued) ? buyerCue.issued : 0
  return -(Math.max(0, Math.floor(issued)) + 1)
}

/**
 * Pure head selection for the robot queue (§10.3). Returns `null` when no
 * seller event is waiting and no buyer cue is pending.
 *
 * Rules, in order:
 * 1. `shouldAnimate = mode === '3d' && !reducedMotion`;
 *    `shouldSwapInstant = !shouldAnimate`.
 * 2. When travel is possible, the head is the lowest-id unacked seller event
 *    not in `playedIds`; a pending buyer cue waits until no seller event is
 *    waiting. When travel is skipped (2D / reduced motion) seller events are
 *    never consumed by the queue (they stay unacked for `NoticePanel`), so
 *    they cannot hold buyer cues hostage: a pending buyer cue is the head and
 *    is settled on the spot, and a seller event is reported (with
 *    `canPlay: false`) only once no buyer cue is pending.
 * 3. Seller `canPlay = shouldAnimate && playingId === null && layerAllowsRobot`.
 *    Buyer `canPlay = playingId === null && (shouldSwapInstant || layerAllowsRobot)`
 *    (a skipped buyer cue is consumed on the spot, so a modal does not keep
 *    it pending).
 *
 * Returns `null` when nothing is waiting.
 */
export function selectNextRobotJob(input: RobotJobInput): RobotJob | null {
  const { events, playedIds, layer, mode, reducedMotion, playingId, buyerCue } =
    input
  const shouldAnimate = mode === "3d" && !reducedMotion
  const shouldSwapInstant = !shouldAnimate
  const idle = playingId === null
  const layerOk = layerAllowsRobot(layer)

  const seller = queuedSellerEvents(events, playedIds)[0]
  const hasBuyerCue = pendingBuyerCues(buyerCue) > 0

  if (seller !== undefined && (shouldAnimate || !hasBuyerCue)) {
    return {
      kind: "seller",
      id: seller.id,
      event: seller,
      shouldAnimate,
      shouldSwapInstant,
      canPlay: shouldAnimate && idle && layerOk,
    }
  }

  if (hasBuyerCue) {
    return {
      kind: "buyer",
      id: nextBuyerCueId(buyerCue),
      shouldAnimate,
      shouldSwapInstant,
      canPlay: idle && (shouldSwapInstant || layerOk),
    }
  }

  return null
}

/* -------------------------------------------------------------------------- */
/* Cache subscription (no observer, no fetching)                              */
/* -------------------------------------------------------------------------- */

const EMPTY_EVENTS: readonly RobotEvent[] = []
const EMPTY_SNAPSHOT: RobotEventsSnapshot = { events: EMPTY_EVENTS }

interface RobotEventsSnapshot {
  readonly events: readonly RobotEvent[]
}

function isRobotEventsKey(key: readonly unknown[]): boolean {
  return key.length === 1 && key[0] === qk.robotEvents[0]
}

/** Pure read of the cached unacked events (never fetches). */
export function readRobotEvents(
  queryClient: QueryClient
): readonly RobotEvent[] {
  return (
    queryClient.getQueryData<NormalizedRobotEventsResponse>(qk.robotEvents)
      ?.events ?? EMPTY_EVENTS
  )
}

// One snapshot per (QueryClient, events array) so `getSnapshot` stays
// referentially stable between cache writes (required by useSyncExternalStore).
const snapshotCache = new WeakMap<
  QueryClient,
  { events: readonly RobotEvent[]; snapshot: RobotEventsSnapshot }
>()

function readRobotEventsSnapshot(
  queryClient: QueryClient
): RobotEventsSnapshot {
  const events = readRobotEvents(queryClient)
  const cached = snapshotCache.get(queryClient)
  if (cached !== undefined && cached.events === events) return cached.snapshot
  const snapshot =
    cached === undefined && events === EMPTY_EVENTS
      ? EMPTY_SNAPSHOT
      : { events }
  snapshotCache.set(queryClient, { events, snapshot })
  return snapshot
}

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export interface RobotQueueOptions {
  /** Live `prefers-reduced-motion` preference (default `false`). */
  reducedMotion?: boolean
  /** Override unacked events (tests); default `qk.robotEvents` cache. */
  events?: readonly RobotEvent[]
}

export interface RobotQueue {
  /** Head job + whether it can start right now (see {@link selectNextRobotJob}). */
  nextJob: RobotJob | null
  /** Id currently walking (seller id or negative buyer-cue id), else `null`. */
  playingId: number | null
  /** Ids that already walked or were acked (`gameStore.robot.playedIds`). */
  playedIds: readonly number[]
  /** Jobs still waiting to start: unplayed seller events (not the one walking) + pending buyer cues. */
  pendingCount: number
  /** Unplayed seller events in FIFO order (includes the one walking). */
  sellerQueue: readonly RobotEvent[]
  /**
   * Starts the head job when `nextJob.canPlay`: `robotPlayStart(id)` for a
   * seller event, or `claimBuyerRobotCue()` for a buyer cue (claimed and ended
   * immediately when `shouldSwapInstant`). Returns the started job or `null`.
   * Idempotent: the store re-checks idle/dedupe on every call.
   */
  startPlayback: () => RobotJob | null
  /**
   * Ends the walk for `id` (default: the current `playingId`, read fresh from
   * the store) via `robotPlayEnd`. No-op when nothing (or a different id) is
   * playing. Returns `true` when a walk ended.
   */
  endPlayback: (id?: number | null) => boolean
}

/**
 * Robot queue hook. Reads events from the `qk.robotEvents` cache (or
 * `options.events`), subscribed to `gameStore`, and exposes the selected job
 * plus `startPlayback` / `endPlayback`. Mount through `useRobotCue`.
 */
export function useRobotQueue(options: RobotQueueOptions = {}): RobotQueue {
  const { reducedMotion = false } = options
  const queryClient = useQueryClient()

  const subscribe = useCallback(
    (onChange: () => void) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" && event.type !== "removed") return
        if (!isRobotEventsKey(event.query.queryKey)) return
        onChange()
      }),
    [queryClient]
  )
  const getSnapshot = useCallback(
    () => readRobotEventsSnapshot(queryClient),
    [queryClient]
  )
  const cached = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const events = options.events ?? cached.events

  const playedIds = useGameStore((state) => state.robot.playedIds)
  const playingId = useGameStore((state) => state.robot.playingId)
  const layer = useGameStore((state) => state.layer)
  const mode = useGameStore((state) => state.mode)
  const buyerCue = useGameStore((state) => state.buyerCue)

  const nextJob = useMemo(
    () =>
      selectNextRobotJob({
        events,
        playedIds,
        layer,
        mode,
        reducedMotion,
        playingId,
        buyerCue,
      }),
    [events, playedIds, layer, mode, reducedMotion, playingId, buyerCue]
  )

  const sellerQueue = useMemo(
    () => queuedSellerEvents(events, playedIds),
    [events, playedIds]
  )

  const pendingCount = useMemo(() => {
    const waiting =
      playingId === null
        ? sellerQueue.length
        : sellerQueue.filter((event) => event.id !== playingId).length
    return waiting + pendingBuyerCues(buyerCue)
  }, [sellerQueue, playingId, buyerCue])

  // Refs let the callbacks re-derive from the freshest inputs instead of a
  // stale render closure (updated after commit, before any caller effect).
  const eventsRef = useRef(events)
  const reducedRef = useRef(reducedMotion)
  useEffect(() => {
    eventsRef.current = events
    reducedRef.current = reducedMotion
  }, [events, reducedMotion])

  const startPlayback = useCallback((): RobotJob | null => {
    const state = useGameStore.getState()
    const job = selectNextRobotJob({
      events: eventsRef.current,
      playedIds: state.robot.playedIds,
      layer: state.layer,
      mode: state.mode,
      reducedMotion: reducedRef.current,
      playingId: state.robot.playingId,
      buyerCue: state.buyerCue,
    })
    if (job === null || !job.canPlay) return null

    if (job.kind === "seller") {
      state.robotPlayStart(job.id)
      // The store re-checks idle/dedupe; report only a real start.
      return useGameStore.getState().robot.playingId === job.id ? job : null
    }

    const claimedId = state.claimBuyerRobotCue()
    if (claimedId === null) return null
    const started: RobotJob = { ...job, id: claimedId }
    if (!job.shouldAnimate) {
      // 2D / reduced motion: the buyer cue is skipped, never walked.
      useGameStore.getState().robotPlayEnd(claimedId)
    }
    return started
  }, [])

  const endPlayback = useCallback((id?: number | null): boolean => {
    const state = useGameStore.getState()
    const target = id ?? state.robot.playingId
    if (target === null || !Number.isSafeInteger(target) || target === 0) {
      return false
    }
    if (state.robot.playingId !== target) return false
    state.robotPlayEnd(target)
    return true
  }, [])

  return useMemo<RobotQueue>(
    () => ({
      nextJob,
      playingId,
      playedIds,
      pendingCount,
      sellerQueue,
      startPlayback,
      endPlayback,
    }),
    [
      nextJob,
      playingId,
      playedIds,
      pendingCount,
      sellerQueue,
      startPlayback,
      endPlayback,
    ]
  )
}
