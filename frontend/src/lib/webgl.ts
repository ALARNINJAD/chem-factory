/**
 * Capability probes used to pick between the 3D hub and the 2D workbench.
 * Every probe is safe in jsdom/SSR and never throws.
 */

/** Minimal shape of the Network Information API we rely on (not in lib.dom). */
interface NetworkInformationLike {
  saveData?: boolean
}

type NavigatorWithConnection = Navigator & {
  connection?: NetworkInformationLike
}

let webgl2Support: boolean | undefined

function detectWebGL2(): boolean {
  try {
    if (typeof document === "undefined") return false
    const canvas = document.createElement("canvas")
    if (typeof canvas.getContext !== "function") return false
    const gl = canvas.getContext("webgl2")
    if (!gl) return false
    // Release the probe context right away: browsers cap live WebGL contexts.
    gl.getExtension("WEBGL_lose_context")?.loseContext()
    return true
  } catch {
    return false
  }
}

/** WebGL2 availability, probed once and cached. Never throws. */
export function hasWebGL2(): boolean {
  if (webgl2Support === undefined) webgl2Support = detectWebGL2()
  return webgl2Support
}

/** Alias of {@link hasWebGL2}. */
export const supportsWebGL2 = hasWebGL2

/**
 * True when the browser reports Save-Data (`navigator.connection.saveData`),
 * in which case the app stays on the lightweight 2D view. Never throws.
 */
export function prefersReducedData(): boolean {
  try {
    if (typeof navigator === "undefined") return false
    const connection = (navigator as NavigatorWithConnection).connection
    return connection?.saveData === true
  } catch {
    return false
  }
}

/** Alias of {@link prefersReducedData}. */
export const isSaveData = prefersReducedData
