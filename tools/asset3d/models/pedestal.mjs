/**
 * pedestal.glb — round carved stone-and-brass pedestal, Ø 1.35, flat top y=0.62.
 * Origin at floor centre. Root child: `pedestal` (group).
 */
import {
  M,
  add,
  makeGroup,
  makeRoot,
  lathe,
  ringY,
  torus,
  roundedBox,
  sphere,
  cylinder,
  rivet,
} from "../lib/core.mjs"

export function buildPedestal() {
  const root = makeRoot("pedestal")
  // Root node itself is `pedestal` (single node name, origin floor centre).
  const pedestal = root

  const stone = M.stone()
  const stoneDark = M.stoneDark()
  const stoneLight = M.stoneLight()
  const brass = M.brass()
  const brassPolished = M.brassPolished()

  // Stepped base plinth (y 0 → 0.138, outer radius 0.675).
  add(
    pedestal,
    lathe(
      [
        [0.0, 0.0],
        [0.54, 0.0],
        [0.632, 0.004],
        [0.667, 0.016],
        [0.675, 0.034],
        [0.668, 0.05],
        [0.642, 0.062],
        [0.602, 0.074],
        [0.579, 0.09],
        [0.56, 0.108],
        [0.546, 0.125],
        [0.515, 0.138],
        [0.0, 0.138],
      ],
      48
    ),
    stoneDark
  )

  // Main turned drum (slight entasis, radius 0.52–0.60).
  add(
    pedestal,
    lathe(
      [
        [0.0, 0.123],
        [0.5, 0.123],
        [0.524, 0.136],
        [0.535, 0.16],
        [0.531, 0.21],
        [0.521, 0.27],
        [0.52, 0.33],
        [0.526, 0.39],
        [0.54, 0.44],
        [0.56, 0.47],
        [0.59, 0.49],
        [0.602, 0.5],
        [0.0, 0.5],
      ],
      48
    ),
    stone
  )

  // Wide top slab with rounded bullnose, flat top face exactly at y = 0.62.
  add(
    pedestal,
    lathe(
      [
        [0.0, 0.495],
        [0.585, 0.495],
        [0.628, 0.503],
        [0.655, 0.52],
        [0.67, 0.542],
        [0.675, 0.565],
        [0.675, 0.598],
        [0.665, 0.613],
        [0.64, 0.62],
        [0.0, 0.62],
      ],
      48
    ),
    stoneLight
  )

  // Brass collar bands at the base and under the top slab.
  add(pedestal, ringY(0.59, 0.022, 14, 48), brass, { position: [0, 0.086, 0] })
  add(pedestal, ringY(0.612, 0.026, 14, 48), brass, { position: [0, 0.5, 0] })
  add(pedestal, ringY(0.617, 0.012, 10, 48), brassPolished, { position: [0, 0.5, 0] })

  // 16 carved vertical flutes around the drum, offset so medallions fit between.
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2
    add(pedestal, roundedBox(0.062, 0.245, 0.036, 0.017, 2), stoneLight, {
      position: [Math.sin(a) * 0.524, 0.32, Math.cos(a) * 0.524],
      rotation: [0, a, 0],
    })
  }

  // Four brass rosette medallions (front, right, back, left).
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2
    const medallion = makeGroup(`medallion_${i + 1}`, pedestal, [
      Math.sin(a) * 0.536,
      0.32,
      Math.cos(a) * 0.536,
    ])
    medallion.rotation.y = a
    add(medallion, cylinder(0.06, 0.06, 0.024, 32), brass, { rotation: [Math.PI / 2, 0, 0] })
    add(medallion, torus(0.064, 0.013, 12, 36), brass, { position: [0, 0, 0.014] })
    add(medallion, sphere(0.028, 24, 16), brassPolished, { position: [0, 0, 0.02], scale: [1, 1, 0.6] })
    for (let k = 0; k < 6; k++) {
      const pa = (k / 6) * Math.PI * 2
      add(medallion, sphere(0.0125, 14, 10), brassPolished, {
        position: [Math.cos(pa) * 0.038, Math.sin(pa) * 0.038, 0.019],
        scale: [1, 1, 0.65],
      })
    }
  }

  // Small polished studs around the top slab edge.
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    rivet(pedestal, brassPolished, [Math.sin(a) * 0.674, 0.57, Math.cos(a) * 0.674], 0.013, [Math.sin(a), 0, Math.cos(a)])
  }

  return root
}
