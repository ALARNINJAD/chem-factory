/**
 * Tiny pub/sub for the decorative pickup arc. Button-driven picks emit an
 * event (`slot` + mix snapshot); the single mounted `<PickArc />` overlay
 * animates it toward the first owned shelf bay. No state, no React.
 */
import type { MixerSlot } from "@/api/types"

/** Shelf bay the arc targets (subset of the hub hotspot ids). */
export type PickArcTarget = "shelf-1" | "shelf-2" | "shelf-3" | "shelf-4"

export interface PickArcEvent {
  readonly nonce: number
  readonly slot: MixerSlot
  /** Shelf bay the container arcs toward; always the first owned bay. */
  readonly to: PickArcTarget
  readonly mixId: number
  readonly name: string
  readonly type: string
  readonly logo: unknown
  readonly materialId: number
}

export type PickArcInput = Omit<PickArcEvent, "nonce" | "to"> & {
  to?: PickArcTarget
}

type Listener = (event: PickArcEvent) => void

const listeners = new Set<Listener>()
let nonce = 0

/** Emits a pick-arc event; returns its nonce. */
export function emitPickArc(input: PickArcInput): number {
  nonce += 1
  const event: PickArcEvent = { ...input, to: input.to ?? "shelf-1", nonce }
  for (const listener of [...listeners]) listener(event)
  return nonce
}

/** Subscribes to pick-arc events; returns an unsubscribe function. */
export function subscribePickArc(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
