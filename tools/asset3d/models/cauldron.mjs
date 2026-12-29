/**
 * cauldron.glb — dark cast-iron round-bellied cauldron (outer Ø 1.25, h 1.15).
 * Origin at floor centre. Root children: `cauldron_body` (group), `brew` (mesh).
 */
import {
  THREE,
  COLORS,
  M,
  add,
  makeGroup,
  makeRoot,
  lathe,
  cylinder,
  sphere,
  torus,
  ringY,
  roundedBox,
  rivet,
  pbr,
} from "../lib/core.mjs"

export function buildCauldron() {
  const root = makeRoot("cauldron")
  const body = makeGroup("cauldron_body", root)

  const iron = M.castIron()
  const ironEdge = M.castIronEdge()
  const ironDark = M.castIronDark()
  const brass = M.brassAged()

  // Outer wall: bottom-centre → belly (max r 0.625) → neck → inner wall → inside centre.
  const bodyProfile = [
    [0.0, 0.22],
    [0.14, 0.222],
    [0.26, 0.232],
    [0.36, 0.256],
    [0.45, 0.305],
    [0.525, 0.38],
    [0.582, 0.47],
    [0.615, 0.56],
    [0.625, 0.65],
    [0.622, 0.72],
    [0.604, 0.8],
    [0.57, 0.87],
    [0.526, 0.93],
    [0.492, 0.98],
    [0.474, 1.02],
    [0.47, 1.06],
    // inner wall
    [0.448, 1.055],
    [0.444, 1.0],
    [0.456, 0.95],
    [0.484, 0.905],
    [0.53, 0.84],
    [0.562, 0.76],
    [0.574, 0.67],
    [0.566, 0.58],
    [0.53, 0.49],
    [0.472, 0.4],
    [0.39, 0.325],
    [0.28, 0.27],
    [0.15, 0.245],
    [0.0, 0.24],
  ]
  add(body, lathe(bodyProfile, 48), iron)

  // Rolled rim: outer radius 0.537, top at y = 1.15 (total height 1.15).
  add(body, ringY(0.492, 0.045, 18, 48), iron, { position: [0, 1.105, 0] })
  add(body, ringY(0.473, 0.012, 10, 48), ironEdge, { position: [0, 1.052, 0] })

  // Forged bands following the belly shoulder and lower belly.
  add(body, ringY(0.584, 0.016, 12, 48), ironEdge, { position: [0, 0.835, 0] })
  add(body, ringY(0.617, 0.011, 10, 48), ironDark, { position: [0, 0.5, 0] })

  // Rivets around the shoulder band (12, skipping the handle lugs at ±X).
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.PI / 12
    const r = 0.592
    rivet(body, brass, [Math.sin(a) * r, 0.835, Math.cos(a) * r], 0.016, [Math.sin(a), 0, Math.cos(a)])
  }

  // Two side ring handles on forged lugs.
  for (const side of [-1, 1]) {
    const handle = makeGroup(side < 0 ? "handle_left" : "handle_right", body)
    // Lug plate embedded into the shoulder.
    add(handle, roundedBox(0.056, 0.15, 0.155, 0.022, 3), iron, {
      position: [side * 0.556, 0.93, 0],
    })
    // Staple through the ring.
    add(handle, cylinder(0.012, 0.012, 0.09, 16), ironEdge, {
      position: [side * 0.59, 0.947, 0],
      rotation: [0, 0, Math.PI / 2],
    })
    add(handle, sphere(0.024, 16, 12), ironEdge, { position: [side * 0.636, 0.947, 0] })
    // Hanging ring in the YZ plane (axis X).
    add(handle, torus(0.064, 0.0135, 12, 40), ironEdge, {
      position: [side * 0.585, 0.888, 0],
      rotation: [0, Math.PI / 2, 0],
    })
    // Brass mounting pins on the lug outer face.
    for (const z of [-0.048, 0.048]) {
      rivet(handle, brass, [side * 0.586, 0.973, z], 0.013, [side, 0, 0])
    }
  }

  // Three short cast legs (front-left, front-right, back), feet at y = 0.
  const legAngles = [Math.PI / 3, Math.PI, -Math.PI / 3]
  legAngles.forEach((angle, index) => {
    const legRoot = makeGroup(`leg_${index + 1}`, body)
    legRoot.rotation.y = angle
    const pivot = makeGroup(`leg_${index + 1}_pivot`, legRoot, [0, 0.285, 0.335])
    pivot.rotation.x = -0.3
    // Shin with a padded hip, tapered lower shin and rounded paw foot.
    add(pivot, sphere(0.074, 24, 16), iron, { position: [0, -0.025, 0], scale: [1, 0.9, 1] })
    add(pivot, cylinder(0.056, 0.07, 0.17, 28), iron, { position: [0, -0.115, 0] })
    add(pivot, ringY(0.068, 0.015, 10, 32), ironEdge, { position: [0, -0.19, 0] })
    add(pivot, sphere(0.08, 28, 18), iron, { position: [0, -0.228, 0], scale: [1.05, 0.82, 1.12] })
    add(pivot, sphere(0.038, 20, 14), ironEdge, { position: [0, -0.252, 0.052], scale: [1.25, 0.72, 1.0] })

    // Drop each leg so its lowest point sits exactly on the floor.
    legRoot.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(legRoot)
    pivot.position.y -= box.min.y
  })

  // Brew surface: separate recolorable / emissive disc at y = 0.95.
  const brewMaterial = pbr("brew_surface", COLORS.brew, {
    metalness: 0.0,
    roughness: 0.16,
    emissive: COLORS.brewEmissive,
    emissiveIntensity: 0.55,
  })
  add(root, cylinder(0.42, 0.42, 0.018, 48), brewMaterial, {
    name: "brew",
    position: [0, 0.95, 0],
  })

  return root
}
