/**
 * shelf_bay.glb — walnut shelf bay matched to the runtime groove layout.
 *
 * Mirrors frontend/src/lib/container.ts:
 *   SHELF_BAY_SIZE    = { width: 2.4, height: 1.8 }
 *   SHELF_GROOVE_GRID = { cols: 5, rows: 2, pitchX: 0.45, pitchY: 0.62, centerX: 0, centerY: 0 }
 *   SHELF_GRID_COLS = 5, SHELF_GRID_ROWS = 2, CONTAINER_BASE_SIZE = 0.42
 *
 * Origin = bay centre (x -1.2..1.2, y -0.9..0.9, z = 0 bay plane, +Z to viewer).
 * All structure stays at z <= 0. Shelf board tops sit at y = 0.10 and y = -0.52,
 * i.e. grooveY - CONTAINER_BASE_SIZE / 2 for the top and bottom groove rows.
 * The bay body is ~0.52 m deep (z -0.52..0); containers sit at z ≈ 0.02..0.15.
 *
 * Root children: `shelf_frame`, `shelf_boards`, `shelf_back`.
 */
import {
  M,
  add,
  makeGroup,
  makeRoot,
  roundedBox,
  cylinder,
  torus,
  sphere,
} from "../lib/core.mjs"

export const SHELF_LAYOUT = {
  bayWidth: 2.4,
  bayHeight: 1.8,
  cols: 5,
  rows: 2,
  pitchX: 0.45,
  pitchY: 0.62,
  centerX: 0,
  centerY: 0,
  containerBaseSize: 0.42,
  boardTopY: 0.1,
  bottomBoardTopY: -0.52,
  baseBoardTopY: -0.82,
  maxStructureZ: 0.0,
}

/** Same formula as groovePosition() in frontend/src/lib/container.ts (1-based index 1..10). */
export function groovePosition(indexInSection) {
  if (!Number.isInteger(indexInSection) || indexInSection < 1 || indexInSection > 10) return null
  const zero = indexInSection - 1
  const row = Math.floor(zero / SHELF_LAYOUT.cols)
  const col = zero % SHELF_LAYOUT.cols
  const x = SHELF_LAYOUT.centerX + (col - (SHELF_LAYOUT.cols - 1) / 2) * SHELF_LAYOUT.pitchX
  const y = SHELF_LAYOUT.centerY + ((SHELF_LAYOUT.rows - 1) / 2 - row) * SHELF_LAYOUT.pitchY
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, row, col }
}

