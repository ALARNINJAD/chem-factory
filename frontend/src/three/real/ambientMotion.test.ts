import { describe, expect, it } from "vitest"

import {
  CHANDELIER_SWAY,
  NOTE_FLUTTER,
  PLANT_SWAY,
  ambientSway,
  chandelierSway,
} from "./ambientMotion"

describe("ambientMotion", () => {
  it("pins the ambient values", () => {
    expect([
      CHANDELIER_SWAY.amplitudeRad,
      CHANDELIER_SWAY.periodSec,
      PLANT_SWAY.amplitudeRad,
      PLANT_SWAY.periodSec,
      NOTE_FLUTTER.amplitudeRad,
      NOTE_FLUTTER.periodSec,
    ]).toEqual([0.012, 7, 0.025, 5.5, 0.05, 3.2])
  })

  it("sways on a sine wave", () => {
    expect(ambientSway(0, 0.05, 4)).toBe(0)
    expect(ambientSway(1, 0.05, 4)).toBeCloseTo(0.05)
    expect(ambientSway(2, 0.05, 4)).toBeCloseTo(0)
    expect(ambientSway(3, 0.05, 4)).toBeCloseTo(-0.05)
    expect(ambientSway(0, 0.05, 4, Math.PI / 2)).toBeCloseTo(0.05)
  })

  it("freezes under reduced motion", () => {
    expect(ambientSway(1, 0.05, 4, 0, true)).toBe(0)
    expect(chandelierSway(1.75, true)).toEqual({ x: 0, z: 0 })
  })

  it("chandelierSway returns small x and z angles", () => {
    const { x, z } = chandelierSway(1.75)
    expect(Math.abs(z)).toBeLessThanOrEqual(0.012)
    expect(Math.abs(x)).toBeLessThanOrEqual(0.008)
  })
})
