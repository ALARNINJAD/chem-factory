/**
 * Procedural dark-fantasy set-dressing geometry & textures (real 3D geometry,
 * smooth CanvasTextures — no sprites, no pixel art).
 *
 * Everything here is built once per process and cached at module level:
 * gothic window (stone frame + stained glass + tracery), iron chandelier,
 * floor candelabras, bookcase + grimoire rows, alchemy table, barrels, arcane
 * crystal clusters, skull, cobwebs, soft contact-shadow / glow / moon-shaft
 * gradient textures. Components in `RealDressing.tsx` mount the geometry.
 */
import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"

// ── Merge helpers ────────────────────────────────────────────────────────────

export interface SolidPart {
  readonly geometry: THREE.BufferGeometry
  readonly matrix?: THREE.Matrix4
}

/** Builds a TRS matrix (radians). */
export function trs(
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  )
}

/** Merges solid parts (position + normal only) into one BufferGeometry. */
export function mergeSolidParts(parts: readonly SolidPart[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = []
  for (const part of parts) {
    const geometry = part.geometry.index
      ? part.geometry.toNonIndexed()
      : part.geometry.clone()
    if (part.matrix) geometry.applyMatrix4(part.matrix)
    for (const key of Object.keys(geometry.attributes)) {
      if (key !== "position" && key !== "normal") geometry.deleteAttribute(key)
    }
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals()
    geometry.morphAttributes = {}
    prepared.push(geometry)
  }
  const merged = mergeGeometries(prepared, false)
  for (const geometry of prepared) geometry.dispose()
  if (!merged) throw new Error("mergeSolidParts: mergeGeometries failed")
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): SolidPart {
  return { geometry: new THREE.BoxGeometry(w, h, d), matrix: trs(x, y, z, rx, ry, rz) }
}

function cyl(
  rTop: number,
  rBottom: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 14
): SolidPart {
  return {
    geometry: new THREE.CylinderGeometry(rTop, rBottom, h, segments),
    matrix: trs(x, y, z, rx, ry, rz),
  }
}

function sphere(
  r: number,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
  detail = 16
): SolidPart {
  return {
    geometry: new THREE.SphereGeometry(r, detail, Math.max(8, Math.round(detail * 0.7))),
    matrix: trs(x, y, z, 0, 0, 0, sx, sy, sz),
  }
}

function torus(
  radius: number,
  tube: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  arc = Math.PI * 2,
  radial = 10,
  tubular = 28
): SolidPart {
  return {
    geometry: new THREE.TorusGeometry(radius, tube, radial, tubular, arc),
    matrix: trs(x, y, z, rx, ry, rz),
  }
}

// ── Soft gradient textures (smooth, LinearFilter) ────────────────────────────

function makeCanvas(w: number, h: number): {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
} | null {
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  return { canvas, ctx }
}

function finishTexture(
  canvas: HTMLCanvasElement,
  name: string,
  options: { srgb?: boolean; clamp?: boolean; anisotropy?: number } = {}
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas)
  texture.name = name
  texture.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.anisotropy = options.anisotropy ?? 4
  texture.wrapS = options.clamp === false ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

let softShadowTexture: THREE.CanvasTexture | null | undefined

/** Smooth radial dark blob for contact shadows (real 3D discs, not sprites). */
export function getSoftShadowTexture(): THREE.CanvasTexture | null {
  if (softShadowTexture !== undefined) return softShadowTexture
  softShadowTexture = null
  const made = makeCanvas(128, 128)
  if (!made) return null
  const { canvas, ctx } = made
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, "rgba(0,0,0,0.72)")
  g.addColorStop(0.45, "rgba(0,0,0,0.5)")
  g.addColorStop(0.78, "rgba(0,0,0,0.16)")
  g.addColorStop(1, "rgba(0,0,0,0)")
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  softShadowTexture = finishTexture(canvas, "real:soft-shadow")
  return softShadowTexture
}

let softGlowTexture: THREE.CanvasTexture | null | undefined

/** Smooth radial light blob for additive floor pools / arcane halos. */
export function getSoftGlowTexture(): THREE.CanvasTexture | null {
  if (softGlowTexture !== undefined) return softGlowTexture
  softGlowTexture = null
  const made = makeCanvas(128, 128)
  if (!made) return null
  const { canvas, ctx } = made
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, "rgba(255,255,255,0.85)")
  g.addColorStop(0.35, "rgba(255,255,255,0.4)")
  g.addColorStop(0.72, "rgba(255,255,255,0.1)")
  g.addColorStop(1, "rgba(255,255,255,0)")
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  softGlowTexture = finishTexture(canvas, "real:soft-glow")
  return softGlowTexture
}

