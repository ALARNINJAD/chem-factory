/**
 * Mix job state machine (design 04 §12.1, F10; cozy UX §3.2, §4.1, §4.6;
 * FE-4c).
 *
 * Derives one phase per tracked brew from the TanStack Query cache
 * (`qk.mixers`, `qk.mixes`) and the calibrated server clock (`serverNow()`):
 *
 * | source                                   | local clock        | phase       | side effect                         |
 * |------------------------------------------|--------------------|-------------|-------------------------------------|
 * | mixer `active_mix.status === 'ready'`    | —                  | `ready`     | none                                |
 * | mixer `active_mix.status === 'mixing'`   | `now < ready_at`   | `mixing`    | 1 s tick (countdown text only)      |
 * | mixer `active_mix.status === 'mixing'`   | `now >= ready_at`  | `finishing` | `POST /mixer/check {id}` once       |
 * | legacy mix (`mixer_id === null`), `remaining_seconds > 0` | `now < ready_at` | `mixing` | 1 s tick |
 * | legacy mix, `remaining_seconds > 0`      | `now >= ready_at`  | `finishing` | `POST /mixer/check {id}` once       |
 * | legacy mix, `remaining_seconds === 0`    | —                  | `ready`     | none                                |
 *
 * - **Only server confirmation makes a brew `ready`.** When the local clock
 *   crosses `ready_at` the brew enters `finishing` and the hook calls
 *   `useCheckMix().mutate({ id })` exactly once for that crossing. A
 *   successful check with `remaining_seconds > 0` re-bases the expected ready
 *   time to `serverNow() + remaining_seconds * 1000` (the mutation also
 *   re-bases the cached mix row) and returns the brew to `mixing`; the next
 *   crossing checks again. A check with `remaining_seconds === 0` confirms
 *   the brew as `ready` immediately (the mutation invalidates mixers/mixes in
 *   the background). A failed check stays `finishing` with the id in
 *   `checkFailedIds` until `retryCheck(id)` is called or fresh server data
 *   moves the brew on — the hook never auto-retries in a loop.
 * - **No extra network.** The hook reads `qk.mixers` / `qk.mixes` straight
 *   from the TanStack Query cache through `useSyncExternalStore` (it never
 *   mounts an observer, so it cannot fetch, poll or override the hub's query
 *   options). The only requests are the crossing checks described above, and
 *   `checkMixOnce` (mutations/mixer.ts) shares one request per mix id across
 *   every hook instance.
 * - **Timers.** A 1 s `setInterval` (fake-timer friendly) runs only while
 *   some tracked brew is `mixing`/`finishing`; it is cleared when everything
 *   is ready/idle and on unmount. `visibilitychange` → visible performs a
 *   manual tick (focus refetching stays with the query hooks).
 * - No `useFrame`/rAF: frame loops never own game state.
 * - Legacy mixes (`mixer_id === null`, §12.1) occupy no cauldron and never
 *   appear in `active_mix`; they are tracked from `GET /api/mixer` rows with
 *   their own `ready_at` and the same check rules.
 *
 * `options.mixers` / `options.mixes` override the cache sources so components
 * that already receive rows as props (`MixJobStatus`, `LegacyMixStrip`) stay
 * deterministic under test while still sharing the same state machine.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"

import type { NormalizedMixesResponse } from "@/api/endpoints"
import type { ActiveMix, Mix, MixerState, MixersResponse } from "@/api/types"
import { formatCountdown, readyAt, remainingMs, serverNow } from "@/lib/clock"
import { qk } from "./keys"
import { useCheckMix } from "./mutations/mixer"

/** Derived UI phase of one tracked brew. */
export type MixJobPhase = "idle" | "mixing" | "finishing" | "ready"

/** Cadence of the shell timer (design §12.1: tick = 1000 ms `setInterval`). */
export const MIX_CLOCK_TICK_MS = 1000

const EMPTY_MIXERS: readonly MixerState[] = []
const EMPTY_MIXES: readonly Mix[] = []

/* -------------------------------------------------------------------------- */
/* Pure state machine                                                         */
/* -------------------------------------------------------------------------- */

/** The parts of `active_mix` the state machine reads. */
export type MixPhaseActiveMix = Pick<ActiveMix, "status" | "ready_at">

