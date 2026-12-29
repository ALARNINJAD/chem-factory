/**
 * chest.glb — walnut-and-brass treasure chest, ≈1.30 wide × 0.80 deep × 0.80 high.
 *
 * Origin: floor centre. Faces +Z (lock on +Z).
 * Root children:
 *   `chest_base` — hollow plank box body (interior cavity ≈ 1.14 × 0.67 × 0.41)
 *   `chest_lid`  — barrel-arch lid, PIVOTED AT THE HINGE.
 *
 * Hinge (in chest-local coordinates): (x = 0, y = 0.50, z = -0.40), axis = +X.
 * Runtime opening: rotate `chest_lid` around local X by a NEGATIVE angle
 * (0 → about -1.85 rad, ≈-106°); with the back-edge hinge, the right-hand rule
 * around +X moves the front lip (+Z) UP when rotation.x is negative. The lid's
 * children are authored in hinge-local space: local +Z runs from the hinge
 * toward the front lip, local +Y is up.
 *
 * Brass hardware protrudes ~1 cm beyond the wooden 1.30 × 0.80 × 0.80 envelope.
 */
import {
  THREE,
  COLORS,
  M,
  add,
  makeGroup,
  makeRoot,
  roundedBox,
  cylinder,
  sphere,
  torus,
  pbr,
  creasedNormals,
  dedupeVertices,
} from "../lib/core.mjs"

const HINGE = [0, 0.5, -0.4]

/** Arch cross-section in (z, y): outer arc, inner arc, closed at both bottom ends. */
function archShape(a, h, t, segments = 30) {
  const shape = new THREE.Shape()
  shape.moveTo(0, 0)
  for (let i = 0; i <= segments; i++) {
    const th = Math.PI - (i * Math.PI) / segments
    shape.lineTo(a + a * Math.cos(th), h * Math.sin(th))
  }
  // front bottom end (z = 2a, y = 0) → inner front
  shape.lineTo(2 * a - t, 0)
  for (let i = 0; i <= segments; i++) {
    const th = (i * Math.PI) / segments
    shape.lineTo(a + (a - t) * Math.cos(th), (h - t) * Math.sin(th))
  }
  shape.lineTo(0, 0)
  return shape
}

/** Extrude as a shell along X: X = extrusion axis, Y = profile y, Z = profile z (local chest axes). */
function extrudeArch(shape, depth, bevel, bevelSegments = 3) {
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments: 1,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
  })
  // Raw axes: (profile z = X, profile y = Y, extrusion e = Z). Remap to
  // X = e - depth/2 (centered along the chest width), Y = profile y, Z = profile z.
  const swap = new THREE.Matrix4().set(0, 0, 1, -depth / 2, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1)
  raw.applyMatrix4(swap)
  raw.computeBoundingBox()
  return raw
}

function normalizeGeo(raw, { sy, sz, offY, offZ, xOffset = 0, crease = Math.PI / 3 }) {
  raw.computeBoundingBox()
  const bb = raw.boundingBox
  const cx = (bb.min.x + bb.max.x) / 2
  // X is the extrusion (width) axis and is kept at its authored size; Y/Z are
  // normalized to the target lid height/depth.
  const m = new THREE.Matrix4().makeTranslation(xOffset - cx, offY, offZ)
  m.multiply(new THREE.Matrix4().makeScale(1, sy, sz))
  raw.applyMatrix4(m)
  raw.computeBoundingBox()
  raw.computeBoundingSphere()
  const smooth = dedupeVertices(creasedNormals(raw, crease))
  return smooth
}

