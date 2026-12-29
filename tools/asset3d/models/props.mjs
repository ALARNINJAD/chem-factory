/**
 * props.mjs — wooden crate and hanging brass lantern.
 *   crate.glb   ≈0.45 m cube (open slatted crate), origin base centre, node `crate`
 *   lantern.glb ≈0.40 tall, origin at top hook, hangs y 0 → -0.40,
 *               root children `lantern_body` (group) and `lantern_glass` (mesh)
 */
import {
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
  tube,
  pbr,
} from "../lib/core.mjs"

/* -------------------------------------------------------------------------- */
/* crate.glb                                                                  */
/* -------------------------------------------------------------------------- */

export function buildCrate() {
  const root = makeRoot("crate")
  // Root node itself is `crate` (single node name, origin base centre).
  const crate = root

  const oak = M.oak()
  const oakLight = M.oakLight()
  const oakDark = M.oakDark()
  const walnutDark = M.walnutDark()
  const brassAged = M.brassAged()
  const brassPolished = M.brassPolished()

  // Two base runners (y 0..0.03) running along Z.
  for (const sx of [-1, 1]) {
    add(crate, roundedBox(0.055, 0.03, 0.44, 0.009, 2), walnutDark, {
      position: [sx * 0.155, 0.015, 0],
    })
  }

  // Four bottom deck slats (y 0.03..0.056), grain running along Z.
  const deckX = [-0.153, -0.051, 0.051, 0.153]
  deckX.forEach((x, i) => {
    add(crate, roundedBox(0.095, 0.026, 0.405, 0.008, 1), i % 2 === 0 ? oak : oakLight, {
      position: [x, 0.043, 0],
    })
  })

  // Four corner posts (y 0.035..0.445).
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(crate, roundedBox(0.04, 0.41, 0.04, 0.011, 2), walnutDark, {
        position: [sx * 0.201, 0.24, sz * 0.201],
      })
    }
  }

  // Four rows of horizontal slats on all four faces; outer faces at ±0.224.
  const rowCenters = [0.072, 0.173, 0.274, 0.375]
  const rowHeight = 0.086
  const slatLength = 0.374
  for (let r = 0; r < rowCenters.length; r++) {
    const y = rowCenters[r]
    const mat = r % 2 === 0 ? oakLight : oak
    for (const sz of [-1, 1]) {
      add(crate, roundedBox(slatLength, rowHeight, 0.028, 0.01, 2), mat, {
        position: [0, y, sz * 0.21],
      })
      // Two small brass nail heads near the slat ends.
      for (const x of [-0.155, 0.155]) {
        add(crate, sphere(0.0065, 12, 8), brassPolished, {
          position: [x, y, sz * 0.222],
          scale: [1, 1, 0.45],
        })
      }
    }
    for (const sx of [-1, 1]) {
      add(crate, roundedBox(0.028, rowHeight, slatLength, 0.01, 2), mat, {
        position: [sx * 0.21, y, 0],
      })
      for (const z of [-0.155, 0.155]) {
        add(crate, sphere(0.0065, 12, 8), brassPolished, {
          position: [sx * 0.222, y, z],
          scale: [0.45, 1, 1],
        })
      }
    }
  }

  // Dark inner bottom (subtle depth inside the crate).
  add(crate, roundedBox(0.357, 0.014, 0.357, 0.006, 1), oakDark, { position: [0, 0.06, 0] })

  // Brass corner caps, top and bottom, wrapping all four vertical corners.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Top cap: y 0.386..0.45 → top exactly at 0.45.
      add(crate, roundedBox(0.036, 0.064, 0.036, 0.011, 2), brassAged, {
        position: [sx * 0.207, 0.418, sz * 0.207],
      })
      // Bottom cap: y 0.03..0.09.
      add(crate, roundedBox(0.036, 0.06, 0.036, 0.011, 2), brassAged, {
        position: [sx * 0.207, 0.06, sz * 0.207],
      })
    }
  }

  return root
}

/* -------------------------------------------------------------------------- */
/* lantern.glb                                                                */
/* -------------------------------------------------------------------------- */

