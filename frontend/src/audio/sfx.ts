/**
 * Procedural sound effects for the alchemist workshop — 100 % Web Audio API,
 * no asset files and no dependencies.
 *
 * Design:
 * - Every effect is synthesized from oscillators, deterministic noise buffers,
 *   biquad filters, gain envelopes and a small feedback-delay "shimmer" send.
 * - The `AudioContext` is created lazily and only runs after a user gesture
 *   (`ensureAudioUnlocked()` is called from the first-gesture listeners in
 *   `useSfxBridge`). Without `AudioContext` (SSR, jsdom) every export is a
 *   silent no-op and nothing throws.
 * - `useGameStore.getState().soundOn` gates everything: when sound is off no
 *   node is created (no SFX, no ambience).
 * - A per-sound throttle stops click spam from stacking harshly.
 * - Test seams: `__resetSfxForTests()` tears everything down (context closed,
 *   caches, throttle table, ambience); the module only relies on the standard
 *   `AudioContext` node factories so a fake context can record every node.
 */

import { useGameStore } from "@/stores/game.store"

/** Every sound the engine can synthesize. */
export type SfxName =
  | "ui-click"
  | "ui-hover"
  | "ui-back"
  | "camera-whoosh"
  | "camera-return"
  | "success"
  | "error"
  | "drag-pick"
  | "drag-drop"
  | "drag-reject"
  | "mix-start"
  | "mix-ready"
  | "pickup"
  | "name-saved"
  | "favorite"
  | "coin-buy"
  | "coin-sell"
  | "chest-open"
  | "level-up"
  | "robot-beep"
  | "upgrade"
  | "unlock"
  | "notify"

/** Pure metadata per sound (seconds, master-trim, minimum gap between plays). */
export interface SfxMeta {
  /** Approximate total length in seconds (0.05–1.2 s). */
  readonly duration: number
  /** Bus trim applied to the whole sound (0–1). */
  readonly volume: number
  /** Minimum milliseconds between two plays of the same sound. */
  readonly throttleMs: number
}

/** All sound names in a stable order (handy for tests and docs). */
export const SFX_NAMES: readonly SfxName[] = Object.freeze([
  "ui-click",
  "ui-hover",
  "ui-back",
  "camera-whoosh",
  "camera-return",
  "success",
  "error",
  "drag-pick",
  "drag-drop",
  "drag-reject",
  "mix-start",
  "mix-ready",
  "pickup",
  "name-saved",
  "favorite",
  "coin-buy",
  "coin-sell",
  "chest-open",
  "level-up",
  "robot-beep",
  "upgrade",
  "unlock",
  "notify",
] satisfies SfxName[])

/** Per-sound metadata (durations are approximate; peaks are pre-master). */
export const SFX_META: Readonly<Record<SfxName, SfxMeta>> = Object.freeze({
  "ui-click": { duration: 0.08, volume: 1, throttleMs: 25 },
  "ui-hover": { duration: 0.05, volume: 0.8, throttleMs: 25 },
  "ui-back": { duration: 0.21, volume: 1, throttleMs: 40 },
  "camera-whoosh": { duration: 0.47, volume: 0.85, throttleMs: 80 },
  "camera-return": { duration: 0.37, volume: 0.85, throttleMs: 80 },
  success: { duration: 0.55, volume: 0.9, throttleMs: 60 },
  error: { duration: 0.27, volume: 1, throttleMs: 60 },
  "drag-pick": { duration: 0.11, volume: 1, throttleMs: 40 },
  "drag-drop": { duration: 0.21, volume: 1, throttleMs: 40 },
  "drag-reject": { duration: 0.22, volume: 1, throttleMs: 50 },
  "mix-start": { duration: 0.46, volume: 1, throttleMs: 60 },
  "mix-ready": { duration: 0.8, volume: 0.8, throttleMs: 120 },
  pickup: { duration: 0.36, volume: 1, throttleMs: 50 },
  "name-saved": { duration: 0.8, volume: 0.9, throttleMs: 120 },
  favorite: { duration: 0.35, volume: 1, throttleMs: 60 },
  "coin-buy": { duration: 0.27, volume: 1, throttleMs: 60 },
  "coin-sell": { duration: 0.27, volume: 1, throttleMs: 60 },
  "chest-open": { duration: 0.92, volume: 0.9, throttleMs: 150 },
  "level-up": { duration: 1.05, volume: 0.85, throttleMs: 300 },
  "robot-beep": { duration: 0.2, volume: 1, throttleMs: 80 },
  upgrade: { duration: 0.62, volume: 0.95, throttleMs: 80 },
  unlock: { duration: 0.92, volume: 0.9, throttleMs: 120 },
  notify: { duration: 0.43, volume: 0.9, throttleMs: 80 },
})

/** Type guard for `data-sfx` values / dynamic names. */
export function isSfxName(value: unknown): value is SfxName {
  return (
    typeof value === "string" &&
    (SFX_NAMES as readonly string[]).includes(value)
  )
}