export function buildChest() {
  const root = makeRoot("chest")

  const walnut = M.walnut()
  const walnutDark = M.walnutDark()
  const walnutLight = M.walnutLight()
  const oak = M.oak()
  const brass = M.brass()
  const brassAged = M.brassAged()
  const brassPolished = M.brassPolished()
  const keyhole = M.keyhole()
  const lining = pbr("chest_lining_burgundy", COLORS.clothBurgundy, { roughness: 0.94 })

  /* --------------------------------- base --------------------------------- */
  const base = makeGroup("chest_base", root)

  // Bottom plank / floor (y 0..0.07).
  add(base, roundedBox(1.28, 0.07, 0.8, 0.022, 3), walnutDark, { position: [0, 0.035, 0] })

  // Front and back walls: three horizontal walnut planks each, with thin seams.
  const rowCenters = [0.1395, 0.2845, 0.4295]
  const rowHeight = 0.139
  const frontTones = [walnut, walnutLight, walnut]
  for (let r = 0; r < 3; r++) {
    for (const sz of [-1, 1]) {
      add(base, roundedBox(1.28, rowHeight, 0.055, 0.014, 2), frontTones[r], {
        position: [0, rowCenters[r], sz * 0.3725],
      })
      // Thin brass strap at x = -0.44, 0, +0.44 wraps over the front/back face.
      for (const x of [-0.44, 0, 0.44]) {
        add(base, roundedBox(0.08, 0.49, 0.018, 0.009, 2), brassAged, {
          position: [x, 0.248, sz * 0.399],
        })
      }
    }
  }
  // Side walls: three planks per side (x ±0.6125, outer edge ±0.64).
  for (const sx of [-1, 1]) {
    for (let r = 0; r < 3; r++) {
      add(base, roundedBox(0.055, rowHeight, 0.69, 0.014, 2), frontTones[(r + 1) % 3], {
        position: [sx * 0.6125, rowCenters[r], 0],
      })
    }
  }

  // Top rim trim around the opening (top faces at y = 0.50).
  for (const sz of [-1, 1]) {
    add(base, roundedBox(1.3, 0.042, 0.075, 0.014, 2), walnutDark, {
      position: [0, 0.479, sz * 0.3625],
    })
  }
  for (const sx of [-1, 1]) {
    add(base, roundedBox(0.075, 0.042, 0.65, 0.014, 2), walnutDark, {
      position: [sx * 0.6125, 0.479, 0],
    })
  }

  // Soft burgundy cloth lining on the cavity floor (cavity floor at y = 0.082).
  add(base, roundedBox(1.13, 0.014, 0.63, 0.012, 2), lining, { position: [0, 0.076, 0] })

  // Brass rivets along front/back straps.
  for (const sz of [-1, 1]) {
    for (const x of [-0.44, 0, 0.44]) {
      for (const y of [0.11, 0.25, 0.39]) {
        add(base, sphere(0.013, 16, 10), brassPolished, {
          position: [x, y, sz * 0.409],
          scale: [1, 1, 0.55],
        })
      }
    }
  }

  // Brass corner blocks (bottom and top, all four corners).
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const y of [0.075, 0.455]) {
        add(base, roundedBox(0.075, 0.085, 0.075, 0.022, 2), brassAged, {
          position: [sx * 0.602, y, sz * 0.362],
        })
      }
    }
  }

  // Lock plate on the front (oval brass plate + dark keyhole + studs).
  const lockPlate = cylinder(0.075, 0.075, 0.022, 36).rotateX(Math.PI / 2).scale(1, 1.22, 1)
  add(base, lockPlate, brass, { position: [0, 0.35, 0.401] })
  add(base, torus(0.063, 0.008, 10, 36), brassPolished, {
    position: [0, 0.35, 0.413],
    scale: [1, 1.22, 1],
  })
  add(base, cylinder(0.014, 0.014, 0.01, 20), keyhole, {
    position: [0, 0.365, 0.413],
    rotation: [Math.PI / 2, 0, 0],
  })
  add(base, roundedBox(0.012, 0.042, 0.01, 0.005, 1), keyhole, { position: [0, 0.342, 0.413] })
  for (const [x, y] of [
    [-0.05, 0.405],
    [0.05, 0.405],
    [-0.05, 0.295],
    [0.05, 0.295],
  ]) {
    add(base, sphere(0.009, 12, 8), brassPolished, { position: [x, y, 0.413], scale: [1, 1, 0.5] })
  }

  // Hinge mounting plates at the back top edge.
  for (const x of [-0.42, 0.42]) {
    add(base, roundedBox(0.17, 0.07, 0.024, 0.012, 2), brassAged, {
      position: [x, 0.462, -0.4],
    })
  }

  /* ---------------------------------- lid ---------------------------------- */
  const lid = makeGroup("chest_lid", root, HINGE)

  // Barrel-arch shell: nominal outer half-depth 0.40, height 0.30, wood thickness 0.058.
  const OUT_A = 0.4
  const OUT_H = 0.3
  const OUT_T = 0.058
  const LID_W = 1.276 // + 2 × 0.012 bevel = 1.30
  const BEVEL = 0.012
  const shellRaw = extrudeArch(archShape(OUT_A, OUT_H, OUT_T, 32), LID_W, BEVEL, 3)
  shellRaw.computeBoundingBox()
  // Target wood arch height 0.285; the brass straps add ~1.2 cm, closing at ~0.80.
  const sy = 0.285 / (shellRaw.boundingBox.max.y - shellRaw.boundingBox.min.y)
  const sz = 0.8 / (shellRaw.boundingBox.max.z - shellRaw.boundingBox.min.z)
  const offY = -shellRaw.boundingBox.min.y * sy
  const offZ = -shellRaw.boundingBox.min.z * sz
  const norm = { sy, sz, offY, offZ }

  const lidShell = normalizeGeo(shellRaw, { ...norm, xOffset: 0, crease: 0.95 })
  add(lid, lidShell, walnut)

  // Three brass arch straps wrapping over the lid. The ribbon follows the same
  // ellipse centre as the lid (z = OUT_A) and sits proud of the wood surface.
  const D_IN = 0.006
  const D_OUT = 0.022
  const STRAP_BEVEL = 0.004
  const ribbon = new THREE.Shape()
  {
    const seg = 32
    ribbon.moveTo(0, 0)
    for (let i = 0; i <= seg; i++) {
      const th = Math.PI - (i * Math.PI) / seg
      ribbon.lineTo(OUT_A + (OUT_A + D_OUT) * Math.cos(th), (OUT_H + D_OUT) * Math.sin(th))
    }
    ribbon.lineTo(2 * OUT_A, 0)
    for (let i = 0; i <= seg; i++) {
      const th = (i * Math.PI) / seg
      ribbon.lineTo(OUT_A + (OUT_A + D_IN) * Math.cos(th), (OUT_H + D_IN) * Math.sin(th))
    }
    ribbon.lineTo(0, 0)
  }
  for (const x of [-0.44, 0, 0.44]) {
    const raw = extrudeArch(ribbon, 0.078, STRAP_BEVEL, 2)
    const strap = normalizeGeo(raw, { ...norm, xOffset: x, crease: Math.PI / 3 })
    add(lid, strap, x === 0 ? brass : brassAged)
  }

  // Rivets along the outer surface of each side strap (raw outer ellipse + bevel).
  const strapA = OUT_A + D_OUT + STRAP_BEVEL
  const strapH = OUT_H + D_OUT + STRAP_BEVEL
  for (const x of [-0.44, 0.44]) {
    for (const deg of [24, 54, 90, 126, 156]) {
      const th = (deg * Math.PI) / 180
      const rawZ = OUT_A + strapA * Math.cos(th)
      const rawY = strapH * Math.sin(th)
      add(lid, sphere(0.013, 16, 10), brassPolished, {
        position: [x, rawY * sy + offY, rawZ * sz + offZ],
        scale: [1, 1, 1],
      })
    }
  }

  // Brass front lip and corner caps (all inside the 0.80 depth envelope).
  add(lid, roundedBox(1.26, 0.046, 0.036, 0.014, 2), brass, { position: [0, 0.022, 0.781] })
  for (const sx of [-1, 1]) {
    add(lid, roundedBox(0.09, 0.062, 0.04, 0.016, 2), brassAged, {
      position: [sx * 0.6, 0.032, 0.778],
    })
  }

  // Central lock hasp hanging from the lid front over the base lock plate.
  add(lid, roundedBox(0.14, 0.17, 0.03, 0.016, 2), brass, { position: [0, 0.018, 0.787] })
  add(lid, torus(0.036, 0.009, 10, 28), brassPolished, {
    position: [0, -0.026, 0.806],
  })
  add(lid, sphere(0.018, 16, 10), brassPolished, { position: [0, 0.072, 0.805], scale: [1, 1, 0.55] })

  // Hinge barrels on the hinge axis: barrels at x = ±0.42, centered at local y = 0, z = 0.
  for (const x of [-0.42, 0.42]) {
    add(lid, cylinder(0.023, 0.023, 0.14, 24), brass, {
      position: [x, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    })
    for (const dx of [-0.052, 0.052]) {
      add(lid, torus(0.0235, 0.006, 8, 24), brassAged, {
        position: [x + dx, 0, 0],
        rotation: [0, Math.PI / 2, 0],
      })
    }
  }

  return root
}