let shaftTexture: THREE.CanvasTexture | null | undefined

/** Vertical alpha gradient (bright near the window → fades down the beam). */
export function getMoonShaftTexture(): THREE.CanvasTexture | null {
  if (shaftTexture !== undefined) return shaftTexture
  shaftTexture = null
  const made = makeCanvas(64, 256)
  if (!made) return null
  const { canvas, ctx } = made
  const g = ctx.createLinearGradient(0, 0, 0, 256)
  g.addColorStop(0, "rgba(255,255,255,0)")
  g.addColorStop(0.12, "rgba(255,255,255,0.85)")
  g.addColorStop(0.42, "rgba(255,255,255,0.5)")
  g.addColorStop(0.78, "rgba(255,255,255,0.2)")
  g.addColorStop(1, "rgba(255,255,255,0)")
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 256)
  // Soft horizontal falloff so the shaft has no hard side edges.
  const side = ctx.createLinearGradient(0, 0, 64, 0)
  side.addColorStop(0, "rgba(0,0,0,1)")
  side.addColorStop(0.28, "rgba(0,0,0,0.15)")
  side.addColorStop(0.5, "rgba(0,0,0,0)")
  side.addColorStop(0.72, "rgba(0,0,0,0.15)")
  side.addColorStop(1, "rgba(0,0,0,1)")
  ctx.globalCompositeOperation = "destination-out"
  ctx.fillStyle = side
  ctx.fillRect(0, 0, 64, 256)
  ctx.globalCompositeOperation = "source-over"
  shaftTexture = finishTexture(canvas, "real:moon-shaft")
  return shaftTexture
}

// ── Stained-glass gothic window ──────────────────────────────────────────────

let stainedGlassTexture: THREE.CanvasTexture | null | undefined