/** Master output gain (all SFX sum into this). */
export const MASTER_GAIN = 0.26
/** Ambience bus peak gain (pre-destination, very low on purpose). */
export const AMBIENCE_GAIN = 0.07
/** Ambience swell depth around the base gain (LFO). */
const AMBIENCE_SWELL = 0.02
/** Noise buffer length in seconds (looped for long sweeps). */
const NOISE_SECONDS = 2
const NOISE_SAMPLE_RATE = 44100

/* -------------------------------------------------------------------------- */
/* Module state                                                               */
/* -------------------------------------------------------------------------- */

let ctx: AudioContext | null = null
let master: GainNode | null = null
let masterFor: AudioContext | null = null
let unlocked = false
let noiseCache = new WeakMap<AudioContext, Map<NoiseKind, AudioBuffer>>()
const lastPlayedAt = new Map<SfxName, number>()

interface AmbienceGraph {
  bus: GainNode
  sources: AudioScheduledSourceNode[]
  nodes: AudioNode[]
  timers: ReturnType<typeof setInterval>[]
  crackles: Set<AudioScheduledSourceNode>
  rng: () => number
}

let ambience: AmbienceGraph | null = null

/* -------------------------------------------------------------------------- */
/* Context management                                                         */
/* -------------------------------------------------------------------------- */

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function ctxTime(context: AudioContext): number {
  const t = context.currentTime
  return typeof t === "number" && Number.isFinite(t) ? t : 0
}

function isClosed(context: AudioContext): boolean {
  return context.state === "closed"
}

function isSuspended(context: AudioContext): boolean {
  return context.state === "suspended"
}

function ensureContext(): AudioContext | null {
  if (ctx !== null && !isClosed(ctx)) return ctx
  const Ctor = getAudioContextCtor()
  if (Ctor === null) return null
  try {
    ctx = new Ctor()
    master = null
    masterFor = null
    return ctx
  } catch {
    ctx = null
    return null
  }
}

function ensureMaster(context: AudioContext): GainNode | null {
  if (master !== null && masterFor === context) return master
  try {
    const node = context.createGain()
    node.gain.setValueAtTime(MASTER_GAIN, ctxTime(context))
    node.connect(context.destination)
    master = node
    masterFor = context
    return node
  } catch {
    return null
  }
}

function tryResume(context: AudioContext): void {
  try {
    if (typeof context.resume !== "function") return
    const result = context.resume() as Promise<void> | undefined
    if (result && typeof result.catch === "function") {
      result.catch(() => {
        // Autoplay policy refused or context closed: stay silent.
      })
    }
  } catch {
    // Ignore: nothing to resume.
  }
}

/**
 * Create/resume the shared `AudioContext`. Must be called from a user-gesture
 * listener (the bridge installs `pointerdown`, `keydown` and `touchstart`).
 * Never throws; a no-op when the environment has no `AudioContext`.
 */
export function ensureAudioUnlocked(): void {
  try {
    unlocked = true
    const context = ensureContext()
    if (context === null) return
    if (isSuspended(context)) tryResume(context)
  } catch {
    // Never throw from audio.
  }
}

/* -------------------------------------------------------------------------- */
/* Deterministic noise                                                        */
/* -------------------------------------------------------------------------- */

type NoiseKind = "white" | "brown"

/** mulberry32 — tiny deterministic PRNG for repeatable noise buffers. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function noiseBuffer(context: AudioContext, kind: NoiseKind): AudioBuffer | null {
  try {
    let perContext = noiseCache.get(context)
    if (perContext === undefined) {
      perContext = new Map()
      noiseCache.set(context, perContext)
    }
    const cached = perContext.get(kind)
    if (cached !== undefined) return cached
    const length = Math.floor(NOISE_SECONDS * NOISE_SAMPLE_RATE)
    const buffer = context.createBuffer(1, length, NOISE_SAMPLE_RATE)
    const data = buffer.getChannelData(0)
    const rng = mulberry32(kind === "brown" ? 0x51f15e : 0x9e3779b9)
    let last = 0
    for (let i = 0; i < length; i += 1) {
      const white = rng() * 2 - 1
      if (kind === "brown") {
        last = (last + 0.02 * white) / 1.02
        data[i] = Math.max(-1, Math.min(1, last * 3.5))
      } else {
        data[i] = white
      }
    }
    perContext.set(kind, buffer)
    return buffer
  } catch {
    return null
  }
}

/* -------------------------------------------------------------------------- */
/* Synth primitives                                                           */
/* -------------------------------------------------------------------------- */

interface Voice {
  ctx: AudioContext
  /** Per-play bus (already trimmed and connected to the master gain). */
  out: AudioNode
  /** Absolute start time (`ctx.currentTime` + tiny scheduling margin). */
  t0: number
}