/** The parts of a mix row the state machine reads. */
export type MixPhaseMix = Pick<
  Mix,
  "mixer_id" | "ready_at" | "remaining_seconds"
>

export interface MixPhaseInput {
  /** Set for a mixer job (`active_mix` of an owned mixer). */
  activeMix?: MixPhaseActiveMix | null
  /** Set for a legacy mix (`mixer_id === null`) or as job detail. */
  mix?: MixPhaseMix | null
  /** Server-clock "now" in epoch ms (`serverNow()`). */
  nowMs: number
  /** `true` once `POST /mixer/check` answered `remaining_seconds === 0` for this crossing. */
  confirmed?: boolean
  /** Re-based ready-at (ms) from a check that answered `remaining_seconds > 0`. */
  rebasedReadyAtMs?: number | null
}

export interface MixPhaseResult {
  phase: MixJobPhase
  /** Whole seconds left (`ceil(remainingMs / 1000)`), 0 unless `mixing`. */
  remainingSeconds: number
  /** Effective ready-at used for the countdown (`-Infinity` when unparseable). */
  effectiveReadyAtMs: number
  /**
   * Stable identifier of the current "crossing" (the effective ready-at, or 0
   * when unparseable). Attempted/failed checks are remembered per crossing, so
   * a re-based brew or a fresh server `ready_at` is checked again.
   */
  crossingKey: number
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/**
 * Latest meaningful ready-at: the server timestamp (when parseable) and/or a
 * re-based value from a check response. The re-base may only extend the wait,
 * never shorten it. Unparseable input yields `-Infinity` (counts as 0 ms left).
 */
export function resolveEffectiveReadyAt(
  baseReadyAtMs: number,
  rebasedReadyAtMs?: number | null
): number {
  const base = Number.isFinite(baseReadyAtMs) ? baseReadyAtMs : -Infinity
  const rebased = finiteOrNull(rebasedReadyAtMs) ?? -Infinity
  return Math.max(base, rebased)
}

/**
 * Pure §12.1 transition for one brew. `activeMix` wins when both are given
 * (a mixer job is authoritative for its `mix_id`); without `activeMix` only
 * legacy rows (`mixer_id === null`) are tracked, everything else is `idle`.
 */
export function deriveMixPhase(input: MixPhaseInput): MixPhaseResult {
  const { activeMix, mix, nowMs, confirmed = false, rebasedReadyAtMs } = input

  let baseReadyAtMs: number
  let serverBrewing: boolean

  if (activeMix != null) {
    baseReadyAtMs = readyAt(activeMix)
    serverBrewing = activeMix.status !== "ready"
    if (!serverBrewing) {
      const effective = resolveEffectiveReadyAt(baseReadyAtMs, rebasedReadyAtMs)
      return {
        phase: "ready",
        remainingSeconds: 0,
        effectiveReadyAtMs: effective,
        crossingKey: Number.isFinite(effective) ? effective : 0,
      }
    }
  } else if (mix != null && mix.mixer_id === null) {
    baseReadyAtMs = readyAt(mix)
    serverBrewing =
      Number.isFinite(mix.remaining_seconds) && mix.remaining_seconds > 0
    if (!serverBrewing) {
      const effective = resolveEffectiveReadyAt(baseReadyAtMs, rebasedReadyAtMs)
      return {
        phase: "ready",
        remainingSeconds: 0,
        effectiveReadyAtMs: effective,
        crossingKey: Number.isFinite(effective) ? effective : 0,
      }
    }
  } else {
    return {
      phase: "idle",
      remainingSeconds: 0,
      effectiveReadyAtMs: -Infinity,
      crossingKey: 0,
    }
  }

  const effective = resolveEffectiveReadyAt(baseReadyAtMs, rebasedReadyAtMs)
  const crossingKey = Number.isFinite(effective) ? effective : 0

  if (confirmed) {
    return {
      phase: "ready",
      remainingSeconds: 0,
      effectiveReadyAtMs: effective,
      crossingKey,
    }
  }

  const ms = remainingMs(effective, nowMs)
  if (ms > 0) {
    return {
      phase: "mixing",
      remainingSeconds: Math.ceil(ms / 1000),
      effectiveReadyAtMs: effective,
      crossingKey,
    }
  }
  return {
    phase: "finishing",
    remainingSeconds: 0,
    effectiveReadyAtMs: effective,
    crossingKey,
  }
}

/**
 * Elapsed fraction of a brew in `[0, 1]`: `(duration − remaining) / duration`
 * against the effective ready-at. Ready brews (0 ms left) and rows without a
 * usable `duration_seconds` report 1; malformed timestamps report 1 as well.
 */
export function mixBrewProgress(
  mix: Pick<Mix, "duration_seconds"> | null | undefined,
  effectiveReadyAtMs: number,
  nowMs: number
): number {
  const duration = mix?.duration_seconds
  if (
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return remainingMs(effectiveReadyAtMs, nowMs) > 0 ? 0 : 1
  }
  const remaining = remainingMs(effectiveReadyAtMs, nowMs)
  const elapsedMs = duration * 1000 - remaining
  return Math.min(1, Math.max(0, elapsedMs / (duration * 1000)))
}

/* -------------------------------------------------------------------------- */
/* Ticker (external store → useSyncExternalStore)                             */
/* -------------------------------------------------------------------------- */

/** Minimal external store: snapshot = server-clock ms, advanced by the timer. */
export interface MixClockTicker {
  subscribe: (onChange: () => void) => () => void
  getSnapshot: () => number
  /** Re-read `now()` and notify subscribers (manual tick). */
  tick: () => void
  /** Starts the interval timer if not running and emits the fresh time. */
  start: (tickMs: number) => void
  /** Clears the interval timer (idempotent). */
  stop: () => void
}

/** Creates one ticker; the hook keeps one per instance via `useState`. */
export function createMixClockTicker(
  now: () => number = serverNow
): MixClockTicker {
  let nowMs = now()
  let timer: ReturnType<typeof setInterval> | null = null
  const listeners = new Set<() => void>()

  const emit = () => {
    nowMs = now()
    for (const listener of [...listeners]) listener()
  }

  return {
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
    getSnapshot: () => nowMs,
    tick: emit,
    start: (tickMs) => {
      if (timer !== null) return
      emit()
      timer = setInterval(emit, tickMs)
    },
    stop: () => {
      if (timer === null) return
      clearInterval(timer)
      timer = null
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export interface MixClockOptions {
  /** Override mixer rows (default: `qk.mixers` cache). Pass `[]` to ignore mixers. */
  mixers?: readonly MixerState[]
  /** Override mix rows (default: `qk.mixes` cache). Pass `[]` to ignore mixes. */
  mixes?: readonly Mix[]
  /** Tick cadence in ms. Default and design value: 1000. */
  tickMs?: number
}

export interface MixClockState {
  /** Current server-clock ms snapshot (`serverNow()` at the last tick). */
  now: number
  /** Phase of the tracked brew with this mix id (`idle` when untracked). */
  statusFor: (mixId: number) => MixJobPhase
  /** Whole seconds left for the brew (`0` unless `mixing`). */
  remainingSecondsFor: (mixId: number) => number
  /** `mm:ss` countdown for the brew (`00:00` when not mixing). */
  countdownFor: (mixId: number) => string
  /** Elapsed brew fraction in `[0, 1]` (`mixBrewProgress`; 1 when ready). */
  progressFor: (mixId: number) => number
  /** Ids in `finishing` (local clock passed `ready_at`, awaiting server confirmation). */
  finishingIds: readonly number[]
  /** Ids whose `POST /mixer/check` is in flight. */
  checkPendingIds: readonly number[]
  /** Ids whose last check failed for the current crossing (offer Retry). */
  checkFailedIds: readonly number[]
  /** Retry a failed check for one brew (no-op while a check is pending). */
  retryCheck: (mixId: number) => void
  /** Manual tick (`visibilitychange` → visible; tests). */
  tick: () => void
  /** The resolved mix row for a mix id, from the tracked mixes source. */
  mixFor: (mixId: number) => Mix | undefined
  /** Mix rows the state machine is reading (props override or cache). */
  mixes: readonly Mix[]
  /** Mixer rows the state machine is reading (props override or cache). */
  mixers: readonly MixerState[]
}

interface CheckBookkeeping {
  /** Mix ids whose check request is in flight. */
  pending: ReadonlySet<number>
  /** Mix id → crossing key confirmed ready by a check (`remaining_seconds === 0`). */
  confirmedAt: ReadonlyMap<number, number>
  /** Mix id → crossing key whose check failed (manual Retry required). */
  failedAt: ReadonlyMap<number, number>
  /** Mix id → re-based ready-at (ms) from a check answering `remaining_seconds > 0`. */
  rebased: ReadonlyMap<number, number>
}

const EMPTY_BOOKKEEPING: CheckBookkeeping = {
  pending: new Set<number>(),
  confirmedAt: new Map<number, number>(),
  failedAt: new Map<number, number>(),
  rebased: new Map<number, number>(),
}

interface MixClockJob {
  id: number
  phase: MixJobPhase
  remainingSeconds: number
  effectiveReadyAtMs: number
  crossingKey: number
  progress: number
  pending: boolean
  failed: boolean
}

/** Root keys whose cache writes feed the state machine. */
const CLOCK_QUERY_ROOTS: ReadonlySet<unknown> = new Set([
  qk.mixers[0],
  qk.mixes[0],
])

/** `true` for the single-segment root keys of `qk.mixers` / `qk.mixes`. */
export function isClockQueryKey(key: readonly unknown[]): boolean {
  return key.length === 1 && CLOCK_QUERY_ROOTS.has(key[0])
}

/** Immutable snapshot of the two cache entries the state machine reads. */
export interface MixClockSources {
  mixers: readonly MixerState[]
  mixes: readonly Mix[]
}

const EMPTY_SOURCES: MixClockSources = {
  mixers: EMPTY_MIXERS,
  mixes: EMPTY_MIXES,
}

// One cached snapshot per QueryClient so `getSnapshot` stays referentially
// stable between cache writes (required by `useSyncExternalStore`).
const snapshotCache = new WeakMap<
  QueryClient,
  {
    mixers: readonly MixerState[]
    mixes: readonly Mix[]
    snapshot: MixClockSources
  }
>()

/** Pure read of the mixer/mix rows from the query cache (never fetches). */
export function readMixClockSources(queryClient: QueryClient): MixClockSources {
  const mixers =
    queryClient.getQueryData<MixersResponse>(qk.mixers)?.mixers ?? EMPTY_MIXERS
  const mixes =
    queryClient.getQueryData<NormalizedMixesResponse>(qk.mixes)?.mixes ??
    EMPTY_MIXES
  const cached = snapshotCache.get(queryClient)
  if (
    cached !== undefined &&
    cached.mixers === mixers &&
    cached.mixes === mixes
  ) {
    return cached.snapshot
  }
  const snapshot: MixClockSources =
    cached === undefined && mixers === EMPTY_MIXERS && mixes === EMPTY_MIXES
      ? EMPTY_SOURCES
      : { mixers, mixes }
  snapshotCache.set(queryClient, { mixers, mixes, snapshot })
  return snapshot
}

/**
 * Subscribes to cache writes of `qk.mixers` / `qk.mixes` (no observers, no
 * fetching) and returns the current snapshot. Exported for components that
 * need the cached rows before handing a subset to `useMixClockSync` (e.g.
 * `LegacyMixStrip` tracking only the legacy rows).
 */
export function useMixClockSources(): MixClockSources {
  return useCachedClockSources()
}

/** Subscribes to cache writes of `qk.mixers` / `qk.mixes` (no observers). */
function useCachedClockSources(): MixClockSources {
  const queryClient = useQueryClient()
  const subscribe = useCallback(
    (onChange: () => void) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" && event.type !== "removed") return
        if (!isClockQueryKey(event.query.queryKey)) return
        onChange()
      }),
    [queryClient]
  )
  const getSnapshot = useCallback(
    () => readMixClockSources(queryClient),
    [queryClient]
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Mix clock sync hook. Mount it once in the hub (HubShell / Workbench2D) or
 * per job card — every instance shares the same cache and the mutation layer
 * dedupes checks per mix id, so duplicate instances cause no extra requests.
 */
export function useMixClockSync(options: MixClockOptions = {}): MixClockState {
  const { tickMs = MIX_CLOCK_TICK_MS } = options
  const cached = useCachedClockSources()

  const mixers = options.mixers ?? cached.mixers
  const mixes = options.mixes ?? cached.mixes

  const [ticker] = useState<MixClockTicker>(() => createMixClockTicker())
  const now = useSyncExternalStore(
    ticker.subscribe,
    ticker.getSnapshot,
    ticker.getSnapshot
  )

  const [bookkeeping, setBookkeeping] =
    useState<CheckBookkeeping>(EMPTY_BOOKKEEPING)
  // Synchronous guards (state commits asynchronously; StrictMode re-runs
  // effects, so the request dispatch needs an immediate in-flight marker).
  const pendingRef = useRef<Set<number>>(new Set())
  const attemptedRef = useRef<Set<string>>(new Set())

  const { mutate: mutateCheck } = useCheckMix()

  const mixById = useMemo(
    () => new Map(mixes.map((mix) => [mix.id, mix])),
    [mixes]
  )

  const jobs = useMemo<MixClockJob[]>(() => {
    const seen = new Set<number>()
    const next: MixClockJob[] = []

    const push = (id: number, activeMix: ActiveMix | null, mix: Mix | null) => {
      if (seen.has(id)) return
      seen.add(id)

      // The crossing key only depends on the server/re-based ready-at, so it
      // can be resolved before the `confirmed` flag is applied.
      const baseSource = activeMix ?? mix
      const baseReadyAtMs =
        baseSource != null ? readyAt(baseSource) : Number.NaN
      const effective = resolveEffectiveReadyAt(
        baseReadyAtMs,
        bookkeeping.rebased.get(id)
      )
      const crossingKey = Number.isFinite(effective) ? effective : 0
      const confirmed =
        bookkeeping.confirmedAt.get(id) === crossingKey &&
        (activeMix != null || mix != null)
      const derived = deriveMixPhase({
        activeMix,
        mix,
        nowMs: now,
        confirmed,
        rebasedReadyAtMs: bookkeeping.rebased.get(id),
      })

      next.push({
        id,
        phase: derived.phase,
        remainingSeconds: derived.remainingSeconds,
        effectiveReadyAtMs: derived.effectiveReadyAtMs,
        crossingKey: derived.crossingKey,
        progress: mixBrewProgress(mix, derived.effectiveReadyAtMs, now),
        pending: bookkeeping.pending.has(id),
        failed:
          derived.phase === "finishing" &&
          bookkeeping.failedAt.get(id) === derived.crossingKey,
      })
    }

    for (const mixer of mixers) {
      const activeMix = mixer?.owned === true ? mixer.active_mix : null
      if (activeMix == null) continue
      push(activeMix.mix_id, activeMix, mixById.get(activeMix.mix_id) ?? null)
    }
    for (const mix of mixes) {
      if (mix.mixer_id !== null) continue
      push(mix.id, null, mix)
    }
    return next
  }, [mixers, mixes, mixById, now, bookkeeping])

  const ticking = jobs.some(
    (job) => job.phase === "mixing" || job.phase === "finishing"
  )

  // 1 s shell timer, only while something is brewing or finishing.
  useEffect(() => {
    if (!ticking) return
    ticker.start(tickMs)
    return () => ticker.stop()
  }, [ticker, ticking, tickMs])

  // Manual tick when the tab becomes visible again (focus refetching is owned
  // by the query hooks' `refetchOnWindowFocus`).
  useEffect(() => {
    if (typeof document === "undefined") return
    const onVisibility = () => {
      if (document.visibilityState === "visible") ticker.tick()
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [ticker])

  const startCheck = useCallback(
    (id: number, crossingKey: number) => {
      const attemptKey = `${id}:${crossingKey}`
      if (pendingRef.current.has(id) || attemptedRef.current.has(attemptKey)) {
        return
      }
      pendingRef.current.add(id)
      attemptedRef.current.add(attemptKey)
      setBookkeeping((prev) => {
        const pending = new Set(prev.pending)
        pending.add(id)
        const failedAt = new Map(prev.failedAt)
        failedAt.delete(id)
        return { ...prev, pending, failedAt }
      })

      mutateCheck(
        { id },
        {
          onSuccess: (mix) => {
            pendingRef.current.delete(id)
            attemptedRef.current.delete(attemptKey)
            const stillBrewing = mix.remaining_seconds > 0
            const rebasedMs = stillBrewing
              ? serverNow() + mix.remaining_seconds * 1000
              : null
            setBookkeeping((prev) => {
              const pending = new Set(prev.pending)
              pending.delete(id)
              const confirmedAt = new Map(prev.confirmedAt)
              const rebased = new Map(prev.rebased)
              const failedAt = new Map(prev.failedAt)
              failedAt.delete(id)
              if (stillBrewing) {
                // Back to mixing on a re-based clock; the next crossing checks again.
                confirmedAt.delete(id)
                if (rebasedMs !== null) rebased.set(id, rebasedMs)
              } else {
                // Server-confirmed ready for this crossing. The re-base is kept:
                // it keeps the crossing key stable even though the mixers cache
                // still carries the old `active_mix.ready_at` until it refetches.
                confirmedAt.set(id, crossingKey)
              }
              return { pending, confirmedAt, failedAt, rebased }
            })
            ticker.tick()
          },
          onError: () => {
            // Offline / 5xx: stay finishing, surface Retry, never auto-loop.
            pendingRef.current.delete(id)
            setBookkeeping((prev) => {
              const pending = new Set(prev.pending)
              pending.delete(id)
              const failedAt = new Map(prev.failedAt)
              failedAt.set(id, crossingKey)
              return { ...prev, pending, failedAt }
            })
          },
        }
      )
    },
    [mutateCheck, ticker]
  )

  // Edge trigger: whenever a tracked brew is finishing (and its check has not
  // been fired, confirmed, failed or is pending for this crossing), check it.
  useEffect(() => {
    for (const job of jobs) {
      if (job.phase !== "finishing") continue
      if (job.pending || job.failed) continue
      startCheck(job.id, job.crossingKey)
    }
  }, [jobs, startCheck])

  const jobById = useMemo(
    () => new Map(jobs.map((job) => [job.id, job])),
    [jobs]
  )

  const retryCheck = useCallback((mixId: number) => {
    if (pendingRef.current.has(mixId)) return
    const prefix = `${mixId}:`
    for (const key of [...attemptedRef.current]) {
      if (key.startsWith(prefix)) attemptedRef.current.delete(key)
    }
    setBookkeeping((prev) => {
      if (!prev.failedAt.has(mixId)) return prev
      const failedAt = new Map(prev.failedAt)
      failedAt.delete(mixId)
      return { ...prev, failedAt }
    })
  }, [])

  const statusFor = useCallback(
    (mixId: number): MixJobPhase => jobById.get(mixId)?.phase ?? "idle",
    [jobById]
  )
  const remainingSecondsFor = useCallback(
    (mixId: number): number => jobById.get(mixId)?.remainingSeconds ?? 0,
    [jobById]
  )
  const countdownFor = useCallback(
    (mixId: number): string => formatCountdown(remainingSecondsFor(mixId)),
    [remainingSecondsFor]
  )
  const progressFor = useCallback(
    (mixId: number): number => jobById.get(mixId)?.progress ?? 0,
    [jobById]
  )
  const mixFor = useCallback(
    (mixId: number): Mix | undefined => mixById.get(mixId),
    [mixById]
  )
  const tick = useCallback(() => ticker.tick(), [ticker])

  const finishingIds = useMemo(
    () => jobs.filter((job) => job.phase === "finishing").map((job) => job.id),
    [jobs]
  )
  const checkPendingIds = useMemo(
    () => jobs.filter((job) => job.pending).map((job) => job.id),
    [jobs]
  )
  const checkFailedIds = useMemo(
    () => jobs.filter((job) => job.failed).map((job) => job.id),
    [jobs]
  )

  return useMemo<MixClockState>(
    () => ({
      now,
      statusFor,
      remainingSecondsFor,
      countdownFor,
      progressFor,
      finishingIds,
      checkPendingIds,
      checkFailedIds,
      retryCheck,
      tick,
      mixFor,
      mixes,
      mixers,
    }),
    [
      now,
      statusFor,
      remainingSecondsFor,
      countdownFor,
      progressFor,
      finishingIds,
      checkPendingIds,
      checkFailedIds,
      retryCheck,
      tick,
      mixFor,
      mixes,
      mixers,
    ]
  )
}

export default useMixClockSync
