/**
 * Pure ambient sway helpers for the real 3D room — chandelier pendulum, potted
 * plant leaves and hanging parchment notes. All return `0` under reduced
 * motion, so callers can write the value every frame unconditionally.
 */

/** Chandelier pendulum: tiny amplitude, slow period. */
export const CHANDELIER_SWAY = { amplitudeRad: 0.012, periodSec: 7 } as const
/** Potted plant leaves rock gently. */
export const PLANT_SWAY = { amplitudeRad: 0.025, periodSec: 5.5 } as const
/** Hanging parchment notes flutter a little faster. */
export const NOTE_FLUTTER = { amplitudeRad: 0.05, periodSec: 3.2 } as const

/** Sine sway in radians. `0` when `reducedMotion` (or a non-positive period). */
export function ambientSway(
  t: number,
  amplitudeRad: number,
  periodSec: number,
  phase = 0,
  reducedMotion = false
): number {
  if (reducedMotion || !(periodSec > 0)) return 0
  return Math.sin((t / periodSec) * Math.PI * 2 + phase) * amplitudeRad
}

/** Chandelier body angles (`x` tilt, `z` pendulum sway). */
export function chandelierSway(
  t: number,
  reducedMotion = false
): { readonly x: number; readonly z: number } {
  return {
    x: ambientSway(
      t,
      CHANDELIER_SWAY.amplitudeRad * 0.6,
      CHANDELIER_SWAY.periodSec * 0.63,
      0.9,
      reducedMotion
    ),
    z: ambientSway(
      t,
      CHANDELIER_SWAY.amplitudeRad,
      CHANDELIER_SWAY.periodSec,
      0,
      reducedMotion
    ),
  }
}
