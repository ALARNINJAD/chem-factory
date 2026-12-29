/**
 * Lightweight frame-time sampler for the 3D stages (design 04 §7.1, §15;
 * FE-2g).
 *
 * - Pure math lives in `summarizeFrames` / `readRenderStats` /
 *   `formatPerfSample`; the stateful sampler is `createPerfProbe`.
 * - Rolling window: the last `windowSize` frame durations (default 180 ≈ 3 s
 *   at 60 fps) are averaged; a frame is recorded explicitly with `record(ms)`
 *   or from the probe clock with `tick()` (first tick and gaps longer than
 *   `maxFrameMs` — a hidden tab, a pause, a breakpoint — are skipped so they
 *   never poison the average).
 * - Dev only: the default sink prints one compact `console.info` line at most
 *   once per `logIntervalMs` (default 3 s) and only when `import.meta.env.DEV`
 *   is true (statically `false` in production builds, so the log branch is
 *   dropped). `GameCanvas` only creates a probe under `import.meta.env.DEV`.
 * - Optional renderer stats (`draw calls`, triangles, geometries, textures,
 *   programs) are read from a Three `gl.info`-shaped object when one is passed
 *   to `record` / `tick`.
 *
 * No Three import: the probe is pure TypeScript and safe in jsdom / SSR.
 */

/** Rolling-window summary of frame durations (all values in milliseconds). */
export interface FrameStats {
  /** Number of valid frames in the window. */
  readonly count: number
  /** Mean frame duration (0 when empty). */
  readonly avgMs: number
  /** Shortest frame duration (0 when empty). */
  readonly minMs: number
  /** Longest frame duration (0 when empty). */
  readonly maxMs: number
  /** Frames per second implied by `avgMs` (0 when empty or `avgMs` is 0). */
  readonly fps: number
}

/** Renderer counters read from `gl.info` (all optional on the input side). */
export interface RenderInfoLike {
  readonly render?: {
    readonly calls?: number
    readonly triangles?: number
  } | null
  readonly memory?: {
    readonly geometries?: number
    readonly textures?: number
  } | null
  readonly programs?: readonly unknown[] | null
}

/** Normalised renderer counters attached to a {@link PerfSample}. */
export interface RenderStats {
  readonly drawCalls: number
  readonly triangles: number
  readonly geometries: number
  readonly textures: number
  readonly programs: number
}

/** One emitted sample: rolling frame stats + the latest renderer counters. */
export interface PerfSample extends FrameStats {
  readonly render: RenderStats | null
}

/** Default rolling window (frames): 180 ≈ 3 s at 60 fps. */
export const PERF_DEFAULT_WINDOW = 180
/** Default minimum time between emitted samples (ms). */
export const PERF_DEFAULT_LOG_INTERVAL_MS = 3000
/** Frame gaps above this are treated as a stall / resume and skipped (ms). */
export const PERF_DEFAULT_MAX_FRAME_MS = 1000

/** Summary of an empty window. */
export const EMPTY_FRAME_STATS: FrameStats = Object.freeze({
  count: 0,
  avgMs: 0,
  minMs: 0,
  maxMs: 0,
  fps: 0,
})

/** A frame duration is valid when it is a finite, non-negative number. */
function isFrameSample(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

/**
 * Summarises frame durations: `avgMs = mean(valid)`, `fps = 1000 / avgMs`,
 * plus min / max and the valid count. Non-finite or negative entries are
 * ignored; an empty (or all-invalid) input yields {@link EMPTY_FRAME_STATS}.
 */
export function summarizeFrames(durationsMs: readonly number[]): FrameStats {
  if (!Array.isArray(durationsMs)) return EMPTY_FRAME_STATS
  let count = 0
  let total = 0
  let min = Infinity
  let max = 0
  for (const value of durationsMs) {
    if (!isFrameSample(value)) continue
    count += 1
    total += value
    if (value < min) min = value
    if (value > max) max = value
  }
  if (count === 0) return EMPTY_FRAME_STATS
  const avgMs = total / count
  return {
    count,
    avgMs,
    minMs: min,
    maxMs: max,
    fps: avgMs > 0 ? 1000 / avgMs : 0,
  }
}

function countOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0
}

/**
 * Reads `gl.info`-shaped renderer counters (`render.calls`,
 * `render.triangles`, `memory.geometries`, `memory.textures`,
 * `programs.length`). Missing / malformed fields become 0; `null` / `undefined`
 * input returns `null`.
 */
export function readRenderStats(
  info: RenderInfoLike | null | undefined
): RenderStats | null {
  if (!info) return null
  return {
    drawCalls: countOrZero(info.render?.calls),
    triangles: countOrZero(info.render?.triangles),
    geometries: countOrZero(info.memory?.geometries),
    textures: countOrZero(info.memory?.textures),
    programs: Array.isArray(info.programs) ? info.programs.length : 0,
  }
}

function formatTriangles(triangles: number): string {
  if (!Number.isFinite(triangles) || triangles <= 0) return "0"
  return triangles >= 1000
    ? `${(triangles / 1000).toFixed(1)}k`
    : `${Math.round(triangles)}`
}