/** Painted leaded stained-glass panel (pointed arch, crescent moon, jewels). */
export function getStainedGlassTexture(): THREE.CanvasTexture | null {
  if (stainedGlassTexture !== undefined) return stainedGlassTexture
  stainedGlassTexture = null
  const made = makeCanvas(384, 640)
  if (!made) return null
  const { canvas, ctx } = made
  const W = canvas.width
  const H = canvas.height

  ctx.fillStyle = "#05060d"
  ctx.fillRect(0, 0, W, H)

  const arch = () => {
    ctx.beginPath()
    ctx.moveTo(16, 624)
    ctx.lineTo(16, 268)
    ctx.quadraticCurveTo(20, 110, 192, 14)
    ctx.quadraticCurveTo(364, 110, 368, 268)
    ctx.lineTo(368, 624)
    ctx.closePath()
  }

  // Background glow: deep indigo with a cold moonlit centre.
  arch()
  ctx.save()
  ctx.clip()
  const bg = ctx.createRadialGradient(192, 300, 20, 192, 330, 360)
  bg.addColorStop(0, "#26366e")
  bg.addColorStop(0.45, "#141d45")
  bg.addColorStop(1, "#070a1c")
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // Leaded diamond lattice of jewel-toned glass.
  const glassColors = [
    "#1c3a8a", "#26287a", "#4a2a8c", "#16585a", "#1f6a4e",
    "#7a4a1c", "#5c1c3a", "#27407e", "#3a2a6a", "#1a4a6a",
  ]
  let seed = 1337
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const cell = 46
  ctx.lineWidth = 6
  ctx.strokeStyle = "#04050b"
  for (let row = -2; row < 16; row++) {
    for (let col = -1; col < 11; col++) {
      const cx = col * cell + (row % 2 === 0 ? 0 : cell / 2)
      const cy = row * (cell * 0.62) + 40
      const pick = glassColors[Math.floor(rand() * glassColors.length)]
      ctx.beginPath()
      ctx.moveTo(cx, cy - cell * 0.42)
      ctx.lineTo(cx + cell * 0.5, cy)
      ctx.lineTo(cx, cy + cell * 0.42)
      ctx.lineTo(cx - cell * 0.5, cy)
      ctx.closePath()
      ctx.globalAlpha = 0.72 + rand() * 0.28
      ctx.fillStyle = pick
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.stroke()
    }
  }

  // Three lancet light panels at the bottom.
  for (const [lx, c1, c2] of [
    [98, "#0f4a52", "#1f8a7a"],
    [192, "#3a2a78", "#6a4ac0"],
    [286, "#5a3418", "#b06a28"],
  ] as const) {
    const g = ctx.createLinearGradient(0, 390, 0, 620)
    g.addColorStop(0, c2)
    g.addColorStop(1, c1)
    ctx.fillStyle = g
    ctx.fillRect(lx - 38, 402, 76, 218)
    ctx.strokeStyle = "#04050b"
    ctx.lineWidth = 9
    ctx.strokeRect(lx - 38, 402, 76, 218)
    // Roundel in each lancet.
    ctx.beginPath()
    ctx.arc(lx, 470, 22, 0, Math.PI * 2)
    ctx.fillStyle = c2
    ctx.fill()
    ctx.stroke()
  }

  // Crescent moon + stars in the upper tracery.
  const moonGlow = ctx.createRadialGradient(192, 262, 6, 192, 262, 130)
  moonGlow.addColorStop(0, "rgba(196,214,255,0.75)")
  moonGlow.addColorStop(0.4, "rgba(140,168,255,0.28)")
  moonGlow.addColorStop(1, "rgba(140,168,255,0)")
  ctx.fillStyle = moonGlow
  ctx.fillRect(40, 110, 304, 300)

  ctx.save()
  ctx.beginPath()
  ctx.arc(192, 258, 56, 0, Math.PI * 2)
  ctx.clip()
  const moonGrad = ctx.createLinearGradient(140, 200, 250, 320)
  moonGrad.addColorStop(0, "#f2f6ff")
  moonGrad.addColorStop(0.55, "#bcd0ff")
  moonGrad.addColorStop(1, "#7f9cf0")
  ctx.fillStyle = moonGrad
  ctx.fillRect(120, 190, 150, 140)
  ctx.fillStyle = "#101a3e"
  ctx.beginPath()
  ctx.arc(214, 240, 48, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = "#04050b"
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.arc(192, 258, 56, 0, Math.PI * 2)
  ctx.stroke()

  // Stars.
  ctx.fillStyle = "#eaf0ff"
  for (const [sx, sy, sr] of [
    [116, 176, 5], [272, 170, 4], [300, 236, 4.5], [86, 250, 4],
    [150, 118, 3.5], [244, 112, 3.5], [192, 84, 4],
  ] as const) {
    ctx.beginPath()
    ctx.arc(sx, sy, sr, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()

  // Outer lead border.
  arch()
  ctx.lineWidth = 12
  ctx.strokeStyle = "#03040a"
  ctx.stroke()

  stainedGlassTexture = finishTexture(canvas, "real:stained-glass", {
    srgb: true,
    anisotropy: 4,
  })
  return stainedGlassTexture
}

function archShape(halfWidth: number, springY: number, apexY: number): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(-halfWidth, 0)
  s.lineTo(-halfWidth, springY)
  s.quadraticCurveTo(
    -halfWidth * 0.94,
    apexY - (apexY - springY) * 0.3,
    0,
    apexY
  )
  s.quadraticCurveTo(
    halfWidth * 0.94,
    apexY - (apexY - springY) * 0.3,
    halfWidth,
    springY
  )
  s.lineTo(halfWidth, 0)
  s.closePath()
  return s
}

export interface GothicWindowGeometries {
  /** Stone frame (extruded pointed arch with the glass opening cut out). */
  readonly frame: THREE.BufferGeometry
  /** Stained-glass panel (planar arch with remapped 0..1 UVs). */
  readonly glass: THREE.BufferGeometry
  /** Iron mullion bars / Y-tracery / transom (merged). */
  readonly tracery: THREE.BufferGeometry
  /** Colonnettes, capitals, bases + sill (merged stone). */
  readonly stonework: THREE.BufferGeometry
}

let windowGeometries: GothicWindowGeometries | null = null

/** Cached geometry set of the gothic arched stained-glass window. */
export function getGothicWindowGeometries(): GothicWindowGeometries {
  if (windowGeometries) return windowGeometries

  const glassShape = archShape(0.72, 1.9, 2.74)
  const frameShape = archShape(0.94, 2.0, 3.04)
  // Hole = the glass opening (slightly smaller so the frame overlaps it).
  const hole = archShape(0.69, 1.88, 2.7)
  frameShape.holes.push(hole)

  const frame = new THREE.ExtrudeGeometry(frameShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 18,
  })
  frame.translate(0, 0, -0.1)
  frame.computeVertexNormals()

  const glass = new THREE.ShapeGeometry(glassShape, 18)
  // ShapeGeometry UVs are raw shape coordinates → remap to 0..1.
  const pos = glass.getAttribute("position")
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + 0.72) / 1.44
    uv[i * 2 + 1] = pos.getY(i) / 2.74
  }
  glass.setAttribute("uv", new THREE.BufferAttribute(uv, 2))

  // Dark iron tracery in front of the glass.
  const traceryParts: SolidPart[] = [
    box(0.05, 2.52, 0.05, 0, 1.36, 0.07),
    box(1.42, 0.05, 0.05, 0, 1.9, 0.07),
    // Pointed Y-tracery in the arch head.
    box(0.045, 0.74, 0.05, -0.21, 2.25, 0.07, 0, 0, 0.78),
    box(0.045, 0.74, 0.05, 0.21, 2.25, 0.07, 0, 0, -0.78),
    // Small quatrefoil ring in the apex.
    torus(0.13, 0.022, 0, 2.56, 0.07, 0, 0, 0, Math.PI * 2, 8, 24),
  ]
  const tracery = mergeSolidParts(traceryParts)

  // Flanking colonnettes, bases, capitals and the sill (dark stone).
  const stoneParts: SolidPart[] = [
    cyl(0.07, 0.07, 1.98, -0.9, 1.0, 0.06, 0, 0, 0, 12),
    cyl(0.07, 0.07, 1.98, 0.9, 1.0, 0.06, 0, 0, 0, 12),
    box(0.24, 0.12, 0.24, -0.9, 0.02, 0.06),
    box(0.24, 0.12, 0.24, 0.9, 0.02, 0.06),
    box(0.26, 0.11, 0.25, -0.9, 2.03, 0.06),
    box(0.26, 0.11, 0.25, 0.9, 2.03, 0.06),
    box(2.24, 0.16, 0.38, 0, -0.07, 0.08),
    // Keystone.
    box(0.2, 0.26, 0.3, 0, 3.06, 0.04),
  ]
  const stonework = mergeSolidParts(stoneParts)

  windowGeometries = { frame, glass, tracery, stonework }
  return windowGeometries
}

