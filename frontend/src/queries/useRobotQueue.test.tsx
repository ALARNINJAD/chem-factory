import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { NormalizedRobotEventsResponse } from "@/api/endpoints"
import type { RobotEvent } from "@/api/types"
import {
  ROBOT_PLAYED_STORAGE_KEY,
  resetGameStore,
  useGameStore,
  type LayerKind,
} from "@/stores/game.store"
import { makeRobotEvent } from "@/test/factories"
import { qk } from "./keys"
import {
  layerAllowsRobot,
  queuedSellerEvents,
  selectNextRobotJob,
  sortRobotEvents,
  useRobotQueue,
  type RobotJobInput,
  type RobotQueueOptions,
} from "./useRobotQueue"

function ev(id: number, overrides: Partial<RobotEvent> = {}): RobotEvent {
  return makeRobotEvent({ id, ...overrides })
}

function input(overrides: Partial<RobotJobInput> = {}): RobotJobInput {
  return {
    events: [],
    playedIds: [],
    layer: { kind: "none" },
    mode: "3d",
    reducedMotion: false,
    playingId: null,
    buyerCue: { pending: 0, issued: 0 },
    ...overrides,
  }
}

const MODAL_KINDS: LayerKind[] = [
  "mixer",
  "inventory",
  "discoveries",
  "chest",
  "player",
  "notices",
  "name",
]

describe("robot queue pure helpers", () => {
  it("keeps only unacked positive ids, dedupes and sorts by id asc without mutating input", () => {
    const events = [
      ev(703),
      ev(701),
      ev(701, { material_name: "Duplicate" }),
      ev(702, { acknowledged_at: "2026-01-15T12:05:00.000Z" }),
      ev(0),
      ev(-4),
      ev(704, { id: Number.NaN }),
    ]
    const source = [...events]
    expect(sortRobotEvents(events).map((e) => e.id)).toEqual([701, 703])
    expect(sortRobotEvents(events)[0].material_name).toBe("Fizzy Tonic")
    expect(events).toEqual(source)
    expect(sortRobotEvents(null)).toEqual([])
    expect(queuedSellerEvents(events, [701]).map((e) => e.id)).toEqual([703])
  })

  it("allows starting only in the hub or market layer", () => {
    expect(layerAllowsRobot({ kind: "none" })).toBe(true)
    expect(layerAllowsRobot({ kind: "market" })).toBe(true)
    for (const kind of MODAL_KINDS) {
      expect(layerAllowsRobot({ kind })).toBe(false)
    }
    expect(layerAllowsRobot(null)).toBe(false)
  })
})

