/**
 * Test-only fake Web Audio implementation used by `sfx.test.ts` and
 * `useSfxBridge.test.tsx`. It records every node and AudioParam write so tests
 * can assert what the synth engine built, started, stopped and disconnected.
 * Not imported by application code (tree-shaken from production builds).
 */

export interface ParamEvent {
  readonly kind: "set" | "linear" | "exp"
  readonly value: number
  readonly time: number
}

export class FakeAudioParam {
  value: number
  readonly events: ParamEvent[] = []

  constructor(value = 0) {
    this.value = value
  }

  private record(kind: ParamEvent["kind"], value: number, time: number) {
    if (!Number.isFinite(value) || !Number.isFinite(time)) {
      throw new TypeError("non-finite AudioParam event")
    }
    this.value = value
    this.events.push({ kind, value, time })
    return this
  }

  setValueAtTime(value: number, time: number): this {
    return this.record("set", value, time)
  }

  linearRampToValueAtTime(value: number, time: number): this {
    return this.record("linear", value, time)
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    if (value <= 0) {
      throw new RangeError("exponentialRampToValueAtTime needs a positive value")
    }
    return this.record("exp", value, time)
  }
}

export class FakeNode {
  connections: unknown[] = []
  disconnectCount = 0

  connect<T>(destination: T): T {
    this.connections.push(destination)
    return destination
  }

  disconnect(): void {
    this.disconnectCount += 1
    this.connections = []
  }
}

export class FakeScheduledSource extends FakeNode {
  startTimes: number[] = []
  stopTimes: number[] = []
  onended: (() => void) | null = null

  start(when = 0): void {
    this.startTimes.push(when)
  }

  stop(when = 0): void {
    this.stopTimes.push(when)
  }
}

export class FakeOscillator extends FakeScheduledSource {
  type: OscillatorType = "sine"
  frequency = new FakeAudioParam(440)
  detune = new FakeAudioParam(0)
}

export class FakeBufferSource extends FakeScheduledSource {
  buffer: FakeAudioBuffer | null = null
  loop = false
  playbackRate = new FakeAudioParam(1)
}

export class FakeGain extends FakeNode {
  gain = new FakeAudioParam(1)
}

export class FakeBiquadFilter extends FakeNode {
  type: BiquadFilterType = "lowpass"
  frequency = new FakeAudioParam(350)
  Q = new FakeAudioParam(1)
  gain = new FakeAudioParam(0)
}

export class FakeDelay extends FakeNode {
  delayTime = new FakeAudioParam(0)
}

export interface FakeAudioBuffer {
  readonly numberOfChannels: number
  readonly length: number
  readonly sampleRate: number
  readonly duration: number
  getChannelData(channel: number): Float32Array
}

/**
 * Minimal `AudioContext` stand-in. Every factory pushes the created node into
 * a public list; `resumeBehavior` simulates autoplay-policy outcomes.
 */
export class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  /** State of newly constructed contexts (simulates a not-yet-unlocked page). */
  static defaultState: "suspended" | "running" = "running"

  static reset(): void {
    FakeAudioContext.instances = []
    FakeAudioContext.defaultState = "running"
  }

  static get latest(): FakeAudioContext {
    const instance = FakeAudioContext.instances.at(-1)
    if (instance === undefined) throw new Error("no FakeAudioContext created")
    return instance
  }

  currentTime = 0
  state: "suspended" | "running" | "closed" = FakeAudioContext.defaultState
  sampleRate = 44100
  destination = {
    connect: () => undefined,
    disconnect: () => undefined,
  }

  oscillators: FakeOscillator[] = []
  bufferSources: FakeBufferSource[] = []
  gains: FakeGain[] = []
  filters: FakeBiquadFilter[] = []
  delays: FakeDelay[] = []

  resumeCalls = 0
  closeCalls = 0
  resumeBehavior: "resolve" | "reject" | "pending" = "resolve"
  /** When true a successful `resume()` flips `suspended` → `running`. */
  resumeMakesRunning = false

  constructor() {
    FakeAudioContext.instances.push(this)
  }

  createOscillator(): FakeOscillator {
    const node = new FakeOscillator()
    this.oscillators.push(node)
    return node
  }

  createBufferSource(): FakeBufferSource {
    const node = new FakeBufferSource()
    this.bufferSources.push(node)
    return node
  }

  createGain(): FakeGain {
    const node = new FakeGain()
    this.gains.push(node)
    return node
  }

  createBiquadFilter(): FakeBiquadFilter {
    const node = new FakeBiquadFilter()
    this.filters.push(node)
    return node
  }

  createDelay(): FakeDelay {
    const node = new FakeDelay()
    this.delays.push(node)
    return node
  }

  createBuffer(
    channels: number,
    length: number,
    sampleRate: number
  ): FakeAudioBuffer {
    const data = Array.from(
      { length: Math.max(1, channels) },
      () => new Float32Array(length)
    )
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (channel: number) => data[channel] ?? data[0],
    }
  }

  resume(): Promise<void> {
    this.resumeCalls += 1
    if (this.resumeBehavior === "reject") {
      return Promise.reject(new Error("autoplay blocked"))
    }
    if (this.resumeBehavior === "pending") {
      return new Promise<void>(() => {
        // Never settles (suspended until a real gesture).
      })
    }
    if (this.resumeMakesRunning && this.state === "suspended") {
      this.state = "running"
    }
    return Promise.resolve()
  }

  close(): Promise<void> {
    this.closeCalls += 1
    this.state = "closed"
    return Promise.resolve()
  }

  /* ------------------------------ helpers ------------------------------ */

  /** All scheduled sources (oscillators + buffer sources). */
  get sources(): Array<FakeOscillator | FakeBufferSource> {
    return [...this.oscillators, ...this.bufferSources]
  }

  /** Sources that had `start()` called. */
  get startedSources(): Array<FakeOscillator | FakeBufferSource> {
    return this.sources.filter((source) => source.startTimes.length > 0)
  }

  /** Every node created on this context. */
  get allNodes(): FakeNode[] {
    return [
      ...this.oscillators,
      ...this.bufferSources,
      ...this.gains,
      ...this.filters,
      ...this.delays,
    ]
  }
}