// ── Iron chandelier (ring + candles + flames + hanging herbs) ────────────────

export interface ChandelierGeometries {
  readonly iron: THREE.BufferGeometry
  readonly wax: THREE.BufferGeometry
  readonly flames: THREE.BufferGeometry
  readonly herbs: THREE.BufferGeometry
  readonly cloth: THREE.BufferGeometry
  /** Local flame centres (for flicker light / glow placement). */
  readonly candlePositions: readonly (readonly [number, number, number])[]
}

let chandelier: ChandelierGeometries | null = null

/** Cached chandelier geometry set (local origin = ring plane centre). */
export function getChandelierGeometries(): ChandelierGeometries {
  if (chandelier) return chandelier
  const ringR = 0.6
  const iron: SolidPart[] = [
    // Chain to the dark ceiling + hub.
    cyl(0.02, 0.02, 1.5, 0, 0.88, 0, 0, 0, 0, 10),
    cyl(0.075, 0.06, 0.34, 0, 0.05, 0, 0, 0, 0, 12),
    // Main ring, inner brace ring.
    torus(ringR, 0.045, 0, 0.0, 0, Math.PI / 2, 0, 0, Math.PI * 2, 12, 44),
    torus(ringR * 0.52, 0.028, 0, 0.0, 0, Math.PI / 2, 0, 0, Math.PI * 2, 10, 32),
    // Finial drop under the hub.
    sphere(0.075, 0, -0.14, 0, 1, 1.2, 1, 12),
    cyl(0.02, 0.05, 0.12, 0, -0.24, 0, 0, 0, 0, 10),
  ]
  const wax: SolidPart[] = []
  const flames: SolidPart[] = []
  const candlePositions: [number, number, number][] = []
  const candleHeights = [0.22, 0.17, 0.25, 0.18, 0.23, 0.16]
  for (let k = 0; k < 6; k++) {
    const angle = (k / 6) * Math.PI * 2 + Math.PI / 6
    const cx = Math.cos(angle) * ringR
    const cz = Math.sin(angle) * ringR
    // Spoke, cup, drip pan.
    iron.push(box(0.04, 0.04, ringR, cx / 2, 0.03, cz / 2, 0, -angle + Math.PI / 2, 0))
    iron.push(cyl(0.085, 0.055, 0.07, cx, 0.085, cz, 0, 0, 0, 12))
    iron.push(cyl(0.11, 0.1, 0.018, cx, 0.055, cz, 0, 0, 0, 12))
    // Candle.
    const h = candleHeights[k]
    const baseY = 0.12
    wax.push(cyl(0.032, 0.036, h, cx, baseY + h / 2, cz, 0, 0, 0, 10))
    const flameY = baseY + h + 0.075
    candlePositions.push([cx, flameY, cz])
    flames.push({
      geometry: new THREE.SphereGeometry(0.05, 10, 8),
      matrix: trs(cx, flameY, cz, 0, 0, 0, 0.82, 1.65, 0.82),
    })
  }
  // Hanging dried-herb bundles + tattered cloth strips from the ring.
  const herbs: SolidPart[] = []
  const cloth: SolidPart[] = []
  for (let k = 0; k < 3; k++) {
    const angle = (k / 3) * Math.PI * 2 + 0.3
    const hx = Math.cos(angle) * ringR
    const hz = Math.sin(angle) * ringR
    // Twine + stems.
    herbs.push(cyl(0.012, 0.012, 0.38, hx, -0.22, hz, 0, 0, 0, 6))
    // Leaves: small elongated octahedra fanning below the tie.
    for (let l = 0; l < 6; l++) {
      const a = (l / 6) * Math.PI * 2 + k
      herbs.push({
        geometry: new THREE.OctahedronGeometry(0.062, 0),
        matrix: trs(
          hx + Math.cos(a) * 0.045,
          -0.32 - (l % 3) * 0.035,
          hz + Math.sin(a) * 0.045,
          0.3 * Math.cos(a),
          a,
          0.3 * Math.sin(a),
          0.75,
          1.7,
          0.75
        ),
      })
    }
  }
  for (let k = 0; k < 2; k++) {
    const angle = (k / 2) * Math.PI * 2 + 2.1
    const px = Math.cos(angle) * ringR
    const pz = Math.sin(angle) * ringR
    // Tattered cloth strip (narrow tapered boxes).
    cloth.push(box(0.16, 0.34, 0.012, px, -0.2, pz, 0, -angle, 0.05))
    cloth.push(box(0.1, 0.22, 0.012, px, -0.46, pz, 0.08, -angle, -0.08))
  }

  chandelier = {
    iron: mergeSolidParts(iron),
    wax: mergeSolidParts(wax),
    flames: mergeSolidParts(flames),
    herbs: mergeSolidParts(herbs),
    cloth: mergeSolidParts(cloth),
    candlePositions,
  }
  return chandelier
}