interface ToneOpts {
  freq: number
  endFreq?: number
  type?: OscillatorType
  /** Offset from `t0` in seconds. */
  start?: number
  duration: number
  gain: number
  attack?: number
  /** Optional echo send (see `makeEcho`). */
  send?: AudioNode
}

interface NoiseOpts {
  start?: number
  duration: number
  gain: number
  attack?: number
  kind?: NoiseKind
  filter?: BiquadFilterType
  freq?: number
  endFreq?: number
  q?: number
  send?: AudioNode
}

function envelope(
  param: AudioParam,
  at: number,
  attack: number,
  peak: number,
  duration: number
): void {
  const a = Math.max(0.002, Math.min(attack, duration * 0.4))
  param.setValueAtTime(0.0001, at)
  param.linearRampToValueAtTime(Math.max(0.0002, peak), at + a)
  param.exponentialRampToValueAtTime(0.0001, at + Math.max(duration, a + 0.01))
}

/** One enveloped oscillator voice. */
function tone(v: Voice, o: ToneOpts): void {
  const at = v.t0 + (o.start ?? 0)
  const dur = Math.max(0.02, o.duration)
  const osc = v.ctx.createOscillator()
  osc.type = o.type ?? "sine"
  const freq = Math.max(20, o.freq)
  osc.frequency.setValueAtTime(freq, at)
  if (o.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), at + dur)
  }
  const g = v.ctx.createGain()
  envelope(g.gain, at, o.attack ?? 0.006, o.gain, dur)
  osc.connect(g)
  g.connect(v.out)
  if (o.send) g.connect(o.send)
  osc.start(at)
  osc.stop(at + dur + 0.02)
}

/** One filtered, enveloped noise voice (deterministic looped buffer). */
function noise(v: Voice, o: NoiseOpts): void {
  const buffer = noiseBuffer(v.ctx, o.kind ?? "white")
  if (buffer === null) return
  const at = v.t0 + (o.start ?? 0)
  const dur = Math.max(0.02, o.duration)
  const src = v.ctx.createBufferSource()
  src.buffer = buffer
  src.loop = true
  const filter = v.ctx.createBiquadFilter()
  filter.type = o.filter ?? "bandpass"
  const freq = Math.max(20, o.freq ?? 800)
  filter.frequency.setValueAtTime(freq, at)
  if (o.endFreq !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(20, o.endFreq),
      at + dur
    )
  }
  filter.Q.setValueAtTime(o.q ?? 0.7, at)
  const g = v.ctx.createGain()
  envelope(g.gain, at, o.attack ?? 0.008, o.gain, dur)
  src.connect(filter)
  filter.connect(g)
  g.connect(v.out)
  if (o.send) g.connect(o.send)
  src.start(at)
  src.stop(at + dur + 0.02)
}

/** Small feedback-delay "shimmer" send; returns its input node. */
function makeEcho(
  v: Voice,
  delaySeconds = 0.12,
  feedback = 0.28,
  wet = 0.32
): AudioNode {
  const input = v.ctx.createGain()
  input.gain.setValueAtTime(1, v.t0)
  const delay = v.ctx.createDelay(1)
  delay.delayTime.setValueAtTime(delaySeconds, v.t0)
  const fb = v.ctx.createGain()
  fb.gain.setValueAtTime(feedback, v.t0)
  const wetGain = v.ctx.createGain()
  wetGain.gain.setValueAtTime(wet, v.t0)
  input.connect(delay)
  delay.connect(fb)
  fb.connect(delay)
  delay.connect(wetGain)
  wetGain.connect(v.out)
  return input
}

/** Metallic coin clink: inharmonic partials + a tiny filtered noise tick. */
function clink(
  v: Voice,
  freq: number,
  start: number,
  gain: number,
  duration: number
): void {
  tone(v, { freq, type: "triangle", start, duration, gain, attack: 0.002 })
  tone(v, {
    freq: freq * 1.51,
    type: "sine",
    start,
    duration: duration * 0.7,
    gain: gain * 0.4,
    attack: 0.002,
  })
  noise(v, {
    start,
    duration: 0.03,
    gain: gain * 0.3,
    filter: "bandpass",
    freq: freq * 1.25,
    q: 6,
    attack: 0.001,
  })
}

/* -------------------------------------------------------------------------- */
/* Sound designs                                                              */
/* -------------------------------------------------------------------------- */

