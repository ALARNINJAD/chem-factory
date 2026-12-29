import { describe, expect, it } from "vitest"

import {
  WORLD_SPOT_MARGIN,
  clampToViewport,
  spotTopLeft,
  truncateLabel,
} from "./geometry"

describe("clampToViewport", () => {
  const viewport = { width: 400, height: 300 }

  it("keeps a box that already fits untouched", () => {
    expect(clampToViewport(100, 80, 120, 60, 12, viewport)).toEqual({
      x: 100,
      y: 80,
      clampedX: false,
      clampedY: false,
    })
  })

  it("pulls a box inside the viewport from every edge with the margin gap", () => {
    // Right + bottom overflow.
    expect(clampToViewport(350, 280, 120, 60, 12, viewport)).toEqual({
      x: 268, // 400 − 120 − 12
      y: 228, // 300 − 60 − 12
      clampedX: true,
      clampedY: true,
    })
    // Left + top overflow.
    expect(clampToViewport(-40, -10, 120, 60, 12, viewport)).toEqual({
      x: 12,
      y: 12,
      clampedX: true,
      clampedY: true,
    })
  })

  it("pins an oversized box to the margin so its start stays readable", () => {
    const wide = clampToViewport(50, 20, 500, 400, 12, viewport)
    expect(wide.x).toBe(12)
    expect(wide.y).toBe(12)
    expect(wide.clampedX).toBe(true)
    expect(wide.clampedY).toBe(true)
  })

  it("falls back to the window viewport and default margin", () => {
    const result = clampToViewport(10_000, 10_000, 100, 50)
    expect(WORLD_SPOT_MARGIN).toBe(12)
    expect(result.x).toBe(window.innerWidth - 100 - 12)
    expect(result.y).toBe(window.innerHeight - 50 - 12)
    expect(result.clampedX).toBe(true)
    expect(result.clampedY).toBe(true)
  })

  it("leaves the position untouched without a usable viewport (SSR / jsdom)", () => {
    for (const bad of [null, { width: 0, height: 300 }, { width: 400, height: -1 }]) {
      expect(clampToViewport(500, -20, 100, 50, 12, bad)).toEqual({
        x: 500,
        y: -20,
        clampedX: false,
        clampedY: false,
      })
    }
  })

  it("handles non-finite inputs safely", () => {
    expect(clampToViewport(Number.NaN, Number.NaN, 100, 50, 12, viewport)).toEqual({
      x: 12,
      y: 12,
      clampedX: true,
      clampedY: true,
    })
    // Negative sizes count as 0; a non-finite margin counts as 0.
    expect(clampToViewport(1000, 1000, -5, Number.NaN, Number.NaN, viewport)).toEqual({
      x: 400,
      y: 300,
      clampedX: true,
      clampedY: true,
    })
  })
})

describe("spotTopLeft", () => {
  const size = { width: 100, height: 40 }

  it("places the box per placement relative to the anchor pixel", () => {
    expect(spotTopLeft(200, 150, size, "center")).toEqual({ x: 150, y: 130 })
    expect(spotTopLeft(200, 150, size, "center-bottom")).toEqual({
      x: 150,
      y: 110,
    })
    expect(spotTopLeft(200, 150, size, "center-top")).toEqual({
      x: 150,
      y: 150,
    })
    expect(spotTopLeft(200, 150, size, "right")).toEqual({ x: 200, y: 130 })
    expect(spotTopLeft(200, 150, size, "left")).toEqual({ x: 100, y: 130 })
  })

  it("treats non-finite / negative sizes as zero", () => {
    expect(
      spotTopLeft(200, 150, { width: Number.NaN, height: -10 }, "center")
    ).toEqual({ x: 200, y: 150 })
  })
})

describe("truncateLabel", () => {
  it("keeps text that already fits", () => {
    expect(truncateLabel("Glowmoss", 14)).toBe("Glowmoss")
    expect(truncateLabel("  Glowmoss  ", 14)).toBe("Glowmoss")
  })

  it("shortens to at most max code points including the ellipsis", () => {
    const out = truncateLabel("Fizzy Tonic Deluxe", 10)
    expect(out).toBe("Fizzy Ton…")
    expect(Array.from(out).length).toBeLessThanOrEqual(10)
    expect(truncateLabel("abcdefghijklmnop", 14)).toBe("abcdefghijklm…")
  })

  it("never splits surrogate pairs and handles tiny budgets", () => {
    const emoji = "🧪".repeat(10)
    const out = truncateLabel(emoji, 4)
    expect(Array.from(out)).toHaveLength(4)
    expect(out.endsWith("…")).toBe(true)
    expect(truncateLabel("abc", 0)).toBe("")
    expect(truncateLabel("abc", 1)).toBe("…")
    expect(truncateLabel("abc", -3)).toBe("")
  })
})