// ── Floor candelabra ─────────────────────────────────────────────────────────

export interface CandelabraGeometries {
  readonly iron: THREE.BufferGeometry
  readonly wax: THREE.BufferGeometry
  readonly flames: THREE.BufferGeometry
  readonly flameCentre: readonly [number, number, number]
}

let candelabra: CandelabraGeometries | null = null

/** Cached floor candelabra geometry (local origin on the floor). */
export function getCandelabraGeometries(): CandelabraGeometries {
  if (candelabra) return candelabra
  const iron: SolidPart[] = [
    // Three clawed feet + central stem.
    cyl(0.22, 0.26, 0.06, 0, 0.03, 0, 0, 0, 0, 16),
    cyl(0.045, 0.075, 0.14, 0, 0.13, 0, 0, 0, 0, 12),
    cyl(0.03, 0.04, 1.0, 0, 0.68, 0, 0, 0, 0, 12),
    sphere(0.07, 0, 0.42, 0, 1, 0.7, 1, 12),
    sphere(0.06, 0, 0.96, 0, 1, 0.7, 1, 12),
    box(0.66, 0.045, 0.045, 0, 1.2, 0),
    // Scroll arms.
    torus(0.11, 0.024, -0.21, 1.12, 0, 0, 0, 0, Math.PI * 0.9, 8, 18),
    torus(0.11, 0.024, 0.21, 1.12, 0, 0, 0, Math.PI * 0.1, Math.PI * 0.9, 8, 18),
    cyl(0.075, 0.05, 0.06, -0.3, 1.25, 0, 0, 0, 0, 12),
    cyl(0.075, 0.05, 0.06, 0.3, 1.25, 0, 0, 0, 0, 12),
    cyl(0.085, 0.055, 0.07, 0, 1.27, 0, 0, 0, 0, 12),
  ]
  const wax: SolidPart[] = [
    cyl(0.032, 0.036, 0.22, 0, 1.29 + 0.11, 0, 0, 0, 0, 10),
    cyl(0.03, 0.034, 0.17, -0.3, 1.28 + 0.085, 0, 0, 0, 0, 10),
    cyl(0.03, 0.034, 0.19, 0.3, 1.28 + 0.095, 0, 0, 0, 0, 10),
  ]
  const flames: SolidPart[] = [
    { geometry: new THREE.SphereGeometry(0.05, 10, 8), matrix: trs(0, 1.61, 0, 0, 0, 0, 0.82, 1.65, 0.82) },
    { geometry: new THREE.SphereGeometry(0.045, 10, 8), matrix: trs(-0.3, 1.545, 0, 0, 0, 0, 0.8, 1.6, 0.8) },
    { geometry: new THREE.SphereGeometry(0.045, 10, 8), matrix: trs(0.3, 1.57, 0, 0, 0, 0, 0.8, 1.6, 0.8) },
  ]
  candelabra = {
    iron: mergeSolidParts(iron),
    wax: mergeSolidParts(wax),
    flames: mergeSolidParts(flames),
    flameCentre: [0, 1.55, 0],
  }
  return candelabra
}