const BUILDERS: Record<SfxName, (v: Voice) => void> = {
  /* -- UI ---------------------------------------------------------------- */
  "ui-click": (v) => {
    // Soft wooden tap: short pitched knock + faint high tick.
    tone(v, {
      freq: 420,
      endFreq: 240,
      type: "triangle",
      duration: 0.06,
      gain: 0.3,
      attack: 0.003,
    })
    tone(v, {
      freq: 840,
      endFreq: 600,
      duration: 0.03,
      gain: 0.08,
      attack: 0.002,
    })
    noise(v, {
      duration: 0.018,
      gain: 0.1,
      filter: "highpass",
      freq: 2400,
      q: 0.5,
      attack: 0.001,
    })
  },

  "ui-hover": (v) => {
    // Faint airy tick.
    tone(v, { freq: 1320, endFreq: 1500, duration: 0.035, gain: 0.055 })
    noise(v, {
      duration: 0.03,
      gain: 0.04,
      filter: "bandpass",
      freq: 3200,
      q: 1.2,
      attack: 0.004,
    })
  },

  "ui-back": (v) => {
    // Two soft descending wooden notes.
    tone(v, {
      freq: 520,
      endFreq: 340,
      type: "triangle",
      duration: 0.1,
      gain: 0.2,
      attack: 0.005,
    })
    tone(v, {
      freq: 340,
      endFreq: 250,
      type: "triangle",
      start: 0.07,
      duration: 0.12,
      gain: 0.18,
      attack: 0.005,
    })
    noise(v, {
      start: 0.07,
      duration: 0.02,
      gain: 0.05,
      filter: "highpass",
      freq: 1800,
      q: 0.5,
    })
  },

  /* -- Camera ------------------------------------------------------------ */
  "camera-whoosh": (v) => {
    // Filtered noise sweep for the close-up camera flight: rises then falls.
    noise(v, {
      kind: "brown",
      duration: 0.24,
      gain: 0.34,
      attack: 0.11,
      freq: 240,
      endFreq: 1300,
      q: 1.4,
    })
    noise(v, {
      kind: "white",
      start: 0.15,
      duration: 0.3,
      gain: 0.3,
      attack: 0.05,
      freq: 1500,
      endFreq: 360,
      q: 1.2,
    })
    tone(v, {
      freq: 70,
      endFreq: 118,
      duration: 0.32,
      gain: 0.12,
      attack: 0.1,
    })
  },

  "camera-return": (v) => {
    // Shorter falling whoosh + soft low settle.
    noise(v, {
      duration: 0.3,
      gain: 0.3,
      attack: 0.03,
      freq: 1500,
      endFreq: 320,
      q: 1.2,
    })
    noise(v, {
      kind: "brown",
      start: 0.1,
      duration: 0.25,
      gain: 0.2,
      attack: 0.06,
      freq: 420,
      endFreq: 180,
      q: 1.1,
    })
    tone(v, {
      freq: 98,
      endFreq: 70,
      duration: 0.18,
      gain: 0.16,
      attack: 0.02,
    })
  },

  /* -- Feedback ---------------------------------------------------------- */
  success: (v) => {
    // Warm two-note chime (E5 → B5) with a short shimmer tail.
    const send = makeEcho(v, 0.13, 0.26, 0.28)
    tone(v, {
      freq: 659.25,
      type: "triangle",
      duration: 0.42,
      gain: 0.2,
      attack: 0.012,
      send,
    })
    tone(v, {
      freq: 1318.5,
      duration: 0.3,
      gain: 0.05,
      attack: 0.012,
      send,
    })
    tone(v, {
      freq: 987.77,
      type: "triangle",
      start: 0.1,
      duration: 0.44,
      gain: 0.2,
      attack: 0.012,
      send,
    })
    tone(v, {
      freq: 1975.5,
      start: 0.1,
      duration: 0.36,
      gain: 0.05,
      attack: 0.012,
      send,
    })
  },

  error: (v) => {
    // Muffled low thud: falling sine + dark noise puff.
    tone(v, {
      freq: 120,
      endFreq: 58,
      duration: 0.24,
      gain: 0.3,
      attack: 0.004,
    })
    tone(v, {
      freq: 240,
      endFreq: 116,
      type: "triangle",
      duration: 0.12,
      gain: 0.06,
      attack: 0.004,
    })
    noise(v, {
      kind: "brown",
      filter: "lowpass",
      freq: 300,
      q: 0.7,
      duration: 0.14,
      gain: 0.12,
      attack: 0.003,
    })
  },

  notify: (v) => {
    // Gentle two-pulse bell for notices.
    const send = makeEcho(v, 0.14, 0.3, 0.3)
    tone(v, {
      freq: 880,
      duration: 0.3,
      gain: 0.13,
      attack: 0.008,
      send,
    })
    tone(v, {
      freq: 1174.66,
      start: 0.09,
      duration: 0.32,
      gain: 0.12,
      attack: 0.008,
      send,
    })
    tone(v, {
      freq: 1760,
      start: 0.09,
      duration: 0.2,
      gain: 0.04,
      attack: 0.008,
      send,
    })
  },

  /* -- Drag & drop ------------------------------------------------------- */
  "drag-pick": (v) => {
    // Soft upward "lift".
    tone(v, {
      freq: 320,
      endFreq: 480,
      duration: 0.09,
      gain: 0.18,
      attack: 0.01,
    })
    noise(v, {
      duration: 0.05,
      gain: 0.06,
      filter: "highpass",
      freq: 2200,
      q: 0.5,
      attack: 0.01,
    })
  },

  "drag-drop": (v) => {
    // Wooden knock + tiny confirming chime.
    tone(v, {
      freq: 190,
      endFreq: 110,
      type: "triangle",
      duration: 0.1,
      gain: 0.3,
      attack: 0.002,
    })
    noise(v, {
      duration: 0.02,
      gain: 0.08,
      filter: "highpass",
      freq: 1800,
      q: 0.5,
      attack: 0.001,
    })
    tone(v, { freq: 660, start: 0.04, duration: 0.14, gain: 0.1 })
    tone(v, { freq: 990, start: 0.07, duration: 0.12, gain: 0.05 })
  },

  "drag-reject": (v) => {
    // Double low wooden knock: "no".
    tone(v, {
      freq: 165,
      endFreq: 95,
      type: "triangle",
      duration: 0.09,
      gain: 0.32,
      attack: 0.002,
    })
    noise(v, {
      kind: "brown",
      filter: "lowpass",
      freq: 500,
      q: 0.7,
      duration: 0.05,
      gain: 0.1,
      attack: 0.002,
    })
    tone(v, {
      freq: 150,
      endFreq: 85,
      type: "triangle",
      start: 0.09,
      duration: 0.1,
      gain: 0.27,
      attack: 0.002,
    })
  },

  /* -- Mixer ------------------------------------------------------------- */
  "mix-start": (v) => {
    // Low bubbling blips over a dark murmur.
    const blips: Array<[number, number]> = [
      [170, 0],
      [225, 0.085],
      [190, 0.17],
      [290, 0.26],
      [240, 0.33],
    ]
    for (const [freq, start] of blips) {
      tone(v, {
        freq,
        endFreq: freq * 1.6,
        start,
        duration: 0.075,
        gain: 0.17,
        attack: 0.014,
      })
    }
    noise(v, {
      kind: "brown",
      filter: "lowpass",
      freq: 260,
      q: 0.7,
      duration: 0.42,
      gain: 0.12,
      attack: 0.08,
    })
  },

  "mix-ready": (v) => {
    // Bright bell arpeggio (C6 E6 G6 C7) with echo shimmer.
    const send = makeEcho(v, 0.11, 0.3, 0.3)
    const notes: Array<[number, number, number]> = [
      [1046.5, 0, 0.5],
      [1318.51, 0.085, 0.5],
      [1567.98, 0.17, 0.5],
      [2093, 0.26, 0.54],
    ]
    for (const [freq, start, duration] of notes) {
      tone(v, {
        freq,
        type: "triangle",
        start,
        duration,
        gain: 0.16,
        attack: 0.006,
        send,
      })
      tone(v, { freq, start, duration, gain: 0.055, attack: 0.006, send })
    }
  },

  pickup: (v) => {
    // Cork pop + sparkle.
    const send = makeEcho(v, 0.09, 0.24, 0.26)
    tone(v, {
      freq: 180,
      endFreq: 760,
      duration: 0.07,
      gain: 0.3,
      attack: 0.004,
    })
    noise(v, {
      duration: 0.03,
      gain: 0.1,
      filter: "highpass",
      freq: 2500,
      q: 0.5,
      attack: 0.001,
    })
    const sparks: Array<[number, number, number, number]> = [
      [1900, 0.05, 0.16, 0.07],
      [2500, 0.09, 0.18, 0.06],
      [3100, 0.13, 0.2, 0.05],
    ]
    for (const [freq, start, duration, gain] of sparks) {
      tone(v, { freq, start, duration, gain, attack: 0.004, send })
    }
  },

  "name-saved": (v) => {
    // Arcane shimmer: rising airy sweep under stacked swelling partials.
    const send = makeEcho(v, 0.16, 0.34, 0.34)
    noise(v, {
      start: 0.02,
      duration: 0.5,
      gain: 0.13,
      attack: 0.2,
      freq: 700,
      endFreq: 3400,
      q: 2.2,
    })
    const partials: Array<[number, number, number, number, OscillatorType]> = [
      [440, 0, 0.5, 0.05, "triangle"],
      [880, 0, 0.6, 0.12, "sine"],
      [1318.51, 0.07, 0.55, 0.09, "sine"],
      [1760, 0.14, 0.5, 0.07, "sine"],
    ]
    for (const [freq, start, duration, gain, type] of partials) {
      tone(v, { freq, type, start, duration, gain, attack: 0.15, send })
    }
  },

  favorite: (v) => {
    // Small bright "ting" for favoriting.
    const send = makeEcho(v, 0.1, 0.26, 0.28)
    tone(v, {
      freq: 1174.66,
      type: "triangle",
      duration: 0.26,
      gain: 0.17,
      attack: 0.004,
      send,
    })
    tone(v, {
      freq: 1567.98,
      type: "triangle",
      start: 0.045,
      duration: 0.28,
      gain: 0.14,
      attack: 0.004,
      send,
    })
    tone(v, {
      freq: 2349.32,
      start: 0.045,
      duration: 0.2,
      gain: 0.05,
      attack: 0.004,
      send,
    })
  },

  /* -- Economy ----------------------------------------------------------- */
  "coin-buy": (v) => {
    // Three bright coin clinks.
    const send = makeEcho(v, 0.08, 0.2, 0.2)
    clink(v, 2349.32, 0, 0.19, 0.12)
    clink(v, 2793.83, 0.055, 0.16, 0.12)
    clink(v, 3135.96, 0.11, 0.14, 0.13)
    tone(v, { freq: 1567.98, start: 0.11, duration: 0.14, gain: 0.04, send })
  },

  "coin-sell": (v) => {
    // Single coin drop with a smaller bounce.
    clink(v, 2637.02, 0, 0.2, 0.15)
    clink(v, 2093, 0.085, 0.13, 0.12)
  },

  "chest-open": (v) => {
    // Lid creak, then a short spill of coins.
    tone(v, {
      freq: 140,
      endFreq: 70,
      duration: 0.12,
      gain: 0.26,
      attack: 0.003,
    })
    tone(v, {
      freq: 96,
      endFreq: 132,
      type: "sawtooth",
      start: 0.04,
      duration: 0.36,
      gain: 0.07,
      attack: 0.12,
    })
    noise(v, {
      start: 0.04,
      duration: 0.4,
      gain: 0.14,
      attack: 0.15,
      freq: 420,
      endFreq: 260,
      q: 6,
    })
    const spill: Array<[number, number, number]> = [
      [2637.02, 0.36, 0.11],
      [3135.96, 0.42, 0.1],
      [2349.32, 0.48, 0.1],
      [3520, 0.54, 0.09],
      [2793.83, 0.6, 0.09],
      [3135.96, 0.66, 0.08],
      [2349.32, 0.73, 0.07],
    ]
    for (const [freq, start, gain] of spill) {
      clink(v, freq, start, gain, 0.11)
    }
  },

  /* -- Progression ------------------------------------------------------- */
  "level-up": (v) => {
    // Rising fanfare (C5 E5 G5 → C6 E6 G6) over a soft bass root.
    const send = makeEcho(v, 0.14, 0.3, 0.3)
    tone(v, {
      freq: 130.81,
      duration: 0.9,
      gain: 0.14,
      attack: 0.04,
      send,
    })
    const run: Array<[number, number, number, number]> = [
      [523.25, 0, 0.22, 0.2],
      [659.25, 0.1, 0.22, 0.2],
      [783.99, 0.2, 0.22, 0.2],
      [1046.5, 0.3, 0.6, 0.23],
      [1318.51, 0.4, 0.6, 0.17],
      [1567.98, 0.45, 0.55, 0.09],
    ]
    for (const [freq, start, duration, gain] of run) {
      tone(v, {
        freq,
        type: "triangle",
        start,
        duration,
        gain,
        attack: 0.012,
        send,
      })
      tone(v, { freq, start, duration, gain: gain * 0.3, attack: 0.012, send })
    }
  },

  "robot-beep": (v) => {
    // Cute two-tone robot chirp.
    tone(v, {
      freq: 880,
      type: "square",
      duration: 0.075,
      gain: 0.07,
      attack: 0.004,
    })
    tone(v, {
      freq: 880,
      type: "triangle",
      duration: 0.075,
      gain: 0.08,
      attack: 0.004,
    })
    tone(v, {
      freq: 1174.66,
      type: "square",
      start: 0.085,
      duration: 0.1,
      gain: 0.065,
      attack: 0.004,
    })
    tone(v, {
      freq: 1174.66,
      type: "triangle",
      start: 0.085,
      duration: 0.1,
      gain: 0.08,
      attack: 0.004,
    })
  },

  upgrade: (v) => {
    // Anvil tap with inharmonic partials + rising shimmer.
    const send = makeEcho(v, 0.12, 0.28, 0.28)
    const partials: Array<[number, number, number]> = [
      [523.25, 0.2, 0.16],
      [784, 0.16, 0.12],
      [1176, 0.13, 0.09],
      [1690, 0.1, 0.06],
    ]
    for (const [freq, duration, gain] of partials) {
      tone(v, {
        freq,
        type: "triangle",
        duration,
        gain,
        attack: 0.002,
        send,
      })
    }
    noise(v, {
      duration: 0.06,
      gain: 0.12,
      freq: 2600,
      q: 3,
      attack: 0.001,
    })
    tone(v, {
      freq: 1567.98,
      start: 0.14,
      duration: 0.4,
      gain: 0.1,
      attack: 0.03,
      send,
    })
    tone(v, {
      freq: 2093,
      start: 0.2,
      duration: 0.38,
      gain: 0.07,
      attack: 0.03,
      send,
    })
  },

  unlock: (v) => {
    // Heavy latch thud + rising major chord.
    const send = makeEcho(v, 0.15, 0.3, 0.28)
    tone(v, {
      freq: 130,
      endFreq: 52,
      duration: 0.24,
      gain: 0.32,
      attack: 0.003,
    })
    noise(v, {
      kind: "brown",
      filter: "lowpass",
      freq: 420,
      q: 0.8,
      duration: 0.1,
      gain: 0.14,
      attack: 0.002,
    })
    noise(v, {
      duration: 0.05,
      gain: 0.07,
      freq: 1800,
      q: 4,
      attack: 0.001,
    })
    tone(v, {
      freq: 620,
      type: "triangle",
      duration: 0.08,
      gain: 0.06,
      attack: 0.002,
    })
    const low: Array<[number, number]> = [
      [261.63, 0.08],
      [329.63, 0.07],
      [392, 0.07],
    ]
    for (const [freq, gain] of low) {
      tone(v, {
        freq,
        type: "triangle",
        start: 0.2,
        duration: 0.55,
        gain,
        attack: 0.12,
        send,
      })
    }
    const high: Array<[number, number]> = [
      [523.25, 0.075],
      [659.25, 0.065],
      [783.99, 0.06],
    ]
    for (const [freq, gain] of high) {
      tone(v, {
        freq,
        type: "triangle",
        start: 0.34,
        duration: 0.55,
        gain,
        attack: 0.12,
        send,
      })
    }
  },
}

