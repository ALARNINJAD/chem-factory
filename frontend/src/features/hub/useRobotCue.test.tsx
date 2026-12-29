import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { NormalizedRobotEventsResponse } from "@/api/endpoints"
import type { RobotEvent } from "@/api/types"
import { qk } from "@/queries/keys"
import { useAckRobotEvent } from "@/queries/mutations/social"
import {
  ROBOT_PLAYED_STORAGE_KEY,
  resetGameStore,
  useGameStore,
} from "@/stores/game.store"
import { makeAckRobotEventResponse, makeRobotEvent } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { subscribeAnnounce } from "./a11y/announce"
import {
  PICKUP_NOTICE_CLEARED_ANNOUNCEMENT,
  useRobotCue,
  type RobotCueOptions,
} from "./useRobotCue"

function ev(id: number): RobotEvent {
  return makeRobotEvent({ id })
}

let client: QueryClient
let http: InstalledFetchStub

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function seed(events: RobotEvent[]): void {
  client.setQueryData<NormalizedRobotEventsResponse>(qk.robotEvents, { events })
}

function cachedEventIds(): number[] | undefined {
  return client
    .getQueryData<NormalizedRobotEventsResponse>(qk.robotEvents)
    ?.events.map((event) => event.id)
}

function openName(): void {
  useGameStore
    .getState()
    .openLayer({ kind: "name", mixId: 1, mode: "pick", invoker: "mixer-1" })
}

function renderCue(options: RobotCueOptions = { reducedMotion: false }) {
  return renderHook(() => useRobotCue(options), { wrapper })
}

