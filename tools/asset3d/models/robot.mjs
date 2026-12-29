/**
 * robot.glb — cute ivory-and-brass helper robot, ≈0.48 m tall, faces +Z.
 * Origin at floor centre. Root hierarchy:
 *   `robot_body`  — wheeled base, egg torso, chest dial, wind-up key, neck collar
 *   `robot_head`  — group pivoted at the neck [0, 0.34, 0]; contains visor,
 *                   smile, ear caps, antenna and the `robot_eyes` group
 *   `robot_eyes`  — child of `robot_head`; two emissive eye meshes sharing
 *                   material `robot_eye_emissive` (recolor / emissive override)
 *   `robot_arms`  — group at origin with `robot_arm_left` / `robot_arm_right`
 *                   shoulder-pivoted subgroups for waving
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
  capsule,
  pbr,
  tube,
} from "../lib/core.mjs"

export function buildRobot() {
  const root = makeRoot("robot")

  const ivory = M.ivory()
  const brass = M.brass()
  const brassAged = M.brassAged()
  const brassPolished = M.brassPolished()
  const rubber = M.rubber()
  const visorMat = pbr("robot_visor", "#22272a", { metalness: 0.55, roughness: 0.26 })
  const darkMetal = pbr("robot_dark_metal", "#3a3835", { metalness: 0.7, roughness: 0.42 })
  const dialGlow = pbr("robot_dial_glow", "#f3b55c", {
    metalness: 0,
    roughness: 0.22,
    emissive: "#f09a3a",
    emissiveIntensity: 0.9,
  })
  const eyeGlow = pbr("robot_eye_emissive", COLORS.eyeGlow, {
    metalness: 0,
    roughness: 0.24,
    emissive: COLORS.eyeEmissive,
    emissiveIntensity: 3.0,
  })

  /* --------------------------------- body ---------------------------------- */
  const body = makeGroup("robot_body", root)

  // Rounded rubber wheel base with a brass belt ring and side hub caps.
  add(
    body,
    lathe(
      [
        [0.0, 0.0],
        [0.082, 0.0],
        [0.101, 0.008],
        [0.112, 0.024],
        [0.116, 0.044],
        [0.111, 0.062],
        [0.094, 0.075],
        [0.07, 0.082],
        [0.0, 0.082],
      ],
      40
    ),
    rubber
  )
  add(body, ringY(0.099, 0.011, 12, 44), brassAged, { position: [0, 0.071, 0] })
  for (const sx of [-1, 1]) {
    add(body, cylinder(0.038, 0.038, 0.022, 28), brassAged, {
      position: [sx * 0.112, 0.044, 0],
      rotation: [0, 0, Math.PI / 2],
    })
    add(body, sphere(0.017, 18, 12), brassPolished, {
      position: [sx * 0.126, 0.044, 0],
      scale: [0.65, 1, 1],
    })
  }

  // Egg-shaped ivory torso.
  add(
    body,
    lathe(
      [
        [0.0, 0.072],
        [0.09, 0.077],
        [0.118, 0.095],
        [0.135, 0.128],
        [0.143, 0.17],
        [0.142, 0.212],
        [0.132, 0.255],
        [0.112, 0.29],
        [0.084, 0.315],
        [0.058, 0.329],
        [0.0, 0.334],
      ],
      48
    ),
    ivory
  )

  // Brass waist belt and shoulder collar.
  add(body, ringY(0.123, 0.013, 12, 48), brassAged, { position: [0, 0.112, 0] })
  add(body, ringY(0.117, 0.009, 10, 44), brassPolished, { position: [0, 0.112, 0] })

  // Chest dial: brass bezel, warm emissive face, needle and center stud.
  add(body, torus(0.05, 0.011, 12, 40), brass, { position: [0, 0.205, 0.143], scale: [1, 1, 1.3] })
  add(body, cylinder(0.048, 0.048, 0.024, 36), brassAged, {
    position: [0, 0.205, 0.137],
    rotation: [Math.PI / 2, 0, 0],
  })
  add(body, cylinder(0.037, 0.037, 0.014, 32), dialGlow, {
    position: [0, 0.205, 0.151],
    rotation: [Math.PI / 2, 0, 0],
  })
  add(body, roundedBox(0.008, 0.033, 0.008, 0.003, 1), darkMetal, {
    position: [0.008, 0.212, 0.161],
    rotation: [0, 0, -0.65],
  })
  add(body, sphere(0.009, 14, 10), brassPolished, { position: [0, 0.205, 0.163], scale: [1, 1, 0.6] })
  // Three little rivets under the dial.
  for (const [x, mat] of [
    [-0.038, brassPolished],
    [0.0, brassPolished],
    [0.038, brassPolished],
  ]) {
    add(body, sphere(0.009, 14, 10), mat, { position: [x, 0.137, 0.135], scale: [1, 1, 0.6] })
  }

  // Back wind-up key and brass access hatch.
  add(body, cylinder(0.036, 0.036, 0.016, 28), brassAged, {
    position: [0, 0.205, -0.136],
    rotation: [Math.PI / 2, 0, 0],
  })
  add(body, cylinder(0.009, 0.009, 0.05, 14), brass, {
    position: [0, 0.205, -0.165],
    rotation: [Math.PI / 2, 0, 0],
  })
  add(body, torus(0.027, 0.008, 10, 30), brassPolished, {
    position: [0, 0.205, -0.186],
    scale: [1.25, 1, 1],
  })
  // Two small brass rivets on the hatch.
  for (const y of [0.23, 0.18]) {
    add(body, sphere(0.007, 12, 8), brassPolished, { position: [0, y, -0.146], scale: [1, 1, 0.5] })
  }

  // Neck collar (head pivots just above it at y = 0.34).
  add(body, cylinder(0.07, 0.078, 0.03, 36), brassAged, { position: [0, 0.336, 0] })
  add(body, ringY(0.066, 0.01, 10, 36), brassPolished, { position: [0, 0.35, 0] })

  /* --------------------------------- head ---------------------------------- */
  const head = makeGroup("robot_head", root, [0, 0.34, 0])

  // Squashed spherical head shell (center local y = 0.02, top local y ≈ 0.112).
  add(head, sphere(1, 48, 32), ivory, { position: [0, 0.02, 0], scale: [0.136, 0.092, 0.115] })

  // Brass visor frame + dark glass visor on +Z.
  add(head, roundedBox(0.184, 0.086, 0.026, 0.037, 4), brassAged, { position: [0, 0.02, 0.096] })
  add(head, roundedBox(0.172, 0.074, 0.03, 0.031, 4), visorMat, { position: [0, 0.02, 0.106] })

  // Emissive eyes grouped under `robot_eyes` (child of robot_head so they follow head turns).
  const eyes = makeGroup("robot_eyes", head, [0, 0, 0])
  for (const sx of [-1, 1]) {
    add(eyes, sphere(0.022, 24, 16), eyeGlow, {
      position: [sx * 0.041, 0.024, 0.122],
      scale: [1, 1.12, 0.42],
    })
  }
  // Friendly brass smile below the eyes.
  add(
    head,
    tube(
      [
        [-0.034, 0.001, 0.118],
        [-0.018, -0.011, 0.121],
        [0.0, -0.014, 0.122],
        [0.018, -0.011, 0.121],
        [0.034, 0.001, 0.118],
      ],
      0.0045,
      28,
      8
    ),
    brassPolished
  )

  // Brass ear caps on both sides.
  for (const sx of [-1, 1]) {
    add(head, cylinder(0.038, 0.038, 0.03, 28), brassAged, {
      position: [sx * 0.133, 0.02, 0],
      rotation: [0, 0, Math.PI / 2],
    })
    add(head, torus(0.026, 0.008, 10, 28), brass, {
      position: [sx * 0.15, 0.02, 0],
      rotation: [0, Math.PI / 2, 0],
    })
    add(head, sphere(0.012, 16, 10), brassPolished, {
      position: [sx * 0.152, 0.02, 0],
      scale: [0.6, 1, 1],
    })
  }

  // Antenna with brass base, stem and glowing ball tip (top local y = 0.1405 → world 0.4805).
  add(head, cylinder(0.019, 0.025, 0.016, 24), brassAged, { position: [0, 0.111, 0] })
  add(head, cylinder(0.0065, 0.0075, 0.026, 14), brass, { position: [0, 0.123, 0] })
  add(head, sphere(0.0165, 20, 14), eyeGlow, { position: [0, 0.124, 0] })

  // Small brass forehead stud.
  add(head, sphere(0.009, 14, 10), brassPolished, { position: [0, 0.085, 0.078], scale: [1, 0.7, 0.7] })

  /* --------------------------------- arms ---------------------------------- */
  const arms = makeGroup("robot_arms", root)
  for (const sx of [-1, 1]) {
    const arm = makeGroup(sx < 0 ? "robot_arm_left" : "robot_arm_right", arms, [sx * 0.142, 0.262, 0])
    arm.rotation.z = sx * 0.55
    // Brass shoulder joint.
    add(arm, sphere(0.046, 26, 18), brassAged, { position: [0, 0, 0] })
    add(arm, torus(0.039, 0.009, 10, 30), brassPolished, {
      position: [sx * 0.012, 0, 0],
      rotation: [0, Math.PI / 2, 0],
    })
    // Ivory capsule arm with brass cuff and mitten hand.
    add(arm, capsule(0.034, 0.062, 10, 26), ivory, { position: [0, -0.075, 0.008] })
    add(arm, ringY(0.033, 0.008, 10, 28), brass, { position: [0, -0.113, 0.008] })
    add(arm, sphere(0.038, 26, 18), brassPolished, { position: [0, -0.146, 0.014] })
  }

  return root
}
