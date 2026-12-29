import { describe, expect, it } from "vitest"

import {
  emitPickArc,
  subscribePickArc,
  type PickArcEvent,
} from "./pickArcBus"

const baseInput = {
  slot: 2 as const,
  mixId: 7,
  name: "Sunlit Tonic",
  type: "liquid",
  logo: null,
  materialId: 12,
}

describe("pickArcBus", () => {
  it("delivers the event with an incremented nonce and default target shelf-1", () => {
    const seen: PickArcEvent[] = []
    const off = subscribePickArc((event) => seen.push(event))

    const first = emitPickArc(baseInput)
    const second = emitPickArc(baseInput)

    expect(second).toBe(first + 1)
    expect(seen).toHaveLength(2)
    expect(seen[0]).toMatchObject({ ...baseInput, to: "shelf-1", nonce: first })
    expect(seen[1].nonce).toBe(second)

    off()
    emitPickArc(baseInput)
    expect(seen).toHaveLength(2)
  })

  it("respects an explicit to target", () => {
    const seen: PickArcEvent[] = []
    const off = subscribePickArc((event) => seen.push(event))
    emitPickArc({ ...baseInput, to: "shelf-2" })
    off()
    expect(seen[0].to).toBe("shelf-2")
  })
})