beforeEach(() => {
  http = installFetchStub()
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
  http.restore()
  client.clear()
  resetGameStore()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("useRobotCue", () => {
  it("auto-plays seller events FIFO with keyed robot props and marks each walk played", () => {
    seed([ev(702), ev(701)])
    const { result } = renderCue()

    expect(result.current).toMatchObject({
      robotPlaying: true,
      robotKey: 701,
      robotVisible: true,
      playingId: 701,
      pendingCount: 1,
    })
    expect(result.current.nextJob).toMatchObject({ kind: "seller", id: 701 })

    act(() => result.current.onRobotEnd())
    expect(result.current).toMatchObject({
      robotPlaying: true,
      robotKey: 702,
      robotVisible: true,
      playingId: 702,
      pendingCount: 0,
    })

    act(() => result.current.onRobotEnd())
    expect(result.current).toMatchObject({
      robotPlaying: false,
      robotKey: "idle",
      robotVisible: false,
      playingId: null,
      nextJob: null,
    })
    expect(useGameStore.getState().robot.playedIds).toEqual([701, 702])
    expect(
      JSON.parse(sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY) ?? "[]")
    ).toEqual([701, 702])
    // The queue never acks on its own and never fetches.
    expect(http.requests).toHaveLength(0)
  })

  it("skips ids that already played and plays a buyer cue after seller events", () => {
    seed([ev(701), ev(702)])
    useGameStore.getState().robotPlayEnd(701)
    useGameStore.getState().startBuyerRobotCue()
    const { result } = renderCue()
    expect(result.current).toMatchObject({
      playingId: 702,
      robotKey: 702,
      pendingCount: 1,
    })

    act(() => result.current.onRobotEnd())
    expect(result.current).toMatchObject({
      playingId: -1,
      robotKey: -1,
      robotPlaying: true,
    })
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 1 })

    act(() => result.current.onRobotEnd())
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toEqual([701, 702])
    expect(
      JSON.parse(sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY) ?? "[]")
    ).toEqual([701, 702])

    act(() => useGameStore.getState().startBuyerRobotCue())
    expect(result.current).toMatchObject({ playingId: -2, robotKey: -2 })
    act(() => result.current.onRobotEnd())
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 2 })
  })

  it("pauses new jobs on modal layers, lets an in-progress walk finish and gates canDismiss", () => {
    seed([ev(701), ev(702)])
    openName()
    const { result } = renderCue()
    expect(result.current.robotPlaying).toBe(false)
    expect(result.current.playingId).toBeNull()
    expect(result.current.nextJob).toMatchObject({ id: 701, canPlay: false })

    act(() => useGameStore.getState().closeLayer())
    expect(result.current.playingId).toBe(701)
    expect(result.current.canDismiss(701)).toBe(false)
    expect(result.current.canDismiss(702)).toBe(true)
    expect(result.current.canDismiss(0)).toBe(false)
    expect(result.current.canDismiss(1.5)).toBe(false)

    // A modal opened mid-walk: the walk runs to completion, the next waits.
    act(() => openName())
    expect(result.current).toMatchObject({ playingId: 701, robotPlaying: true })
    act(() => result.current.onRobotEnd())
    expect(result.current).toMatchObject({
      playingId: null,
      robotPlaying: false,
      robotKey: "idle",
    })
    expect(useGameStore.getState().robot.playedIds).toEqual([701])
    expect(result.current.nextJob).toMatchObject({ id: 702, canPlay: false })
    expect(result.current.canDismiss(701)).toBe(true)

    act(() => useGameStore.getState().closeLayer())
    expect(result.current.playingId).toBe(702)
  })

  it("skips the walk of a notice acknowledged early (robotRemove adds it to playedIds)", () => {
    seed([ev(701), ev(702)])
    const { result } = renderCue()
    expect(result.current.playingId).toBe(701)

    act(() => {
      expect(result.current.canDismiss(702)).toBe(true)
      useGameStore.getState().robotRemove(702)
    })
    act(() => result.current.onRobotEnd())
    expect([...useGameStore.getState().robot.playedIds].sort()).toEqual([
      701, 702,
    ])
    expect(result.current.playingId).toBeNull()
    expect(result.current.nextJob).toBeNull()
  })

  it("never travels in 2D or reduced motion: seller stays for notices, buyer cue is dropped instantly", () => {
    useGameStore.getState().setMode("2d")
    seed([ev(701)])
    useGameStore.getState().startBuyerRobotCue()
    const flat = renderCue()
    expect(flat.result.current).toMatchObject({
      robotPlaying: false,
      playingId: null,
      robotVisible: false,
    })
    expect(flat.result.current.nextJob).toMatchObject({
      kind: "seller",
      id: 701,
      shouldAnimate: false,
      shouldSwapInstant: true,
      canPlay: false,
    })
    expect(flat.result.current.canDismiss(701)).toBe(true)
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 1 })
    expect(useGameStore.getState().robot.playedIds).toEqual([])
    flat.unmount()

    resetGameStore()
    client.clear()
    seed([ev(701)])
    useGameStore.getState().startBuyerRobotCue()
    const reduced = renderCue({ reducedMotion: true })
    expect(reduced.result.current.playingId).toBeNull()
    expect(reduced.result.current.nextJob).toMatchObject({
      kind: "seller",
      id: 701,
      shouldSwapInstant: true,
      canPlay: false,
    })
    expect(useGameStore.getState().buyerCue).toEqual({ pending: 0, issued: 1 })
    expect(useGameStore.getState().robot.playedIds).toEqual([])
    expect(reduced.result.current.canDismiss(701)).toBe(true)
  })

  it("ends an in-progress walk when travel becomes impossible (live toggle or 3D → 2D)", () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    const query = {
      matches: false,
      addEventListener: (
        _type: string,
        handler: (e: MediaQueryListEvent) => void
      ) => listeners.add(handler),
      removeEventListener: (
        _type: string,
        handler: (e: MediaQueryListEvent) => void
      ) => listeners.delete(handler),
    }
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => query as unknown as MediaQueryList)
    )
    const dispatch = (matches: boolean) => {
      query.matches = matches
      for (const handler of [...listeners]) {
        handler({ matches } as MediaQueryListEvent)
      }
    }

    seed([ev(701), ev(702)])
    const { result } = renderCue({})
    expect(result.current.playingId).toBe(701)
    act(() => dispatch(true))
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toEqual([701])
    expect(result.current.nextJob).toMatchObject({ id: 702, canPlay: false })
    expect(result.current.canDismiss(702)).toBe(true)
    act(() => dispatch(false))
    expect(result.current.playingId).toBe(702)

    act(() => useGameStore.getState().setMode("2d"))
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toEqual([701, 702])
    expect(result.current.nextJob).toBeNull()
  })

  it("settles an in-progress walk when the 3D shell unmounts after a switch to 2D", () => {
    seed([ev(701)])
    const { result, unmount } = renderCue()
    expect(result.current.playingId).toBe(701)
    // PlayerMenu "2D view": store mode flips and HubShell unmounts in one
    // commit, before the mount-time effects could observe the new mode.
    act(() => {
      useGameStore.getState().setMode("2d")
      unmount()
    })
    expect(useGameStore.getState().robot.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toEqual([701])
    expect(useGameStore.getState().robot.noticesOpen).toBe(false)
  })

  it("announces Pickup notice cleared. through the hub live region on dismiss", () => {
    const heard: string[] = []
    const unsubscribe = subscribeAnnounce((message) => heard.push(message))
    seed([ev(701)])
    const { result } = renderCue()
    act(() => result.current.onDismissed(701))
    unsubscribe()
    expect(heard).toEqual([PICKUP_NOTICE_CLEARED_ANNOUNCEMENT])
    expect(result.current.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toContain(701)
  })

  it("keeps the notice after a failed ack without replaying the walk; retry succeeds and announces", async () => {
    http.stub.on("PATCH", "/robot-events/:id/ack", [
      reply.error(500, "boom"),
      { json: makeAckRobotEventResponse({ id: 701 }) },
    ])
    seed([ev(701)])
    const announce = vi.fn()
    const { result } = renderHook(
      () => {
        const cue = useRobotCue({ reducedMotion: false, announce })
        const ack = useAckRobotEvent()
        return { cue, ack }
      },
      { wrapper }
    )
    expect(result.current.cue.playingId).toBe(701)
    act(() => result.current.cue.onRobotEnd())
    expect(useGameStore.getState().robot.playedIds).toEqual([701])
    expect(result.current.cue.playingId).toBeNull()

    await act(async () => {
      await expect(result.current.ack.mutateAsync(701)).rejects.toThrow()
    })
    // The notice stays in the cache for retry; the robot does not replay.
    expect(cachedEventIds()).toEqual([701])
    expect(result.current.cue).toMatchObject({
      playingId: null,
      robotPlaying: false,
      nextJob: null,
    })
    expect(result.current.cue.canDismiss(701)).toBe(true)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(result.current.cue.playingId).toBeNull()
    expect(http.stub.calls("PATCH", "/robot-events/701/ack")).toHaveLength(1)

    await act(async () => {
      await result.current.ack.mutateAsync(701)
    })
    await waitFor(() => expect(cachedEventIds()).toEqual([]))
    act(() => {
      useGameStore.getState().robotRemove(701)
      result.current.cue.onDismissed(701)
    })
    expect(announce).toHaveBeenCalledTimes(1)
    expect(announce).toHaveBeenCalledWith(PICKUP_NOTICE_CLEARED_ANNOUNCEMENT)
    expect(result.current.cue.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toEqual([701])
  })
})