/** One-line, deterministic summary of a sample for a dev console. */
export function formatPerfSample(sample: PerfSample): string {
  const parts = [
    `${sample.fps.toFixed(1)} fps`,
    `avg ${sample.avgMs.toFixed(1)} ms`,
    `worst ${sample.maxMs.toFixed(1)} ms`,
  ]
  if (sample.render) {
    parts.push(
      `${sample.render.drawCalls} draws`,
      `${formatTriangles(sample.render.triangles)} tris`
    )
  }
  return `[perf] ${parts.join(" · ")}`
}

function defaultNow(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now()
}

function defaultSink(sample: PerfSample): void {
  // `import.meta.env.DEV` is statically `false` in production builds, so the
  // console call is eliminated and can never spam real players.
  if (import.meta.env.DEV) console.info(formatPerfSample(sample))
}

/** Options of {@link createPerfProbe}; every field is optional. */
export interface PerfProbeOptions {
  /** Rolling window size in frames (default 180; invalid → default). */
  windowSize?: number
  /** Minimum time between emitted samples in ms (default 3000). */
  logIntervalMs?: number
  /** Frame gaps above this are skipped as stalls in ms (default 1000). */
  maxFrameMs?: number
  /** Clock in milliseconds (default `performance.now()`). */
  now?: () => number
  /** When false, `record` / `tick` are no-ops (default true). */
  enabled?: boolean
  /** Sink for periodic samples (default: dev-only `console.info`). */
  onSample?: (sample: PerfSample) => void
}

/** Stateful frame-time sampler returned by {@link createPerfProbe}. */
export interface PerfProbe {
  /** Begin a fresh sampling session (clears samples and clock baselines). */
  start(): void
  /** Stop sampling; `record` / `tick` become no-ops until `start()`. */
  stop(): void
  /** True between `start()` and `stop()`. */
  readonly running: boolean
  /** Record an explicit frame duration in ms (ignored when stopped/invalid). */
  record(frameMs: number, info?: RenderInfoLike | null): void
  /**
   * Record one frame from the probe clock and return its duration in ms.
   * The first tick after `start()`, non-positive deltas and gaps longer than
   * `maxFrameMs` return 0 and are not recorded.
   */
  tick(info?: RenderInfoLike | null): number
  /** Rolling stats over the frames currently in the window. */
  stats(): PerfSample
  /** Clear the window and clock baselines without changing `running`. */
  reset(): void
}

function positiveInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback
}

/**
 * Creates a rolling FPS / frame-time sampler. `onSample` fires at most once
 * per `logIntervalMs` while frames are being recorded, carrying the rolling
 * summary plus the most recent `gl.info` counters (if any were passed).
 */
export function createPerfProbe(options: PerfProbeOptions = {}): PerfProbe {
  const windowSize = positiveInt(options.windowSize, PERF_DEFAULT_WINDOW)
  const logIntervalMs = positiveInt(
    options.logIntervalMs,
    PERF_DEFAULT_LOG_INTERVAL_MS
  )
  const maxFrameMs = positiveInt(options.maxFrameMs, PERF_DEFAULT_MAX_FRAME_MS)
  const enabled = options.enabled !== false
  const now = typeof options.now === "function" ? options.now : defaultNow
  const onSample = options.onSample ?? defaultSink

  const ring: number[] = []
  let cursor = 0
  let running = false
  let lastTickMs: number | null = null
  let lastSampleMs: number | null = null
  let lastRender: RenderStats | null = null

  const reset = (): void => {
    ring.length = 0
    cursor = 0
    lastTickMs = null
    lastSampleMs = null
    lastRender = null
  }

  const stats = (): PerfSample => ({
    ...summarizeFrames(ring),
    render: lastRender,
  })

  const push = (frameMs: number): void => {
    if (ring.length < windowSize) ring.push(frameMs)
    else ring[cursor] = frameMs
    cursor = (cursor + 1) % windowSize
  }

  const record = (frameMs: number, info?: RenderInfoLike | null): void => {
    if (!running || !enabled) return
    if (!isFrameSample(frameMs)) return
    const render = readRenderStats(info)
    if (render) lastRender = render
    push(frameMs)
    const at = now()
    if (lastSampleMs === null) {
      lastSampleMs = at
      return
    }
    if (at - lastSampleMs >= logIntervalMs) {
      lastSampleMs = at
      onSample(stats())
    }
  }

  const tick = (info?: RenderInfoLike | null): number => {
    if (!running || !enabled) return 0
    const at = now()
    const previous = lastTickMs
    lastTickMs = at
    if (previous === null) return 0
    const dt = at - previous
    if (!Number.isFinite(dt) || dt <= 0) return 0
    // A long gap means the loop was paused (hidden tab, sheet open, GC) —
    // re-baseline instead of recording a multi-second "frame".
    if (dt > maxFrameMs) return 0
    record(dt, info)
    return dt
  }

  const start = (): void => {
    reset()
    running = true
  }

  const stop = (): void => {
    running = false
    lastTickMs = null
    lastSampleMs = null
  }

  return {
    start,
    stop,
    record,
    tick,
    stats,
    reset,
    get running() {
      return running
    },
  }
}