/* -------------------------------------------------------------------------- */
/* Public playback API                                                        */
/* -------------------------------------------------------------------------- */

function nowMs(): number {
  return Date.now()
}

/**
 * Play a sound effect by name. Respects `soundOn`, throttles rapid repeats of
 * the same sound and never throws. Before the first user gesture the context
 * may be suspended: `resume()` is attempted and playback is skipped silently.
 */
export function playSfx(name: SfxName): void {
  try {
    if (!isSfxName(name)) return
    if (!useGameStore.getState().soundOn) return
    const now = nowMs()
    const meta = SFX_META[name]
    const last = lastPlayedAt.get(name)
    if (last !== undefined && now - last < meta.throttleMs) return

    const context = ensureContext()
    if (context === null) return
    if (isSuspended(context)) {
      tryResume(context)
      // No gesture yet: stay silent rather than scheduling into a frozen clock.
      if (!unlocked) return
    }
    if (isClosed(context)) return
    const out = ensureMaster(context)
    if (out === null) return

    lastPlayedAt.set(name, now)
    const bus = context.createGain()
    bus.gain.setValueAtTime(meta.volume, ctxTime(context))
    bus.connect(out)
    BUILDERS[name]({ ctx: context, out: bus, t0: ctxTime(context) + 0.005 })
  } catch {
    // Audio must never break gameplay.
  }
}

