/**
 * Hub-level robot cue orchestrator (design 04 §10.3, C25; FE-4l).
 *
 * Wires `useRobotQueue` (from `@/queries/useRobotQueue`) to the 3D scene and
 * the pickup notices panel. Mount it once in the hub shell and spread its
 * props:
 *
 * ```tsx
 * const cue = useRobotCue() // announces through the hub live region
 *
 * <GameCanvas / HubScene
 *   layer={layer}
 *   reducedMotion={reducedMotion}   // live matchMedia value, same as here
 *   robotPlaying={cue.robotPlaying}
 *   robotKey={cue.robotKey}
 *   robotVisible={cue.robotVisible}
 *   onRobotEnd={cue.onRobotEnd}
 * />
 *
 * <NoticePanel canDismiss={cue.canDismiss} onDismissed={cue.onDismissed} />
 * ```
 *
 * Behaviour:
 * - **Auto-start.** Whenever the queue head can play (3D, layer `none` or
 *   `market`, nothing playing, not reduced motion) the hook starts it:
 *   seller event → `robotPlayStart(id)` → `Robot` walks the C25 track (2.8 s)
 *   → its `onPlayEnd` reaches `onRobotEnd` → `endPlayback()` →
 *   `robotPlayEnd(id)` records the id in `playedIds` (sessionStorage) and the
 *   next job starts. Buyer cues follow the same path with a negative id.
 * - **Where to mount.** Once in the play/hub shell. It has no three.js
 *   dependency, so `PlayPage` above the 3D/2D branch is the preferred spot
 *   (3D `HubShell` is fine too): mounted above the branch, 2D drains buyer
 *   cues on the spot; mounted only in 3D, a walk in progress is settled on
 *   unmount when switching to 2D, while buyer cues created in 2D stay pending
 *   (skipped, not dropped) until the hop back to 3D.
 * - **Modal pause.** New jobs do not start while a modal / naming / notices
 *   layer is active (`layer.kind` not `none`/`market`). A walk already in
 *   progress keeps going and finishes normally (its id is still marked
 *   played) so the queue can never stall behind a dialog.
 * - **Reduced motion / 2D.** Seller events never travel or get consumed here:
 *   they stay unacked for `NoticePanel` ("Got it" is enabled because
 *   `playingId` stays null). Pending buyer cues are claimed and ended on the
 *   spot (no travel, no toast here — BuyPanel already toasted). If the
 *   preference flips or the mode switches to 2D mid-walk, the in-progress walk
 *   is ended immediately so it cannot wedge.
 * - **`canDismiss(id)`.** `false` only while that notice's own walk is in
 *   progress (`playingId === id`, so NoticePanel shows "Collecting…"); `true`
 *   once it ends, for queued/other notices, and whenever nothing is walking
 *   (2D, reduced motion, modal paused). Acking a queued event early is safe:
 *   `robotRemove(id)` adds it to `playedIds`, so its walk is skipped.
 * - **Ack failure = no replay.** `onDismissed(id)` runs only after a
 *   successful ack (404 included). It re-asserts `robotRemove(id)` (idempotent;
 *   `NoticePanel` already calls it) and announces "Pickup notice cleared."
 *   through `options.announce` (default: the hub live region `announce()` from
 *   `./a11y/announce`). A failed ack never reaches `onDismissed`: the notice
 *   stays in the cache, the event id is already in `playedIds` from its
 *   finished walk, so the robot does not replay it and the user can retry.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { prefersReducedMotion, subscribeReducedMotion } from "@/lib/motion"
import { useRobotQueue, type RobotJob } from "@/queries/useRobotQueue"
import { useGameStore } from "@/stores/game.store"
import { announce as defaultAnnounce } from "./a11y/announce"

/** Live-region message announced from `onDismissed` (design §10.3). */
export const PICKUP_NOTICE_CLEARED_ANNOUNCEMENT = "Pickup notice cleared."

export interface RobotCueOptions {
  /**
   * Reduced-motion override (tests / host-computed value). Omit to follow
   * `prefers-reduced-motion: reduce` live through `matchMedia`.
   */
  reducedMotion?: boolean
  /**
   * Announcer for "Pickup notice cleared." Default: the hub live-region
   * `announce()` from `./a11y/announce` (same as `useLevelUpWatcher`).
   */
  announce?: (message: string) => void
}