describe("selectNextRobotJob", () => {
  it("returns null when no seller event or buyer cue is waiting", () => {
    expect(selectNextRobotJob(input())).toBeNull()
    expect(
      selectNextRobotJob(input({ events: [ev(701)], playedIds: [701] }))
    ).toBeNull()
    expect(selectNextRobotJob(input({ events: null }))).toBeNull()
  })

  it("picks the lowest unplayed seller id FIFO and animates it in 3D", () => {
    const job = selectNextRobotJob(
      input({ events: [ev(703), ev(701), ev(702)], playedIds: [701] })
    )
    expect(job).toMatchObject({
      kind: "seller",
      id: 702,
      shouldAnimate: true,
      shouldSwapInstant: false,
      canPlay: true,
    })
    expect(job?.event?.material_name).toBe("Fizzy Tonic")
  })

  it("prefers seller events over buyer cues, then falls back to the projected buyer id", () => {
    const seller = selectNextRobotJob(
      input({ events: [ev(701)], buyerCue: { pending: 2, issued: 0 } })
    )
    expect(seller?.kind).toBe("seller")
    expect(seller?.id).toBe(701)

    const buyer = selectNextRobotJob(
      input({
        events: [ev(701)],
        playedIds: [701],
        buyerCue: { pending: 2, issued: 2 },
      })
    )
    expect(buyer).toEqual({
      kind: "buyer",
      id: -3,
      shouldAnimate: true,
      shouldSwapInstant: false,
      canPlay: true,
    })
    expect(buyer?.event).toBeUndefined()
  })

  it("pauses starting new jobs on modal layers and while something is playing", () => {
    for (const kind of MODAL_KINDS) {
      const seller = selectNextRobotJob(
        input({ events: [ev(701)], layer: { kind } })
      )
      expect(seller).toMatchObject({
        kind: "seller",
        id: 701,
        shouldAnimate: true,
        canPlay: false,
      })
      const buyer = selectNextRobotJob(
        input({ layer: { kind }, buyerCue: { pending: 1, issued: 0 } })
      )
      expect(buyer).toMatchObject({ kind: "buyer", id: -1, canPlay: false })
    }
    expect(
      selectNextRobotJob(
        input({ events: [ev(701)], layer: { kind: "market" } })
      )?.canPlay
    ).toBe(true)

    const busySeller = selectNextRobotJob(
      input({ events: [ev(701), ev(702)], playingId: 701 })
    )
    expect(busySeller).toMatchObject({ id: 701, canPlay: false })
    expect(
      selectNextRobotJob(
        input({ playingId: 702, buyerCue: { pending: 1, issued: 0 } })
      )?.canPlay
    ).toBe(false)
  })

  it("never travels in 2D or reduced motion: seller stays put, buyer cue is consumed instantly", () => {
    for (const variant of [
      { mode: "2d" as const, reducedMotion: false },
      { mode: "3d" as const, reducedMotion: true },
    ]) {
      const seller = selectNextRobotJob(
        input({ ...variant, events: [ev(701)], playedIds: [] })
      )
      expect(seller).toMatchObject({
        kind: "seller",
        id: 701,
        shouldAnimate: false,
        shouldSwapInstant: true,
        canPlay: false,
      })

      const buyer = selectNextRobotJob(
        input({
          ...variant,
          layer: { kind: "name" },
          buyerCue: { pending: 1, issued: 0 },
        })
      )
      expect(buyer).toMatchObject({
        kind: "buyer",
        id: -1,
        shouldAnimate: false,
        shouldSwapInstant: true,
        canPlay: true,
      })

      const blockedBuyer = selectNextRobotJob(
        input({
          ...variant,
          playingId: -1,
          buyerCue: { pending: 1, issued: 1 },
        })
      )
      expect(blockedBuyer?.canPlay).toBe(false)
    }
  })

  it("settles a skipped buyer cue even while unplayed seller events exist (2D/reduced)", () => {
    const job = selectNextRobotJob(
      input({
        mode: "2d",
        reducedMotion: true,
        events: [ev(701)],
        buyerCue: { pending: 1, issued: 0 },
      })
    )
    expect(job).toMatchObject({
      kind: "buyer",
      id: -1,
      shouldAnimate: false,
      shouldSwapInstant: true,
      canPlay: true,
    })
    // Once the cue is drained the seller event is reported but never consumed.
    expect(
      selectNextRobotJob(
        input({
          mode: "2d",
          reducedMotion: true,
          events: [ev(701)],
          buyerCue: { pending: 0, issued: 1 },
        })
      )
    ).toMatchObject({ kind: "seller", id: 701, canPlay: false })
  })
})

let client: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function seed(events: RobotEvent[]): void {
  client.setQueryData<NormalizedRobotEventsResponse>(qk.robotEvents, { events })
}

function renderQueue(options?: RobotQueueOptions) {
  return renderHook(() => useRobotQueue(options), { wrapper })
}

beforeEach(() => {
  resetGameStore()
  sessionStorage.clear()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: 0, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
})

afterEach(() => {
  client.clear()
  resetGameStore()
  sessionStorage.clear()
})