export function buildLantern() {
  const root = makeRoot("lantern")
  const body = makeGroup("lantern_body", root)

  const brass = pbr("lantern_brass", COLORS.brass, { metalness: 1.0, roughness: 0.28 })
  const brassAged = pbr("lantern_brass_aged", COLORS.brassAged, { metalness: 0.95, roughness: 0.4 })
  const brassPolished = pbr("lantern_brass_polished", COLORS.brassPolished, { metalness: 1.0, roughness: 0.18 })
  const glow = pbr("lantern_glass_glow", "#ffd28a", {
    metalness: 0,
    roughness: 0.16,
    emissive: COLORS.lanternEmissive,
    emissiveIntensity: 2.3,
    transparent: true,
    opacity: 0.88,
  })

  // Top hanging ring: top at y = 0, bottom at y = -0.076 (in the XY plane).
  add(body, torus(0.03, 0.008, 14, 40), brassPolished, { position: [0, -0.038, 0] })
  // Perpendicular eyelet link and finial knob.
  add(body, torus(0.012, 0.005, 10, 24), brassAged, {
    position: [0, -0.072, 0],
    rotation: [0, Math.PI / 2, 0],
  })
  add(body, sphere(0.022, 24, 16), brassPolished, { position: [0, -0.088, 0] })

  // Domed pagoda-style roof cap with flared eave (max radius 0.174, eave y ≈ -0.146).
  add(
    body,
    lathe(
      [
        [0.0, -0.156],
        [0.09, -0.156],
        [0.145, -0.158],
        [0.166, -0.153],
        [0.174, -0.146],
        [0.168, -0.139],
        [0.145, -0.134],
        [0.108, -0.123],
        [0.075, -0.11],
        [0.046, -0.096],
        [0.03, -0.085],
        [0.02, -0.078],
        [0.0, -0.076],
      ],
      48
    ),
    brass
  )

  // Collars below the roof and around the glass.
  add(body, ringY(0.074, 0.012, 12, 44), brassAged, { position: [0, -0.16, 0] })
  add(body, ringY(0.067, 0.012, 12, 44), brass, { position: [0, -0.174, 0] })

  // Four curved brass cage ribs guarding the glass globe.
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2
    const sx = Math.sin(a)
    const cz = Math.cos(a)
    const points = [
      [sx * 0.078, -0.165, cz * 0.078],
      [sx * 0.107, -0.198, cz * 0.107],
      [sx * 0.116, -0.238, cz * 0.116],
      [sx * 0.108, -0.278, cz * 0.108],
      [sx * 0.088, -0.31, cz * 0.088],
    ]
    add(body, tube(points, 0.0085, 28, 10), brassAged)
  }

  // Flared bottom cup with drop finial; lowest point exactly y = -0.40.
  add(
    body,
    lathe(
      [
        [0.0, -0.4],
        [0.012, -0.397],
        [0.021, -0.386],
        [0.019, -0.373],
        [0.038, -0.366],
        [0.068, -0.358],
        [0.092, -0.344],
        [0.112, -0.328],
        [0.12, -0.314],
        [0.118, -0.304],
        [0.106, -0.298],
        [0.07, -0.298],
        [0.0, -0.298],
      ],
      48
    ),
    brassAged
  )
  add(body, ringY(0.122, 0.007, 12, 44), brassPolished, { position: [0, -0.317, 0] })
  add(body, ringY(0.109, 0.006, 12, 44), brass, { position: [0, -0.296, 0] })

  // Warm emissive glass globe: top y = -0.155, bottom y = -0.318, max radius 0.104.
  add(
    root,
    lathe(
      [
        [0.0, -0.318],
        [0.045, -0.315],
        [0.075, -0.3],
        [0.096, -0.272],
        [0.104, -0.238],
        [0.1, -0.204],
        [0.082, -0.176],
        [0.056, -0.161],
        [0.04, -0.156],
        [0.0, -0.155],
      ],
      48
    ),
    glow,
    { name: "lantern_glass" }
  )

  return root
}