export interface RobotCue {
  /** `HubScene`/`GameCanvas`: `Robot` walks while `true` (`playingId !== null`). */
  robotPlaying: boolean
  /** `HubScene`/`GameCanvas`: remount key per walk (the playing id, else `"idle"`). */
  robotKey: number | string
  /** `HubScene`/`GameCanvas`: robot is shown only while a walk is active. */
  robotVisible: boolean
  /** `HubScene`/`GameCanvas`: `Robot onPlayEnd` → marks the walk played. */
  onRobotEnd: () => void
  /** `NoticePanel`: `false` while that notice is collecting ("Collecting…"). */
  canDismiss: (id: number) => boolean
  /** `NoticePanel`: after a successful ack → idempotent cleanup + announce. */
  onDismissed: (id: number) => void
  /** Queue head (diagnostics / tests). */
  nextJob: RobotJob | null
  /** Id currently walking, else `null`. */
  playingId: number | null
  /** Jobs waiting to start (unplayed seller events + pending buyer cues). */
  pendingCount: number
}

/**
 * Robot cue orchestrator. Call once in the hub shell; returns the robot props
 * for `HubScene`/`GameCanvas` and the notice-panel callbacks.
 */
export function useRobotCue(options: RobotCueOptions = {}): RobotCue {
  const { announce = defaultAnnounce } = options

  // Live reduced-motion preference (the override wins when provided).
  const [liveReducedMotion, setLiveReducedMotion] =
    useState(prefersReducedMotion)
  useEffect(() => subscribeReducedMotion(setLiveReducedMotion), [])
  const reducedMotion = options.reducedMotion ?? liveReducedMotion

  const { nextJob, playingId, pendingCount, startPlayback, endPlayback } =
    useRobotQueue({ reducedMotion })
  const mode = useGameStore((state) => state.mode)

  const announceRef = useRef(announce)
  useEffect(() => {
    announceRef.current = announce
  }, [announce])

  // 1. A walk in progress must never wedge when travel becomes impossible
  //    (live reduced-motion toggle or 3D → 2D switch): finish it instantly.
  useEffect(() => {
    if (playingId === null) return
    if (mode === "3d" && !reducedMotion) return
    endPlayback()
  }, [playingId, mode, reducedMotion, endPlayback])

  // 1b. Leaving the 3D shell for 2D (`switchTo2D` flips the store mode and
  //     unmounts HubShell in the same commit, so effect 1 never sees the new
  //     mode): settle an in-progress walk on unmount so `playingId` cannot
  //     stay stuck while the 2D workbench renders NoticePanel without a
  //     `canDismiss` prop. StrictMode's dev double-mount runs this cleanup
  //     while the mode is still `"3d"`, so it is a no-op there.
  useEffect(
    () => () => {
      const state = useGameStore.getState()
      if (state.mode !== "3d" && state.robot.playingId !== null) {
        state.robotPlayEnd(state.robot.playingId)
      }
    },
    []
  )

  // 2. Start the next playable job (a skipped buyer cue is claimed and ended
  //    synchronously inside `startPlayback`; the store guards make this safe
  //    under StrictMode double-effects).
  useEffect(() => {
    if (!nextJob?.canPlay) return
    startPlayback()
  }, [nextJob, startPlayback])

  // 3. `Robot onPlayEnd` → end whatever is playing *now* (fresh store read).
  const onRobotEnd = useCallback(() => {
    endPlayback()
  }, [endPlayback])

  // 4. Only the notice whose own walk is in progress is "Collecting…".
  const canDismiss = useCallback((id: number): boolean => {
    if (!Number.isSafeInteger(id) || id <= 0) return false
    return useGameStore.getState().robot.playingId !== id
  }, [])

  // 5. Ack success (404 included): the id can never be queued again; announce.
  const onDismissed = useCallback((id: number) => {
    if (Number.isSafeInteger(id) && id > 0) {
      // Idempotent: NoticePanel already called robotRemove(id) before this.
      useGameStore.getState().robotRemove(id)
    }
    announceRef.current?.(PICKUP_NOTICE_CLEARED_ANNOUNCEMENT)
  }, [])

  return useMemo<RobotCue>(
    () => ({
      robotPlaying: playingId !== null,
      robotKey: playingId ?? "idle",
      robotVisible: playingId !== null,
      onRobotEnd,
      canDismiss,
      onDismissed,
      nextJob,
      playingId,
      pendingCount,
    }),
    [playingId, onRobotEnd, canDismiss, onDismissed, nextJob, pendingCount]
  )
}