// ── Bookcase (merged wood frame + shelves) ───────────────────────────────────

let bookcaseWood: THREE.BufferGeometry | null = null

/** Cached bookcase carcass geometry (local: front = +Z, width 1.5, height 2.5). */
export function getBookcaseGeometry(): THREE.BufferGeometry {
  if (bookcaseWood) return bookcaseWood
  const parts: SolidPart[] = [
    box(1.5, 2.44, 0.04, 0, 1.28, -0.16),
    box(0.07, 2.5, 0.38, -0.715, 1.25, 0),
    box(0.07, 2.5, 0.38, 0.715, 1.25, 0),
    // Shelves.
    ...[0.09, 0.58, 1.07, 1.56, 2.05].map((y) => box(1.38, 0.05, 0.34, 0, y, 0)),
    // Top crown + pediment.
    box(1.62, 0.12, 0.46, 0, 2.53, 0.01),
    box(1.74, 0.07, 0.5, 0, 2.615, 0.01),
    // Plinth base.
    box(1.62, 0.14, 0.44, 0, 0.07, 0.0),
  ]
  bookcaseWood = mergeSolidParts(parts)
  return bookcaseWood
}

/** Deterministic grimoire layout for the bookcase's five shelves. */
export interface BookPose {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly width: number
  readonly height: number
  readonly depth: number
  readonly tilt: number
  readonly color: string
}

/** Book palette: muted gothic leathers (plum, oxblood, midnight, moss, bone). */
export const GRIMOIRE_COLORS = [
  "#3c2233", "#4a1c26", "#1f2c4e", "#283c34", "#4a3a22",
  "#2a2634", "#5a2430", "#36304e", "#5e4a2c", "#22364a",
] as const

/** Deterministic book rows for the bookcase (shelf tops at 0.115…2.075). */
export function getBookcaseBooks(): BookPose[] {
  const shelves = [0.115, 0.605, 1.095, 1.585, 2.075]
  const books: BookPose[] = []
  let seed = 4211
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let s = 0; s < shelves.length; s++) {
    const baseY = shelves[s]
    let x = -0.62
    // Leave a gap on shelf 2 for a stacked pile / candle.
    while (x < 0.6) {
      const width = 0.045 + rand() * 0.035
      const height = 0.26 + rand() * 0.12
      if (s === 2 && x > -0.12 && x < 0.24) {
        x += 0.36
        continue
      }
      const tilt = rand() < 0.14 ? (rand() - 0.5) * 0.18 : 0
      books.push({
        x: x + width / 2,
        y: baseY + height / 2,
        z: 0.02 + rand() * 0.03,
        width,
        height,
        depth: 0.2 + rand() * 0.04,
        tilt,
        color: GRIMOIRE_COLORS[Math.floor(rand() * GRIMOIRE_COLORS.length)],
      })
      x += width + 0.007 + (rand() < 0.12 ? 0.04 : 0)
    }
  }
  return books
}