/* -------------------------------------------------------------------------- */
/* Ambient room tone                                                          */
/* -------------------------------------------------------------------------- */

function safeStop(node: AudioScheduledSourceNode): void {
  try {
    node.stop()
  } catch {
    // Already stopped / never started.
  }
}

function safeDisconnect(node: AudioNode): void {
  try {
    node.disconnect()
  } catch {
    // Already disconnected.
  }
}

function spawnCrackle(graph: AmbienceGraph, context: AudioContext): void {
  try {
    const buffer = noiseBuffer(context, "white")
    if (buffer === null) return
    const at = ctxTime(context) + 0.01
    const dur = 0.02 + graph.rng() * 0.035
    const src = context.createBufferSource()
    src.buffer = buffer
    src.loop = true
    const filter = context.createBiquadFilter()
    filter.type = "highpass"
    filter.frequency.setValueAtTime(1500 + graph.rng() * 1400, at)
    filter.Q.setValueAtTime(0.6, at)
    const g = context.createGain()
    envelope(g.gain, at, 0.002, 0.45 + graph.rng() * 0.6, dur)
    src.connect(filter)
    filter.connect(g)
    g.connect(graph.bus)
    src.start(at)
    src.stop(at + dur + 0.02)
    src.onended = () => {
      graph.crackles.delete(src)
      safeDisconnect(src)
      safeDisconnect(filter)
      safeDisconnect(g)
    }
    graph.crackles.add(src)
  } catch {
    // Crackle is cosmetic only.
  }
}

