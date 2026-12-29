/**
 * Shared renderer quality settings for the real-3D hub and landing hero.
 *
 * ACES Filmic tone mapping (exposure 1.08), sRGB output, PCF soft shadows and
 * a half-resolution transmission buffer so physical glass stays affordable.
 */
import * as THREE from "three"

/** ACES Filmic exposure for the real-3D scenes. */
export const REAL_TONE_MAPPING_EXPOSURE = 1.0
/** Canvas device-pixel-ratio range for the real-3D pipeline. */
export const REAL_DPR_RANGE: [number, number] = [1, 2]
/** Transmission buffer scale (fraction of the drawing buffer). */
export const REAL_TRANSMISSION_SCALE = 0.6

/**
 * Applies the real-3D renderer settings to a WebGLRenderer (idempotent).
 * three r188 removed `PCFSoftShadowMap` (it warns and falls back to
 * `PCFShadowMap`), so the soft PCF filter is selected directly.
 */
export function configureRealRenderer(gl: THREE.WebGLRenderer): void {
  gl.toneMapping = THREE.ACESFilmicToneMapping
  gl.toneMappingExposure = REAL_TONE_MAPPING_EXPOSURE
  gl.outputColorSpace = THREE.SRGBColorSpace
  gl.shadowMap.enabled = true
  gl.shadowMap.type = THREE.PCFShadowMap
  gl.transmissionResolutionScale = REAL_TRANSMISSION_SCALE
}

/** R3F `gl` props shared by the hub canvas and the hero canvas. */
export const REAL_GL_PROPS = {
  antialias: true,
  alpha: false,
  stencil: false,
  powerPreference: "high-performance",
} as const
