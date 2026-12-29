import { describe, expect, it } from "vitest"
import { allQueryKeys, qk } from "./keys"

describe("qk query keys (design 04 §5.5)", () => {
  it("matches the exact root key arrays of the design", () => {
    expect(qk).toEqual({
      profile: ["profile"],
      inventory: ["inventory"],
      market: ["market"],
      mixers: ["mixers"],
      mixes: ["mixes"],
      robotEvents: ["robot-events"],
    })
  })

  it("uses single-segment root keys with unique, stable literals", () => {
    const keys = Object.values(qk)
    for (const key of keys) expect(key).toHaveLength(1)
    const roots = keys.map((key) => key[0])
    expect(new Set(roots).size).toBe(keys.length)
    expect(qk.profile).toBe(qk.profile)
    expect(qk.robotEvents).toBe(qk.robotEvents)
  })

  it("allQueryKeys lists all six roots for invalidate-all flows", () => {
    expect(allQueryKeys).toHaveLength(6)
    expect(new Set(allQueryKeys)).toEqual(new Set(Object.values(qk)))
  })
})