/**
 * Start the subtle dark-fantasy room tone: a low detuned drone with a slow
 * swell, a soft filtered-noise "howl" and sparse deterministic torch
 * crackles. Only starts after the first user gesture, when sound is on and
 * the page is visible. Idempotent; call `stopAmbience()` to silence it.
 */
export function startAmbience(): void {
  try {
    if (ambience !== null) return
    if (!unlocked) return
    if (!useGameStore.getState().soundOn) return
    if (typeof document !== "undefined" && document.hidden) return
    const context = ensureContext()
    if (context === null || isClosed(context)) return
    if (isSuspended(context)) tryResume(context)

    const t0 = ctxTime(context)
    const bus = context.createGain()
    bus.gain.setValueAtTime(0.0001, t0)
    bus.gain.linearRampToValueAtTime(AMBIENCE_GAIN, t0 + 1.5)
    bus.connect(context.destination)

    const sources: AudioScheduledSourceNode[] = []
    const nodes: AudioNode[] = [bus]

    // Slow swell on the bus gain.
    const lfo = context.createOscillator()
    lfo.type = "sine"
    lfo.frequency.setValueAtTime(0.08, t0)
    const lfoDepth = context.createGain()
    lfoDepth.gain.setValueAtTime(AMBIENCE_SWELL, t0)
    lfo.connect(lfoDepth)
    lfoDepth.connect(bus.gain)
    lfo.start(t0)
    sources.push(lfo)
    nodes.push(lfoDepth)

    // Low drone stack: root (slightly detuned pair), fifth, octave.
    const drone: Array<[number, OscillatorType, number]> = [
      [55, "sine", 0.34],
      [55.45, "sine", 0.3],
      [82.41, "triangle", 0.16],
      [110.2, "sine", 0.06],
    ]
    const droneFilter = context.createBiquadFilter()
    droneFilter.type = "lowpass"
    droneFilter.frequency.setValueAtTime(230, t0)
    droneFilter.Q.setValueAtTime(0.6, t0)
    droneFilter.connect(bus)
    nodes.push(droneFilter)
    for (const [freq, type, gain] of drone) {
      const osc = context.createOscillator()
      osc.type = type
      osc.frequency.setValueAtTime(freq, t0)
      const g = context.createGain()
      g.gain.setValueAtTime(gain, t0)
      osc.connect(g)
      g.connect(droneFilter)
      osc.start(t0)
      sources.push(osc)
      nodes.push(g)
    }

    // Slow breathing wind / distant howl: brown noise through a moving bandpass.
    const windBuffer = noiseBuffer(context, "brown")
    if (windBuffer !== null) {
      const wind = context.createBufferSource()
      wind.buffer = windBuffer
      wind.loop = true
      const windFilter = context.createBiquadFilter()
      windFilter.type = "bandpass"
      windFilter.frequency.setValueAtTime(230, t0)
      windFilter.Q.setValueAtTime(2.4, t0)
      const windGain = context.createGain()
      windGain.gain.setValueAtTime(0.55, t0)
      const windLfo = context.createOscillator()
      windLfo.type = "sine"
      windLfo.frequency.setValueAtTime(0.05, t0)
      const windLfoDepth = context.createGain()
      windLfoDepth.gain.setValueAtTime(110, t0)
      windLfo.connect(windLfoDepth)
      windLfoDepth.connect(windFilter.frequency)
      wind.connect(windFilter)
      windFilter.connect(windGain)
      windGain.connect(bus)
      wind.start(t0)
      windLfo.start(t0)
      sources.push(wind, windLfo)
      nodes.push(windFilter, windGain, windLfoDepth)
    }

    const graph: AmbienceGraph = {
      bus,
      sources,
      nodes,
      timers: [],
      crackles: new Set(),
      rng: mulberry32(0xc0ffee),
    }

    // Sparse torch crackle: one soft tick every ~0.65 s, sometimes skipped.
    const timer = setInterval(() => {
      if (ambience !== graph) return
      if (graph.rng() < 0.55) spawnCrackle(graph, context)
    }, 650)
    graph.timers.push(timer)
    ambience = graph
  } catch {
    ambience = null
  }
}

