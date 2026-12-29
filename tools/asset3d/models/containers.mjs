/**
 * containers.mjs — solid / liquid / gas containers and the coin.
 *   bowl.glb          Ø 0.42, h 0.20, origin base centre, node `bowl`
 *   liquid_bottle.glb h 0.42, max Ø 0.26, origin base centre,
 *                     root children `glass` (mesh), `liquid_inner` (mesh), `cork` (mesh)
 *   gas_bottle.glb    h 0.40, max Ø 0.22, origin base centre,
 *                     root children `glass` (mesh), `gas_inner` (group), `cork` (mesh), `label` (group)
 *   coin.glb          radius 0.10, height 0.03, axis Y, centred at origin, node `coin`
 */
import {
  THREE,
  COLORS,
  M,
  add,
  makeGroup,
  makeRoot,
  lathe,
  ringY,
  torus,
  sphere,
  cylinder,
  roundedBox,
  tube,
  pbr,
  glass,
  mergeGeos,
} from "../lib/core.mjs"

function rodBetween(parent, material, p1, p2, radius = 0.004) {
  const a = new THREE.Vector3(...p1)
  const b = new THREE.Vector3(...p2)
  const dir = b.clone().sub(a)
  const mesh = add(parent, cylinder(radius, radius, dir.length(), 10), material)
  mesh.position.copy(a).addScaledVector(dir, 0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
  return mesh
}

/* -------------------------------------------------------------------------- */
/* bowl.glb                                                                   */
/* -------------------------------------------------------------------------- */

export function buildBowl() {
  const root = makeRoot("bowl")
  // Root node itself is `bowl` (single node name, origin base centre).
  const bowl = root

  const outer = M.ceramicOuter()
  const inner = M.ceramicInner()
  const clay = M.terracotta()
  const brass = M.brass()

  // Unglazed terracotta foot ring: bottom at y = 0, top at y = 0.028.
  add(bowl, ringY(0.096, 0.014, 14, 48), clay, { position: [0, 0.0135, 0] })

  // Rounded cream stoneware outer wall: bottom centre → widest r 0.21 → rim top y 0.20.
  add(
    bowl,
    lathe(
      [
        [0.0, 0.024],
        [0.065, 0.024],
        [0.11, 0.034],
        [0.15, 0.06],
        [0.182, 0.102],
        [0.201, 0.148],
        [0.21, 0.18],
        [0.208, 0.194],
        [0.2, 0.2],
        [0.19, 0.2],
      ],
      48
    ),
    outer
  )

  // Glossy moss-teal glazed inner basin, meeting the cream rim at r = 0.19, y = 0.20.
  add(
    bowl,
    lathe(
      [
        [0.19, 0.2],
        [0.188, 0.192],
        [0.183, 0.18],
        [0.172, 0.156],
        [0.152, 0.122],
        [0.124, 0.09],
        [0.085, 0.068],
        [0.04, 0.058],
        [0.0, 0.056],
      ],
      48
    ),
    inner
  )

  // Thin brass accent band just below the widest swell (flush with Ø 0.42).
  add(bowl, ringY(0.2038, 0.006, 10, 48), brass, { position: [0, 0.158, 0] })
  // Two small decorative clay throwing ridges on the outer wall.
  add(bowl, ringY(0.181, 0.006, 10, 48), clay, { position: [0, 0.1, 0] })

  return root
}

/* -------------------------------------------------------------------------- */
/* liquid_bottle.glb                                                          */
/* -------------------------------------------------------------------------- */

export function buildLiquidBottle() {
  const root = makeRoot("liquid_bottle")

  const glassMat = glass("flask_glass", COLORS.glass, {
    roughness: 0.05,
    transmission: 0.94,
    thickness: 0.014,
    opacity: 0.3,
  })
  const liquidMat = pbr("potion_liquid", COLORS.potionLiquid, {
    metalness: 0,
    roughness: 0.12,
    emissive: COLORS.potionEmissive,
    emissiveIntensity: 0.65,
    transparent: true,
    opacity: 0.9,
  })
  const corkMat = M.cork()

  // Outer flask + inner wall (wall ≈ 5–12 mm); flat resting foot at y = 0.
  const flaskProfile = [
    [0.0, 0.0],
    [0.068, 0.0],
    [0.094, 0.006],
    [0.114, 0.025],
    [0.127, 0.06],
    [0.13, 0.108],
    [0.126, 0.154],
    [0.114, 0.194],
    [0.094, 0.225],
    [0.068, 0.248],
    [0.047, 0.266],
    [0.038, 0.286],
    [0.036, 0.33],
    [0.038, 0.35],
    [0.047, 0.354],
    [0.052, 0.362],
    [0.05, 0.37],
    [0.042, 0.374],
    // inner lip and inner wall back down
    [0.034, 0.37],
    [0.031, 0.356],
    [0.032, 0.332],
    [0.034, 0.286],
    [0.042, 0.27],
    [0.06, 0.254],
    [0.085, 0.231],
    [0.106, 0.199],
    [0.118, 0.16],
    [0.122, 0.112],
    [0.12, 0.066],
    [0.108, 0.035],
    [0.085, 0.018],
    [0.055, 0.014],
    [0.0, 0.014],
  ]
  const glassGeo = mergeGeos([lathe(flaskProfile, 48), ringY(0.045, 0.0085, 12, 48).translate(0, 0.356, 0)])
  add(root, glassGeo, glassMat, { name: "glass" })

  // Liquid volume, lower bulb up to the surface at y = 0.222 (≈53% of total height,
  // ≈60% of the bulb volume). Clearance from the glass wall ≈ 4–7 mm.
  const liquidProfile = [
    [0.0, 0.019],
    [0.05, 0.0195],
    [0.08, 0.031],
    [0.102, 0.055],
    [0.114, 0.088],
    [0.116, 0.112],
    [0.112, 0.16],
    [0.1, 0.196],
    [0.089, 0.214],
    [0.085, 0.221],
    [0.0, 0.222],
  ]
  add(root, lathe(liquidProfile, 48), liquidMat, { name: "liquid_inner" })

  // Tapered cork stopper, top at y = 0.42 (total height 0.42).
  add(
    root,
    lathe(
      [
        [0.0, 0.326],
        [0.026, 0.326],
        [0.03, 0.352],
        [0.034, 0.372],
        [0.043, 0.386],
        [0.045, 0.404],
        [0.042, 0.416],
        [0.032, 0.42],
        [0.0, 0.42],
      ],
      40
    ),
    corkMat,
    { name: "cork" }
  )

  return root
}

/* -------------------------------------------------------------------------- */
/* gas_bottle.glb                                                             */
/* -------------------------------------------------------------------------- */

export function buildGasBottle() {
  const root = makeRoot("gas_bottle")

  const glassMat = glass("apothecary_glass", "#dcefe8", {
    roughness: 0.07,
    transmission: 0.9,
    thickness: 0.012,
    opacity: 0.34,
    attenuationColor: "#bfe8dc",
    attenuationDistance: 0.5,
  })
  const corkMat = M.cork()
  const leather = M.leather()
  const brass = M.brass()
  const brassAged = M.brassAged()
  const brassPolished = M.brassPolished()
  const darkPlate = pbr("label_dark_plate", "#24211d", { metalness: 0.45, roughness: 0.45 })

  // Wide apothecary jar: Ø 0.22, glass top at y ≈ 0.345, rounded shoulders, flared lip.
  const jarProfile = [
    [0.0, 0.0],
    [0.074, 0.0],
    [0.094, 0.006],
    [0.104, 0.02],
    [0.109, 0.06],
    [0.11, 0.11],
    [0.108, 0.18],
    [0.104, 0.235],
    [0.095, 0.263],
    [0.079, 0.284],
    [0.062, 0.298],
    [0.054, 0.31],
    [0.055, 0.33],
    [0.063, 0.338],
    [0.064, 0.344],
    [0.058, 0.345],
    // inner wall
    [0.05, 0.341],
    [0.045, 0.33],
    [0.043, 0.31],
    [0.043, 0.3],
    [0.045, 0.288],
    [0.06, 0.276],
    [0.078, 0.265],
    [0.094, 0.24],
    [0.1, 0.2],
    [0.102, 0.11],
    [0.101, 0.06],
    [0.096, 0.03],
    [0.085, 0.018],
    [0.07, 0.012],
    [0.0, 0.012],
  ]
  const glassGeo = mergeGeos([lathe(jarProfile, 48), ringY(0.056, 0.0085, 12, 48).translate(0, 0.335, 0)])
  add(root, glassGeo, glassMat, { name: "glass" })

  // Faint inner gas volume + helical swirl (separate optional node `gas_inner`).
  const gas = makeGroup("gas_inner", root)
  const gasVolumeMat = pbr("gas_volume", COLORS.gasGlow, {
    metalness: 0,
    roughness: 0.4,
    emissive: COLORS.gasEmissive,
    emissiveIntensity: 0.45,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  })
  const gasSwirlMat = pbr("gas_swirl", COLORS.gasGlow, {
    metalness: 0,
    roughness: 0.3,
    emissive: COLORS.gasEmissive,
    emissiveIntensity: 1.0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  })
  add(
    gas,
    lathe(
      [
        [0.0, 0.02],
        [0.06, 0.02],
        [0.082, 0.03],
        [0.093, 0.06],
        [0.094, 0.11],
        [0.092, 0.19],
        [0.086, 0.24],
        [0.075, 0.264],
        [0.058, 0.281],
        [0.04, 0.288],
        [0.0, 0.29],
      ],
      36
    ),
    gasVolumeMat,
    { order: 1 }
  )
  const swirlPoints = []
  const swirlSteps = 56
  for (let i = 0; i <= swirlSteps; i++) {
    const t = i / swirlSteps
    const angle = t * Math.PI * 4.5 + 0.5
    const r = 0.02 + 0.045 * Math.sin(Math.PI * t)
    swirlPoints.push([Math.cos(angle) * r, 0.055 + t * 0.21, Math.sin(angle) * r])
  }
  add(gas, tube(swirlPoints, 0.006, 112, 8), gasSwirlMat, { order: 2 })
  // Three small drifting bubbles on the swirl.
  for (const [x, y, z, r] of [
    [0.052, 0.125, 0.02, 0.009],
    [-0.036, 0.19, 0.035, 0.007],
    [0.02, 0.238, -0.038, 0.006],
  ]) {
    add(gas, sphere(r, 14, 10), gasSwirlMat, { position: [x, y, z], order: 2 })
  }

  // Wide cork stopper, top exactly at y = 0.40 (total height 0.40).
  add(
    root,
    lathe(
      [
        [0.0, 0.294],
        [0.036, 0.294],
        [0.04, 0.318],
        [0.043, 0.342],
        [0.052, 0.362],
        [0.056, 0.382],
        [0.055, 0.395],
        [0.046, 0.4],
        [0.0, 0.4],
      ],
      40
    ),
    corkMat,
    { name: "cork" }
  )

  // Hanging brass label on a leather cord (extra node `label`; no text, just an emblem).
  const label = makeGroup("label", root)
  add(label, ringY(0.058, 0.006, 10, 44), leather, { position: [0, 0.303, 0] })
  rodBetween(label, leather, [-0.024, 0.303, 0.056], [-0.035, 0.172, 0.108], 0.0045)
  rodBetween(label, leather, [0.024, 0.303, 0.056], [0.035, 0.172, 0.108], 0.0045)
  const plaque = cylinder(0.05, 0.05, 0.008, 36).rotateX(Math.PI / 2).scale(1.28, 0.86, 1)
  add(label, plaque, brass, { position: [0, 0.132, 0.108] })
  const inset = cylinder(0.04, 0.04, 0.006, 36).rotateX(Math.PI / 2).scale(1.28, 0.86, 1)
  add(label, inset, darkPlate, { position: [0, 0.132, 0.114] })
  add(label, torus(0.05, 0.006, 10, 36), brassPolished, {
    position: [0, 0.132, 0.113],
    scale: [1.28, 0.86, 1],
  })
  // Small raised brass diamond emblem on the dark inset.
  add(label, roundedBox(0.022, 0.022, 0.006, 0.004, 1), brassPolished, {
    position: [0, 0.132, 0.118],
    rotation: [0, 0, Math.PI / 4],
  })
  for (const y of [0.158, 0.106]) {
    add(label, sphere(0.006, 12, 8), brassPolished, { position: [0, y, 0.118], scale: [1, 1, 0.5] })
  }

  return root
}

/* -------------------------------------------------------------------------- */
/* coin.glb                                                                   */
/* -------------------------------------------------------------------------- */

export function buildCoin() {
  const root = makeRoot("coin")
  // Root node itself is `coin` (single node name, origin at the coin centre).
  const coin = root

  const gold = pbr("coin_gold", "#d6a64b", { metalness: 1.0, roughness: 0.27 })
  const goldPolished = pbr("coin_gold_emboss", "#e7bd6c", { metalness: 1.0, roughness: 0.2 })

  // Beveled, dished coin profile: Ø 0.20, height 0.03, raised rim, recessed fields.
  const profile = [
    [0.0, -0.011],
    [0.06, -0.011],
    [0.065, -0.0135],
    [0.07, -0.015],
    [0.0915, -0.015],
    [0.0965, -0.014],
    [0.0995, -0.0115],
    [0.1, -0.0075],
    [0.1, 0.0075],
    [0.0995, 0.0115],
    [0.0965, 0.014],
    [0.0915, 0.015],
    [0.07, 0.015],
    [0.065, 0.0135],
    [0.06, 0.011],
    [0.0, 0.011],
  ]
  add(coin, lathe(profile, 48), gold)

  // Relief both sides: raised ring + eight-point compass star + centre stud.
  for (const sign of [-1, 1]) {
    add(coin, ringY(0.048, 0.0032, 12, 48), goldPolished, { position: [0, sign * 0.0116, 0] })
    for (let k = 0; k < 4; k++) {
      add(coin, roundedBox(0.052, 0.0042, 0.009, 0.002, 1), goldPolished, {
        position: [0, sign * 0.0125, 0],
        rotation: [0, (k * Math.PI) / 4, 0],
      })
    }
    add(coin, sphere(0.0085, 18, 10), goldPolished, {
      position: [0, sign * 0.0114, 0],
      scale: [1, 0.42, 1],
    })
  }

  return root
}