// ── Barrels, crystal clusters, skull, alchemy table, cobwebs ─────────────────

let barrelWood: THREE.BufferGeometry | null = null
let barrelHoops: THREE.BufferGeometry | null = null

/** Cached barrel geometry (local origin on floor, height ≈ 0.86, r ≈ 0.35). */
export function getBarrelGeometries(): {
  wood: THREE.BufferGeometry
  hoops: THREE.BufferGeometry
} {
  if (barrelWood && barrelHoops) return { wood: barrelWood, hoops: barrelHoops }
  const profile = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.26, 0),
    new THREE.Vector2(0.32, 0.16),
    new THREE.Vector2(0.355, 0.42),
    new THREE.Vector2(0.32, 0.68),
    new THREE.Vector2(0.27, 0.84),
    new THREE.Vector2(0.25, 0.84),
    new THREE.Vector2(0.001, 0.8),
  ]
  const lathe = new THREE.LatheGeometry(profile, 22)
  barrelWood = mergeSolidParts([{ geometry: lathe }])
  barrelHoops = mergeSolidParts([
    torus(0.315, 0.02, 0, 0.17, 0, Math.PI / 2, 0, 0, Math.PI * 2, 8, 28),
    torus(0.36, 0.022, 0, 0.43, 0, Math.PI / 2, 0, 0, Math.PI * 2, 8, 28),
    torus(0.318, 0.02, 0, 0.69, 0, Math.PI / 2, 0, 0, Math.PI * 2, 8, 28),
  ])
  return { wood: barrelWood, hoops: barrelHoops }
}

/** Cached arcane crystal cluster geometry (local origin on floor). */
export function getCrystalClusterGeometry(seed = 1): THREE.BufferGeometry {
  let s = seed * 7919 + 17
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const parts: SolidPart[] = []
  const shards = 8
  for (let i = 0; i < shards; i++) {
    const angle = (i / shards) * Math.PI * 2 + rand() * 0.6
    const tilt = 0.22 + rand() * 0.62
    const height = 0.24 + rand() * 0.44
    const radius = 0.055 + rand() * 0.05
    const offset = i === 0 ? 0 : 0.08 + rand() * 0.12
    const x = Math.cos(angle) * offset
    const z = Math.sin(angle) * offset
    const geometry = new THREE.ConeGeometry(radius, height, 5, 1)
    parts.push({
      geometry,
      matrix: trs(
        x,
        height * 0.42,
        z,
        Math.cos(angle) * tilt,
        angle,
        -Math.sin(angle) * tilt
      ),
    })
  }
  return mergeSolidParts(parts)
}

export interface SkullGeometries {
  readonly bone: THREE.BufferGeometry
  readonly sockets: THREE.BufferGeometry
}

let skull: SkullGeometries | null = null
/** Cached low-poly but smooth-ish skull (local origin at base, facing +Z). */
export function getSkullGeometries(): SkullGeometries {
  if (skull) return skull
  const bone: SolidPart[] = [
    // Cranium + brow + cheekbones + jaw.
    sphere(0.115, 0, 0.15, -0.01, 0.92, 0.95, 1.02),
    sphere(0.075, 0, 0.075, 0.055, 0.86, 0.82, 0.92),
    box(0.11, 0.035, 0.05, 0, 0.118, 0.105),
    sphere(0.04, -0.062, 0.085, 0.078, 1, 0.85, 0.9),
    sphere(0.04, 0.062, 0.085, 0.078, 1, 0.85, 0.9),
    box(0.095, 0.045, 0.07, 0, 0.035, 0.062),
    // Teeth hints.
    box(0.012, 0.028, 0.012, -0.03, 0.052, 0.1),
    box(0.012, 0.028, 0.012, -0.01, 0.052, 0.102),
    box(0.012, 0.028, 0.012, 0.01, 0.052, 0.102),
    box(0.012, 0.028, 0.012, 0.03, 0.052, 0.1),
  ]
  const sockets: SolidPart[] = [
    sphere(0.034, -0.045, 0.132, 0.092, 1, 1.05, 0.62, 12),
    sphere(0.034, 0.045, 0.132, 0.092, 1, 1.05, 0.62, 12),
    {
      geometry: new THREE.ConeGeometry(0.017, 0.04, 3),
      matrix: trs(0, 0.092, 0.108, Math.PI * 0.52, Math.PI, 0),
    },
  ]
  skull = { bone: mergeSolidParts(bone), sockets: mergeSolidParts(sockets) }
  return skull
}

