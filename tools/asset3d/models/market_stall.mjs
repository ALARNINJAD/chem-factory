/**
 * market_stall.glb — cozy wooden market stall / cart, 2.8 wide × ~1.8 deep × 2.5 high.
 * Origin at floor centre (+Z = customer side). Root children:
 *   `stall_base`    — posts, cart chassis, spoked wheels, axle, top frame
 *   `stall_counter` — paneled counter front, countertop, brass cabinet details
 *   `stall_props`   — burlap sack, fruit crate, brass balance scale, loose fruit
 *   `stall_awning`  — pitched striped fabric canopy, scalloped valances, rafters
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
  ringY,
  lathe,
  capsule,
  pbr,
  parametricSurface,
} from "../lib/core.mjs"

/** Thin rod between two points (used for scale chains/struts). */
function rodBetween(parent, material, p1, p2, radius = 0.004, segments = 10) {
  const a = new THREE.Vector3(...p1)
  const b = new THREE.Vector3(...p2)
  const dir = b.clone().sub(a)
  const len = dir.length()
  const mesh = add(parent, cylinder(radius, radius, len, segments), material)
  mesh.position.copy(a).addScaledVector(dir, 0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
  return mesh
}

const clamp01 = (v) => Math.min(1, Math.max(0, v))

/** Canopy surface y(x, z): ridge along X with sag between supports, pitch to ±z edges. */
export function canopyHeight(x, z) {
  const ax = clamp01(Math.abs(x) / 1.3)
  const across = 1 - ax * ax
  const ridgeY = 2.495 - 0.045 * across
  const edgeY = 2.026 - 0.018 * across
  const s = clamp01(Math.abs(z) / 0.9)
  const base = ridgeY - (ridgeY - edgeY) * s
  const sag = -0.016 * Math.sin(Math.PI * s) * across
  return base + sag
}

export function buildMarketStall() {
  const root = makeRoot("market_stall")

  const walnut = M.walnut()
  const walnutDark = M.walnutDark()
  const walnutLight = M.walnutLight()
  const oak = M.oak()
  const oakLight = M.oakLight()
  const oakDark = M.oakDark()
  const brass = M.brass()
  const brassAged = M.brassAged()
  const brassPolished = M.brassPolished()
  const ironDark = M.castIronDark()
  const burlap = M.burlap()
  const rope = M.rope()
  const scaleWood = walnutDark

  const POST_X = 1.3
  const POST_Z = 0.78
  const COUNTER_TOP = 1.085
  const WHEEL_Y = 0.3
  const WHEEL_Z = 0.79

  /* ------------------------------- stall_base ------------------------------ */
  const base = makeGroup("stall_base", root)

  // Four corner posts with plinth feet and brass collars.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = makeGroup(`post_${sx < 0 ? "l" : "r"}_${sz < 0 ? "b" : "f"}`, base)
      add(post, roundedBox(0.1, 1.94, 0.1, 0.02, 3), scaleWood, {
        position: [sx * POST_X, 1.03, sz * POST_Z],
      })
      add(post, roundedBox(0.145, 0.085, 0.145, 0.022, 2), walnutDark, {
        position: [sx * POST_X, 0.0425, sz * POST_Z],
      })
      add(post, roundedBox(0.125, 0.032, 0.125, 0.012, 2), brassAged, {
        position: [sx * POST_X, 1.965, sz * POST_Z],
      })
    }
  }

  // Cart chassis: deck, cross rails, side rails.
  add(base, roundedBox(2.42, 0.065, 1.46, 0.018, 2), walnut, { position: [0, 0.205, 0] })
  for (const sz of [-1, 1]) {
    add(base, roundedBox(2.5, 0.095, 0.085, 0.02, 2), walnutDark, { position: [0, 0.16, sz * 0.7] })
  }
  for (const sx of [-1, 1]) {
    add(base, roundedBox(0.08, 0.095, 1.44, 0.02, 2), walnutDark, { position: [sx * 1.22, 0.16, 0] })
  }

  // Top frame under the awning (header rails around the posts).
  for (const sz of [-1, 1]) {
    add(base, roundedBox(2.56, 0.07, 0.07, 0.02, 2), walnutDark, { position: [0, 2.0, sz * POST_Z] })
  }
  for (const sx of [-1, 1]) {
    add(base, roundedBox(0.07, 0.07, 1.54, 0.02, 2), walnutDark, { position: [sx * POST_X, 2.0, 0] })
  }

  // Iron axle + two spoked wooden cart wheels at the front.
  add(base, cylinder(0.024, 0.024, 2.05, 20), ironDark, {
    position: [0, WHEEL_Y, WHEEL_Z - 0.035],
    rotation: [0, 0, Math.PI / 2],
  })
  for (const sx of [-1, 1]) {
    const wheel = makeGroup(sx < 0 ? "wheel_left" : "wheel_right", base, [sx * 0.93, WHEEL_Y, WHEEL_Z])
    // Wooden rim with thin aged-brass tyre.
    add(wheel, torus(0.255, 0.038, 16, 48), walnutDark)
    add(wheel, torus(0.287, 0.009, 10, 48), brassAged)
    // 8 spokes.
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      add(wheel, roundedBox(0.038, 0.195, 0.034, 0.012, 2), oak, {
        position: [Math.cos(a + Math.PI / 2) * 0.142, Math.sin(a + Math.PI / 2) * 0.142, 0],
        rotation: [0, 0, a],
      })
    }
    // Brass hub + domed cap.
    add(wheel, cylinder(0.062, 0.062, 0.075, 28), brassAged, {
      position: [0, 0, 0.012],
      rotation: [Math.PI / 2, 0, 0],
    })
    add(wheel, sphere(0.03, 20, 14), brassPolished, { position: [0, 0, 0.058], scale: [1, 1, 0.7] })
  }

  /* ------------------------------ stall_counter ---------------------------- */
  const counter = makeGroup("stall_counter", root)

  // Main carcass (visible from the back and sides), width 2.36, y 0.245..1.035.
  add(counter, roundedBox(2.36, 0.79, 1.3, 0.025, 2), walnutDark, { position: [0, 0.64, -0.03] })

  // Front face plane: frame fronts at z = 0.68, recessed panels behind.
  add(counter, roundedBox(2.36, 0.1, 0.07, 0.016, 2), walnutDark, { position: [0, 0.3, 0.645] })
  add(counter, roundedBox(2.36, 0.075, 0.075, 0.018, 2), oakDark, { position: [0, 0.385, 0.643] })
  add(counter, roundedBox(2.36, 0.102, 0.075, 0.018, 2), oakDark, { position: [0, 0.985, 0.643] })

  // Stiles: outer pair and inner pair.
  for (const sx of [-1, 1]) {
    add(counter, roundedBox(0.12, 0.53, 0.068, 0.018, 2), oak, {
      position: [sx * 1.12, 0.66, 0.646],
    })
    add(counter, roundedBox(0.092, 0.53, 0.064, 0.016, 2), oak, {
      position: [sx * 0.37, 0.66, 0.648],
    })
  }

  // Three raised-and-recessed panels: left, center, right.
  const panelSpecs = [
    { x: -0.7475, width: 0.665, innerWidth: 0.525, knobX: -0.49 },
    { x: 0.0, width: 0.65, innerWidth: 0.505, knobX: null },
    { x: 0.7475, width: 0.665, innerWidth: 0.525, knobX: 0.49 },
  ]
  for (const spec of panelSpecs) {
    // Recessed dark panel (front z = 0.664).
    add(counter, roundedBox(spec.width - 0.018, 0.5, 0.03, 0.012, 2), walnut, {
      position: [spec.x, 0.66, 0.649],
    })
    // Raised lighter field with a chamfered profile (front z = 0.681, just proud of frame).
    add(counter, roundedBox(spec.innerWidth, 0.37, 0.034, 0.02, 3), oakLight, {
      position: [spec.x, 0.66, 0.662],
    })
    add(counter, roundedBox(spec.innerWidth - 0.11, 0.25, 0.016, 0.012, 2), oak, {
      position: [spec.x, 0.66, 0.68],
    })
    if (spec.knobX !== null) {
      add(counter, sphere(0.027, 22, 14), brassPolished, {
        position: [spec.knobX, 0.66, 0.702],
        scale: [1, 1, 0.7],
      })
      add(counter, ringY(0.024, 0.007, 8, 24), brassAged, {
        position: [spec.knobX, 0.66, 0.694],
        rotation: [Math.PI / 2, 0, 0],
      })
    }
  }

  // Center panel brass alchemist crest (ring, inner ring, diamond, four studs).
  const crest = makeGroup("counter_crest", counter, [0, 0.665, 0.691])
  add(crest, torus(0.105, 0.013, 12, 40), brassAged)
  add(crest, torus(0.072, 0.008, 10, 36), brass, { position: [0, 0, 0.004] })
  add(crest, roundedBox(0.078, 0.078, 0.022, 0.014, 2), brass, {
    position: [0, 0, 0.008],
    rotation: [0, 0, Math.PI / 4],
  })
  add(crest, sphere(0.022, 20, 12), brassPolished, { position: [0, 0, 0.024], scale: [1, 1, 0.65] })
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4
    add(crest, sphere(0.014, 16, 10), brassPolished, {
      position: [Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0.012],
      scale: [1, 1, 0.6],
    })
  }

  // Thick rounded countertop, top at y = COUNTER_TOP, overhang to z = +0.72.
  add(counter, roundedBox(2.48, 0.085, 1.44, 0.034, 3), oakLight, {
    position: [0, COUNTER_TOP - 0.0425, 0],
  })
  // Fine brass strip inlaid along the front countertop edge.
  add(counter, roundedBox(2.24, 0.016, 0.012, 0.004, 1), brass, {
    position: [0, COUNTER_TOP - 0.05, 0.714],
  })
  // Brass corner guards.
  for (const sx of [-1, 1]) {
    add(counter, roundedBox(0.056, 0.086, 0.058, 0.018, 2), brassAged, {
      position: [sx * 1.21, COUNTER_TOP - 0.043, 0.695],
    })
  }

  /* -------------------------------- stall_props ---------------------------- */
  const props = makeGroup("stall_props", root)

  // Burlap sack with tied neck on the left.
  const sack = makeGroup("sack", props, [-0.93, COUNTER_TOP, 0.28])
  sack.rotation.z = 0.06
  sack.rotation.y = 0.35
  add(
    sack,
    lathe(
      [
        [0.0, 0.0],
        [0.095, 0.0],
        [0.14, 0.018],
        [0.162, 0.065],
        [0.172, 0.14],
        [0.166, 0.22],
        [0.143, 0.285],
        [0.108, 0.33],
        [0.068, 0.358],
        [0.058, 0.376],
        [0.076, 0.4],
        [0.095, 0.418],
        [0.086, 0.435],
        [0.05, 0.443],
        [0.0, 0.438],
      ],
      40
    ),
    burlap
  )
  add(sack, ringY(0.064, 0.012, 10, 36), rope, { position: [0, 0.36, 0] })
  add(sack, ringY(0.066, 0.006, 8, 36), rope, { position: [0, 0.376, 0] })

  // Small open crate of fruit in the middle-left.
  const crate = makeGroup("fruit_crate", props, [-0.18, COUNTER_TOP, 0.2])
  crate.rotation.y = -0.14
  const cw = 0.44
  const ch = 0.27
  const cd = 0.34
  add(crate, roundedBox(cw - 0.04, 0.026, cd - 0.04, 0.008, 1), walnut, { position: [0, 0.03, 0] })
  // Corner posts.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(crate, roundedBox(0.036, ch + 0.012, 0.036, 0.01, 1), walnutDark, {
        position: [sx * (cw / 2 - 0.018), (ch + 0.012) / 2, sz * (cd / 2 - 0.018)],
      })
    }
  }
  // Horizontal slats (3 levels on all four sides).
  for (const y of [0.062, 0.145, 0.228]) {
    for (const sz of [-1, 1]) {
      add(crate, roundedBox(cw - 0.04, 0.066, 0.022, 0.008, 1), y > 0.2 ? oak : oakDark, {
        position: [0, y, sz * (cd / 2 - 0.011)],
      })
    }
    for (const sx of [-1, 1]) {
      add(crate, roundedBox(0.022, 0.066, cd - 0.04, 0.008, 1), oak, {
        position: [sx * (cw / 2 - 0.011), y, 0],
      })
    }
  }
  // Round fruit peeking out of the crate.
  const fruitMaterials = [
    pbr("fruit_orange", COLORS.fruitOrange, { roughness: 0.5 }),
    pbr("fruit_amber", COLORS.fruitAmber, { roughness: 0.52 }),
    pbr("fruit_green", COLORS.fruitGreen, { roughness: 0.55 }),
  ]
  const fruitSpots = [
    [-0.115, 0.245, 0.02, 0.068, 0],
    [0.02, 0.27, 0.055, 0.07, 1],
    [0.125, 0.25, -0.005, 0.065, 2],
    [-0.035, 0.255, -0.075, 0.066, 1],
    [0.09, 0.248, -0.08, 0.062, 0],
  ]
  for (const [x, y, z, r, mi] of fruitSpots) {
    add(crate, sphere(r, 24, 16), fruitMaterials[mi], { position: [x, y, z] })
    add(crate, cylinder(0.008, 0.01, 0.028, 10), walnutDark, { position: [x, y + r + 0.008, z] })
  }

  // Two loose fruit on the counter between sack and crate.
  for (const [x, z, r, mi] of [
    [-0.61, 0.51, 0.062, 0],
    [-0.44, 0.56, 0.058, 2],
  ]) {
    add(props, sphere(r, 24, 16), fruitMaterials[mi], { position: [x, COUNTER_TOP + r, z] })
    add(props, cylinder(0.006, 0.008, 0.024, 10), walnutDark, { position: [x, COUNTER_TOP + 2 * r + 0.007, z] })
  }

  // Brass balance scale on the right.
  const scale = makeGroup("brass_scale", props, [0.78, COUNTER_TOP, 0.12])
  scale.rotation.y = -0.08
  add(
    scale,
    lathe(
      [
        [0.0, 0.0],
        [0.075, 0.0],
        [0.102, 0.008],
        [0.114, 0.022],
        [0.11, 0.036],
        [0.09, 0.048],
        [0.055, 0.058],
        [0.03, 0.068],
        [0.022, 0.082],
        [0.0, 0.082],
      ],
      40
    ),
    brassAged
  )
  add(scale, cylinder(0.015, 0.018, 0.29, 24), brass, { position: [0, 0.225, 0] })
  add(scale, sphere(0.03, 24, 16), brass, { position: [0, 0.13, 0], scale: [1, 0.8, 1] })
  add(scale, ringY(0.027, 0.008, 8, 28), brassPolished, { position: [0, 0.18, 0] })
  add(scale, sphere(0.03, 24, 16), brassPolished, { position: [0, 0.405, 0] })
  add(scale, cylinder(0.006, 0.006, 0.06, 12), brassPolished, { position: [0, 0.442, 0] })

  // Tilted balance beam with hanging pans; +X pan sits a little lower.
  const beam = makeGroup("scale_beam", scale, [0, 0.35, 0])
  beam.rotation.z = -0.05
  add(beam, roundedBox(0.5, 0.024, 0.028, 0.011, 2), brass, { position: [0, 0, 0] })
  add(beam, sphere(0.032, 24, 16), brassPolished, { position: [0, 0, 0.018], scale: [1, 1, 0.6] })
  for (const sx of [-1, 1]) {
    const px = sx * 0.235
    add(beam, sphere(0.022, 18, 12), brass, { position: [px, 0, 0] })
    // Pan bowl.
    const pan = makeGroup("scale_pan", beam, [px, -0.215, 0])
    add(
      pan,
      lathe(
        [
          [0.0, -0.052],
          [0.052, -0.049],
          [0.08, -0.034],
          [0.092, -0.016],
          [0.095, 0.0],
          [0.088, 0.004],
          [0.082, -0.004],
          [0.074, -0.021],
          [0.05, -0.037],
          [0.0, -0.04],
        ],
        32
      ),
      brassAged
    )
    // Three fine suspension rods from the beam end to the pan rim.
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + Math.PI / 2
      rodBetween(
        beam,
        brassPolished,
        [px, -0.012, 0],
        [px + Math.cos(a) * 0.086, -0.215, Math.sin(a) * 0.086],
        0.004,
        8
      )
    }
  }
  // Stacked brass weights resting on the lower (+X) pan (pan inner floor local y = -0.255).
  add(beam, cylinder(0.032, 0.034, 0.026, 24), brass, { position: [0.235, -0.242, 0] })
  add(beam, cylinder(0.025, 0.027, 0.022, 24), brassPolished, { position: [0.235, -0.218, 0] })
  add(beam, sphere(0.012, 16, 10), brass, { position: [0.235, -0.2, 0] })

  /* ------------------------------- stall_awning ---------------------------- */
  const awning = makeGroup("stall_awning", root)

  const fabricCream = M.fabricCream()
  const fabricTerracotta = M.fabricTerracotta()
  const stripeCount = 12
  const stripeWidth = 2.8 / stripeCount
  const zFront = 0.9
  const zBack = -0.9

  // Pitched fabric canopy: 12 smooth stripes across X, spanning z -0.9..+0.9.
  for (let i = 0; i < stripeCount; i++) {
    const x0 = -1.4 + i * stripeWidth
    const mat = i % 2 === 0 ? fabricCream : fabricTerracotta
    const canopy = parametricSurface(
      4,
      16,
      (u, v, p) => {
        const x = x0 + u * stripeWidth
        const z = zBack + v * (zFront - zBack)
        p.set(x, canopyHeight(x, z), z)
      },
      [stripeWidth, 1.8]
    )
    add(awning, canopy, mat)
  }

  // Scalloped valances hanging from the front and back canopy edges.
  const dropMax = 0.145
  for (const sideZ of [1, -1]) {
    for (let i = 0; i < stripeCount; i++) {
      const x0 = -1.4 + i * stripeWidth
      const mat = i % 2 === 0 ? fabricCream : fabricTerracotta
      const valance = parametricSurface(
        8,
        4,
        (u, v, p) => {
          const x = x0 + u * stripeWidth
          const topY = canopyHeight(x, sideZ * 0.892)
          const uu = 2 * u - 1
          const drop = dropMax * (0.7 + 0.3 * Math.sqrt(Math.max(0, 1 - uu * uu)))
          const fold = 0.007 * Math.sin(u * Math.PI * 2) * v
          p.set(x, topY - v * drop + 0.004, sideZ * (0.892 + 0.014 * v) + fold)
        },
        [stripeWidth, 1.0]
      )
      add(awning, valance, mat)
    }
  }

  // Ridge beam, eave bars, and two pairs of sloping rafters. All framing sits
  // BELOW the sagging fabric surface so nothing pokes through the canopy top.
  add(awning, roundedBox(2.56, 0.05, 0.06, 0.016, 2), walnutDark, { position: [0, 2.405, 0] })
  for (const sz of [-1, 1]) {
    add(awning, roundedBox(2.62, 0.044, 0.044, 0.014, 2), walnutDark, {
      position: [0, 1.982, sz * 0.86],
    })
    for (const sx of [-1, 1]) {
      add(awning, roundedBox(0.052, 0.044, 0.9, 0.014, 2), walnut, {
        position: [sx * 1.27, 2.215, sz * 0.43],
        rotation: [sz * 0.455, 0, 0],
      })
    }
  }
  // Small brass finials tucked under the four eave corners.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(awning, sphere(0.03, 20, 14), brassAged, {
        position: [sx * 1.31, 1.99, sz * 0.86],
        scale: [1, 1.15, 1],
      })
    }
  }

  return root
}