/** Stop and tear down the ambient room tone (idempotent, never throws). */
export function stopAmbience(): void {
  const graph = ambience
  if (graph === null) return
  ambience = null
  try {
    for (const timer of graph.timers) clearInterval(timer)
    for (const crackle of graph.crackles) {
      safeStop(crackle)
      safeDisconnect(crackle)
    }
    graph.crackles.clear()
    for (const source of graph.sources) {
      safeStop(source)
      safeDisconnect(source)
    }
    for (const node of graph.nodes) safeDisconnect(node)
  } catch {
    // Teardown is best-effort.
  }
}

/** `true` while the ambient room tone is running. */
export function isAmbienceRunning(): boolean {
  return ambience !== null
}

/* -------------------------------------------------------------------------- */
/* Test hooks                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Reset all module state for tests: stops ambience, closes the context,
 * clears the throttle table, noise buffers and the gesture flag.
 */
export function __resetSfxForTests(): void {
  stopAmbience()
  lastPlayedAt.clear()
  noiseCache = new WeakMap()
  const previous = ctx
  ctx = null
  master = null
  masterFor = null
  unlocked = false
  if (previous !== null) {
    try {
      if (typeof previous.close === "function") {
        const result = previous.close() as Promise<void> | undefined
        if (result && typeof result.catch === "function") result.catch(() => {})
      }
    } catch {
      // Ignore close failures on fake / already-closed contexts.
    }
  }
}