let tableWood: THREE.BufferGeometry | null = null
/** Cached alchemy worktable carcass (local top at y = 0.81, 1.3 × 0.74). */
export function getAlchemyTableGeometry(): THREE.BufferGeometry {
  if (tableWood) return tableWood
  const parts: SolidPart[] = [
    box(1.3, 0.06, 0.74, 0, 0.78, 0),
    box(1.16, 0.1, 0.06, 0, 0.7, 0.31),
    box(1.16, 0.1, 0.06, 0, 0.7, -0.31),
    box(0.06, 0.1, 0.62, -0.56, 0.7, 0),
    box(0.06, 0.1, 0.62, 0.56, 0.7, 0),
    box(0.075, 0.76, 0.075, -0.56, 0.38, 0.29),
    box(0.075, 0.76, 0.075, 0.56, 0.38, 0.29),
    box(0.075, 0.76, 0.075, -0.56, 0.38, -0.29),
    box(0.075, 0.76, 0.075, 0.56, 0.38, -0.29),
    // Lower shelf + stretchers.
    box(1.14, 0.045, 0.6, 0, 0.2, 0),
    box(1.14, 0.05, 0.05, 0, 0.62, -0.3),
  ]
  tableWood = mergeSolidParts(parts)
  return tableWood
}

/** Scroll bundle geometry (three rolled scrolls, local origin at floor). */
export function getScrollGeometry(): THREE.BufferGeometry {
  return mergeSolidParts([
    cyl(0.035, 0.035, 0.42, 0, 0.038, 0, 0, 0.3, Math.PI / 2, 12),
    cyl(0.03, 0.03, 0.36, 0.02, 0.1, 0.04, 0, -0.25, Math.PI / 2, 12),
    cyl(0.026, 0.026, 0.3, 0.4, 0.035, 0.16, 0, 1.15, Math.PI / 2, 12),
  ])
}

/** Cobweb line segments in the +X/+Y quadrant (origin at the corner). */
export function getCobwebGeometry(
  radius = 0.9,
  spokes = 7,
  rings = 3
): THREE.BufferGeometry {
  const points: number[] = []
  const spokeAngles = Array.from({ length: spokes }, (_, i) => (i / (spokes - 1)) * (Math.PI / 2))
  for (const angle of spokeAngles) {
    points.push(0, 0, 0, Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
  }
  for (let r = 1; r <= rings; r++) {
    const rr = (r / (rings + 0.4)) * radius
    for (let i = 0; i < spokeAngles.length - 1; i++) {
      const a0 = spokeAngles[i]
      const a1 = spokeAngles[i + 1]
      const p0 = [Math.cos(a0) * rr, Math.sin(a0) * rr, 0] as const
      const p1 = [Math.cos(a1) * rr, Math.sin(a1) * rr, 0] as const
      // Two sagging segments between neighbouring spokes.
      const mid = [
        (p0[0] + p1[0]) / 2 * 0.9,
        (p0[1] + p1[1]) / 2 * 0.9,
        0,
      ] as const
      points.push(...p0, ...mid, ...mid, ...p1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3))
  geometry.computeBoundingSphere()
  return geometry
}

/** Disposes cached Geometry/Texture modules (tests only). */
export function resetDressingCaches(): void {
  windowGeometries = null
  chandelier = null
  candelabra = null
  bookcaseWood = null
  barrelWood = null
  barrelHoops = null
  skull = null
  tableWood = null
  softShadowTexture?.dispose()
  softShadowTexture = undefined
  softGlowTexture?.dispose()
  softGlowTexture = undefined
  shaftTexture?.dispose()
  shaftTexture = undefined
  stainedGlassTexture?.dispose()
  stainedGlassTexture = undefined
}
