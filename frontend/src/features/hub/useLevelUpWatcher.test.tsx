import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Profile } from "@/api/types"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeProfile } from "@/test/factories"
import {
  LEVEL_UP_BADGE_MS,
  detectLevelUp,
  useLevelUpWatcher,
} from "./useLevelUpWatcher"

const profileAt = (level: number): Profile => makeProfile({ level })

beforeEach(() => {
  resetGameStore()
})

afterEach(() => {
  vi.useRealTimers()
  resetGameStore()
})

describe("detectLevelUp (pure)", () => {
  it("reports only increases after a known previous level", () => {
    expect(detectLevelUp(null, profileAt(5))).toBeNull()
    expect(detectLevelUp(5, profileAt(5))).toBeNull()
    expect(detectLevelUp(5, profileAt(4))).toBeNull()
    expect(detectLevelUp(5, profileAt(6))).toBe(6)
    expect(detectLevelUp(5, null)).toBeNull()
    expect(detectLevelUp(5, { level: Number.NaN })).toBeNull()
    expect(detectLevelUp(5, { level: 0 })).toBeNull()
  })
})

describe("useLevelUpWatcher", () => {
  it("does not fire on the first loaded profile", () => {
    const announce = vi.fn()
    renderHook(() =>
      useLevelUpWatcher(profileAt(5), { announce })
    )
    expect(useGameStore.getState().levelUp).toBeNull()
    expect(announce).not.toHaveBeenCalled()
  })

  it("fires once per level increase: badge + announcement, cleared after 1500 ms", () => {
    vi.useFakeTimers()
    const announce = vi.fn()
    const { rerender } = renderHook(
      ({ profile }: { profile: Profile | null }) =>
        useLevelUpWatcher(profile, { announce }),
      { initialProps: { profile: null as Profile | null } }
    )

    rerender({ profile: profileAt(5) })
    expect(useGameStore.getState().levelUp).toBeNull()
    expect(announce).not.toHaveBeenCalled()

    // Same level on a refetch: nothing.
    rerender({ profile: profileAt(5) })
    expect(useGameStore.getState().levelUp).toBeNull()

    rerender({ profile: profileAt(6) })
    expect(useGameStore.getState().levelUp).toMatchObject({ level: 6 })
    expect(announce).toHaveBeenCalledTimes(1)
    expect(announce).toHaveBeenCalledWith("Level 6!")

    act(() => {
      vi.advanceTimersByTime(LEVEL_UP_BADGE_MS - 1)
    })
    expect(useGameStore.getState().levelUp).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(useGameStore.getState().levelUp).toBeNull()
  })

  it("a new level-up replaces the badge and keeps its own full duration", () => {
    vi.useFakeTimers()
    const announce = vi.fn()
    const { rerender } = renderHook(
      ({ profile }: { profile: Profile | null }) =>
        useLevelUpWatcher(profile, { announce }),
      { initialProps: { profile: profileAt(1) as Profile | null } }
    )
    rerender({ profile: profileAt(2) })
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    rerender({ profile: profileAt(3) })
    expect(useGameStore.getState().levelUp).toMatchObject({ level: 3 })
    act(() => {
      vi.advanceTimersByTime(600)
    })
    // The old level-2 timer must not clear the level-3 badge.
    expect(useGameStore.getState().levelUp).toMatchObject({ level: 3 })
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(useGameStore.getState().levelUp).toBeNull()
    expect(announce.mock.calls.map((call) => call[0])).toEqual([
      "Level 2!",
      "Level 3!",
    ])
  })
})
