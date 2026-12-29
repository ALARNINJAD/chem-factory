/**
 * Level-up watcher (design 04 §6.2, §10.1; UX §3.3; FE-2h).
 *
 * Compares the previous `profile.level` snapshot with the new one: on an
 * increase it sets the store badge (`setLevelUp(level)` → BannerPlaque "Level
 * n!" ≤ 1.5 s; static under reduced motion), announces "Level n!" through the
 * hub live region and clears the badge (`clearLevelUp()`) after 1500 ms.
 * Never fires on the first loaded profile or on refetches with the same level.
 */
import { useEffect, useRef } from "react"

import type { Profile } from "@/api/types"
import { playSfx } from "@/audio/sfx"
import { useGameStore } from "@/stores/game.store"
import { announce as defaultAnnounce } from "./a11y/announce"

/** How long the "Level n!" badge stays before it is cleared (ms). */
export const LEVEL_UP_BADGE_MS = 1500

export interface LevelUpWatcherOptions {
  /** Badge duration override (tests); default 1500 ms. */
  durationMs?: number
  /** Announcer override (tests); default the hub live region `announce`. */
  announce?: (message: string) => void
}

/** Pure transition helper: next level when it increased, else `null`. */
export function detectLevelUp(
  previousLevel: number | null,
  profile: Pick<Profile, "level"> | null | undefined
): number | null {
  if (!profile) return null
  const raw = profile.level
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null
  const level = Math.floor(raw)
  if (level < 1) return null
  if (previousLevel === null) return null
  return level > previousLevel ? level : null
}

/**
 * Mount once in the hub shell (3D) with the live profile from `useProfile()`.
 * Renders nothing.
 */
export function useLevelUpWatcher(
  profile: Profile | null | undefined,
  options: LevelUpWatcherOptions = {}
): void {
  const { durationMs = LEVEL_UP_BADGE_MS, announce = defaultAnnounce } = options
  const previousLevelRef = useRef<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const announceRef = useRef(announce)
  useEffect(() => {
    announceRef.current = announce
  }, [announce])

  useEffect(() => {
    if (!profile) return
    const raw = profile.level
    const level =
      typeof raw === "number" && Number.isFinite(raw) && raw >= 1
        ? Math.floor(raw)
        : null
    if (level === null) return
    const previous = previousLevelRef.current
    previousLevelRef.current = level
    const increased = detectLevelUp(previous, { level })
    if (increased === null) return

    const store = useGameStore.getState()
    store.setLevelUp(increased)
    announceRef.current(`Level ${increased}!`)
    playSfx("level-up")

    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      const current = useGameStore.getState().levelUp
      // Only clear the badge this timer belongs to (a newer level-up keeps its own).
      if (current === null || current.level === increased) {
        useGameStore.getState().clearLevelUp()
      }
    }, durationMs)
  }, [profile, durationMs])

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    },
    []
  )
}

export default useLevelUpWatcher