export function buildShelfBay() {
  const root = makeRoot("shelf_bay")

  const walnut = M.walnut()
  const walnutDark = M.walnutDark()
  const walnutLight = M.walnutLight()
  const oak = M.oak()
  const brass = M.brassAged()
  const brassPolished = M.brassPolished()

  /* ------------------------------- back panel ----------------------------- */
  const back = makeGroup("shelf_back", root)
  // Dark backing board behind the tongue-and-groove planks.
  add(back, roundedBox(2.28, 1.68, 0.032, 0.012, 1), walnutDark, {
    position: [0, 0, -0.476],
  })
  // 8 vertical walnut planks with small shadow gaps (front faces at z = -0.425).
  const plankWidth = 0.272
  const plankPitch = 0.284
  const plankTones = [walnut, walnutLight, walnut, walnut, walnutLight, walnut, walnut, walnut]
  for (let k = 0; k < 8; k++) {
    const x = -0.994 + k * plankPitch
    add(back, roundedBox(plankWidth, 1.64, 0.04, 0.012, 2), plankTones[k], {
      position: [x, 0, -0.445],
    })
  }

  /* -------------------------------- frame --------------------------------- */
  const frame = makeGroup("shelf_frame", root)

  // Deep side posts (outer faces at x = ±1.2, back at z = -0.50, front at -0.002).
  for (const side of [-1, 1]) {
    const post = makeGroup(side < 0 ? "post_left" : "post_right", frame)
    add(post, roundedBox(0.1, 1.74, 0.49, 0.022, 3), walnutDark, {
      position: [side * 1.15, -0.03, -0.247],
    })
    // Raised lighter pilaster face (front at z = -0.002).
    add(post, roundedBox(0.058, 1.44, 0.016, 0.005, 2), walnut, {
      position: [side * 1.15, -0.05, -0.01],
    })
    // Slim carved shadow strip standing 1 mm proud of the pilaster (front z = 0).
    add(post, roundedBox(0.012, 1.25, 0.003, 0.0012, 1), walnutDark, {
      position: [side * 1.15, -0.05, -0.0015],
    })
    // Capital block and plinth block.
    add(post, roundedBox(0.132, 0.085, 0.5, 0.018, 2), walnutDark, {
      position: [side * 1.134, 0.79, -0.252],
    })
    add(post, roundedBox(0.132, 0.15, 0.5, 0.022, 3), walnutDark, {
      position: [side * 1.134, -0.825, -0.252],
    })
    add(post, roundedBox(0.086, 0.038, 0.008, 0.004, 1), brass, {
      position: [side * 1.134, -0.846, -0.004],
    })
    // Two brass nail heads on the pilaster.
    for (const y of [0.68, -0.66]) {
      add(post, sphere(0.013, 16, 10), brassPolished, {
        position: [side * 1.15, y, -0.007],
        scale: [1, 1, 0.45],
      })
    }
  }

  // Subtle crown / top trim, front face at z = 0, back at z = -0.52, top at y = 0.9.
  add(frame, roundedBox(2.4, 0.06, 0.52, 0.018, 3), walnutDark, {
    position: [0, 0.858, -0.26],
  })
  add(frame, roundedBox(2.34, 0.03, 0.46, 0.012, 2), walnut, {
    position: [0, 0.885, -0.25],
  })
  add(frame, roundedBox(2.26, 0.022, 0.012, 0.006, 2), walnutLight, {
    position: [0, 0.851, -0.006],
  })
  // Center brass crest on the crown.
  add(frame, torus(0.028, 0.007, 10, 28), brass, { position: [0, 0.86, -0.007] })
  add(frame, cylinder(0.018, 0.018, 0.008, 24), brassPolished, {
    position: [0, 0.86, -0.004],
    rotation: [Math.PI / 2, 0, 0],
  })

  /* ------------------------------- boards --------------------------------- */
  const boards = makeGroup("shelf_boards", root)

  const makeShelf = ({ topY, thickness, depth, bodyMaterial, lipMaterial, brassHeight }) => {
    const shelf = makeGroup("shelf_level", boards)
    // Board front face at z = 0, back at z = -depth.
    add(shelf, roundedBox(2.22, thickness, depth, 0.02, 3), bodyMaterial, {
      position: [0, topY - thickness / 2, -depth / 2],
    })
    // Rounded bullnose lip strip on the front edge.
    add(shelf, roundedBox(2.16, 0.028, 0.024, 0.011, 2), lipMaterial, {
      position: [0, topY - 0.043, -0.012],
    })
    // Slim aged-brass edge strip.
    add(shelf, roundedBox(2.16, brassHeight, 0.008, brassHeight / 2 - 0.0005, 1), brass, {
      position: [0, topY - 0.012, -0.004],
    })
    return shelf
  }

  // Top row shelf: top surface at grooveY(+0.31) - 0.21 = +0.10.
  makeShelf({
    topY: SHELF_LAYOUT.boardTopY,
    thickness: 0.075,
    depth: 0.42,
    bodyMaterial: walnut,
    lipMaterial: walnutLight,
    brassHeight: 0.016,
  })

  // Bottom row shelf: top surface at grooveY(-0.31) - 0.21 = -0.52.
  makeShelf({
    topY: SHELF_LAYOUT.bottomBoardTopY,
    thickness: 0.075,
    depth: 0.42,
    bodyMaterial: walnut,
    lipMaterial: walnutLight,
    brassHeight: 0.016,
  })

  // Base board near the bottom of the bay (top at y = -0.82, bottom at -0.89).
  makeShelf({
    topY: SHELF_LAYOUT.baseBoardTopY,
    thickness: 0.07,
    depth: 0.4,
    bodyMaterial: walnutDark,
    lipMaterial: walnut,
    brassHeight: 0.026,
  })

  // Carved corbel brackets under the two container shelves, bracing the back.
  for (const topY of [SHELF_LAYOUT.boardTopY, SHELF_LAYOUT.bottomBoardTopY]) {
    for (const side of [-1, 1]) {
      const bracket = makeGroup("shelf_bracket", boards)
      const x = side * 1.045
      add(bracket, roundedBox(0.052, 0.15, 0.065, 0.016, 2), oak, {
        position: [x, topY - 0.075 - 0.072, -0.388],
      })
      add(bracket, roundedBox(0.052, 0.052, 0.2, 0.016, 2), oak, {
        position: [x, topY - 0.075 - 0.026, -0.322],
      })
      add(bracket, sphere(0.026, 18, 12), walnutLight, {
        position: [x, topY - 0.075 - 0.102, -0.375],
        scale: [0.8, 1, 0.7],
      })
    }
  }

  return root
}