describe("useRobotQueue", () => {
  it("reads the qk.robotEvents cache without fetching and reacts to cache writes", () => {
    const { result } = renderQueue()
    expect(result.current.nextJob).toBeNull()
    expect(result.current.pendingCount).toBe(0)

    act(() => seed([ev(703), ev(702), ev(701), ev(702)]))
    expect(result.current.nextJob?.id).toBe(701)
    expect(result.current.pendingCount).toBe(3)
    expect(result.current.sellerQueue.map((e) => e.id)).toEqual([701, 702, 703])

    // Acked elsewhere / removed from the cache → the head advances.
    act(() => seed([ev(703), ev(702)]))
    expect(result.current.nextJob?.id).toBe(702)

    const overridden = renderQueue({ events: [ev(9)] })
    expect(overridden.result.current.nextJob?.id).toBe(9)
  })

  it("starts FIFO, is idempotent, persists playedIds and ends only the current walk", () => {
    seed([ev(703), ev(701), ev(702)])
    const { result } = renderQueue()

    let first: ReturnType<typeof result.current.startPlayback> = null
    act(() => {
      first = result.current.startPlayback()
      // Re-entrant call while starting: the store guard rejects the duplicate.
      expect(result.current.startPlayback()).toBeNull()
    })
    expect(first).toMatchObject({ kind: "seller", id: 701, canPlay: true })
    expect(result.current.playingId).toBe(701)
    expect(result.current.nextJob).toMatchObject({ id: 701, canPlay: false })
    expect(result.current.pendingCount).toBe(2)

    // A stale/mismatched end never touches the walk in progress.
    act(() => {
      expect(result.current.endPlayback(702)).toBe(false)
    })
    expect(result.current.playingId).toBe(701)
    expect(result.current.playedIds).toEqual([])

    act(() => {
      expect(result.current.endPlayback()).toBe(true)
      // Second end on idle is a no-op.
      expect(result.current.endPlayback()).toBe(false)
    })
    expect(result.current.playingId).toBeNull()
    expect(result.current.playedIds).toEqual([701])
    expect(
      JSON.parse(sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY) ?? "[]")
    ).toEqual([701])
    expect(result.current.nextJob).toMatchObject({ id: 702, canPlay: true })

    act(() => {
      result.current.startPlayback()
    })
    expect(result.current.playingId).toBe(702)
    act(() => {
      expect(result.current.endPlayback(702)).toBe(true)
    })
    expect(result.current.playedIds).toEqual([701, 702])
    expect(result.current.nextJob?.id).toBe(703)
  })

  it("claims buyer cues one at a time with negative ids and never persists them", () => {
    useGameStore.getState().startBuyerRobotCue()
    useGameStore.getState().startBuyerRobotCue()
    const { result } = renderQueue()
    expect(result.current.nextJob).toEqual({
      kind: "buyer",
      id: -1,
      shouldAnimate: true,
      shouldSwapInstant: false,
      canPlay: true,
    })
    expect(result.current.pendingCount).toBe(2)

    let started: ReturnType<typeof result.current.startPlayback> = null
    act(() => {
      started = result.current.startPlayback()
    })
    expect(started).toMatchObject({
      kind: "buyer",
      id: -1,
      shouldAnimate: true,
    })
    expect(result.current.playingId).toBe(-1)
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 1, issued: 1 })
    expect(result.current.nextJob?.id).toBe(-2)
    expect(result.current.nextJob?.canPlay).toBe(false)

    act(() => {
      expect(result.current.startPlayback()).toBeNull()
      expect(result.current.endPlayback()).toBe(true)
    })
    expect(result.current.playingId).toBeNull()
    expect(result.current.playedIds).toEqual([])
    expect(sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY)).toBeNull()
    expect(result.current.nextJob).toMatchObject({
      kind: "buyer",
      id: -2,
      canPlay: true,
    })

    act(() => {
      result.current.startPlayback()
      result.current.endPlayback()
    })
    expect(result.current.nextJob).toBeNull()
    expect(result.current.pendingCount).toBe(0)
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 2 })
  })

  it("in 2D/reduced motion seller events stay for notices while buyer cues are claimed and ended at once", () => {
    seed([ev(701)])
    useGameStore.getState().startBuyerRobotCue()
    const sellerView = renderQueue({ reducedMotion: true })
    // The skipped buyer cue is settled at once even with a seller event waiting.
    expect(sellerView.result.current.nextJob).toMatchObject({
      kind: "buyer",
      id: -1,
      shouldSwapInstant: true,
      canPlay: true,
    })
    act(() => {
      sellerView.result.current.startPlayback()
    })
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 1 })
    expect(sellerView.result.current.nextJob).toMatchObject({
      kind: "seller",
      id: 701,
      shouldAnimate: false,
      shouldSwapInstant: true,
      canPlay: false,
    })
    act(() => {
      expect(sellerView.result.current.startPlayback()).toBeNull()
    })
    expect(sellerView.result.current.playingId).toBeNull()
    expect(sellerView.result.current.playedIds).toEqual([])

    sellerView.unmount()
    resetGameStore()
    client.clear()
    useGameStore.getState().setMode("2d")
    useGameStore.getState().startBuyerRobotCue()
    useGameStore.getState().startBuyerRobotCue()
    const { result } = renderQueue()
    expect(result.current.nextJob).toMatchObject({
      kind: "buyer",
      id: -1,
      shouldAnimate: false,
      shouldSwapInstant: true,
      canPlay: true,
    })
    act(() => {
      expect(result.current.startPlayback()).toEqual({
        kind: "buyer",
        id: -1,
        shouldAnimate: false,
        shouldSwapInstant: true,
        canPlay: true,
      })
    })
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 1, issued: 1 })
    act(() => {
      result.current.startPlayback()
    })
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 2 })
    expect(result.current.nextJob).toBeNull()
    expect(result.current.playedIds).toEqual([])
  })
})
