#!/usr/bin/env node
/**
 * generate_all.mjs — builds every Chem-Factory v2 3D model (12 binary glTF files)
 * into assets/game/v2/models at the repo root.
 *
 * Usage (from anywhere):
 *   node tools/asset3d/generate_all.mjs
 *   node tools/asset3d/generate_all.mjs --out /path/to/models   # optional override
 *   node tools/asset3d/generate_all.mjs --only cauldron,chest   # optional subset
 *
 * Requires Node 26 and the frontend's existing `three@0.188.0`; no npm installs.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { exportGLB, readGlbJson } from "./lib/core.mjs"
import { buildCauldron } from "./models/cauldron.mjs"
import { buildPedestal } from "./models/pedestal.mjs"
import { buildShelfBay, groovePosition, SHELF_LAYOUT } from "./models/shelf_bay.mjs"
import { buildMarketStall } from "./models/market_stall.mjs"
import { buildChest } from "./models/chest.mjs"
import { buildRobot } from "./models/robot.mjs"
import { buildBowl, buildLiquidBottle, buildGasBottle, buildCoin } from "./models/containers.mjs"
import { buildCrate, buildLantern } from "./models/props.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, "../..")
const FRONTEND_ROOT = path.resolve(REPO_ROOT, "frontend")
const DEFAULT_OUT = path.resolve(REPO_ROOT, "assets/game/v2/models")

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, only: null }
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--out" && argv[i + 1]) args.out = path.resolve(argv[++i])
    else if (argv[i] === "--only" && argv[i + 1]) args.only = new Set(argv[++i].split(",").map((s) => s.trim()))
  }
  return args
}

/** Guard: confirm our duplicated shelf layout constants still match runtime source. */
function verifyRuntimeShelfConstants() {
  const runtimeFile = path.resolve(FRONTEND_ROOT, "src/lib/container.ts")
  const src = fs.readFileSync(runtimeFile, "utf8")
  const checks = [
    ["SHELF_BAY_SIZE", /export const SHELF_BAY_SIZE\s*=\s*\{\s*width:\s*2\.4,\s*height:\s*1\.8\s*\}\s*as const/],
    ["SHELF_GRID_COLS", /export const SHELF_GRID_COLS\s*=\s*5\b/],
    ["SHELF_GRID_ROWS", /export const SHELF_GRID_ROWS\s*=\s*2\b/],
    ["pitchX", /pitchX:\s*0\.45\b/],
    ["pitchY", /pitchY:\s*0\.62\b/],
    ["centerX", /centerX:\s*0\b/],
    ["centerY", /centerY:\s*0\b/],
    ["CONTAINER_BASE_SIZE", /export const CONTAINER_BASE_SIZE\s*=\s*0\.42\b/],
  ]
  const failed = checks.filter(([, re]) => !re.test(src)).map(([name]) => name)
  if (failed.length) {
    throw new Error(`Runtime shelf layout in frontend/src/lib/container.ts changed (${failed.join(", ")}). Update models/shelf_bay.mjs.`)
  }
  // Self-check groove positions.
  const expected = [-0.9, -0.45, 0, 0.45, 0.9]
  for (let i = 1; i <= 10; i++) {
    const g = groovePosition(i)
    const col = (i - 1) % 5
    const row = Math.floor((i - 1) / 5)
    const wantY = row === 0 ? 0.31 : -0.31
    if (g.x !== expected[col] || g.y !== wantY) throw new Error(`groovePosition(${i}) mismatch`)
  }
  return {
    bayWidth: SHELF_LAYOUT.bayWidth,
    bayHeight: SHELF_LAYOUT.bayHeight,
    boardTops: [SHELF_LAYOUT.boardTopY, SHELF_LAYOUT.bottomBoardTopY],
  }
}

const MODELS = [
  {
    id: "cauldron",
    file: "cauldron.glb",
    build: buildCauldron,
    required: ["cauldron_body", "brew"],
    test: (json) => {
      const brew = json.nodes.find((n) => n.name === "brew")
      if (!brew) throw new Error("cauldron: missing brew node")
      const t = brew.translation ?? [0, 0, 0]
      if (Math.abs(t[1] - 0.95) > 0.001) throw new Error(`cauldron: brew node should sit at y=0.95, got ${t[1]}`)
    },
  },
  { id: "pedestal", file: "pedestal.glb", build: buildPedestal, required: ["pedestal"] },
  {
    id: "shelf_bay",
    file: "shelf_bay.glb",
    build: buildShelfBay,
    required: ["shelf_frame", "shelf_boards", "shelf_back"],
  },
  {
    id: "market_stall",
    file: "market_stall.glb",
    build: buildMarketStall,
    required: ["stall_base", "stall_awning", "stall_counter"],
  },
  {
    id: "chest",
    file: "chest.glb",
    build: buildChest,
    required: ["chest_base", "chest_lid"],
    test: (json) => {
      const lid = json.nodes.find((n) => n.name === "chest_lid")
      if (!lid) throw new Error("chest: missing chest_lid node")
      const t = lid.translation ?? [0, 0, 0]
      const want = [0, 0.5, -0.4]
      if (t.some((v, i) => Math.abs(v - want[i]) > 0.001)) {
        throw new Error(`chest: hinge pivot should be ${want.join(",")}, got ${t.join(",")}`)
      }
    },
  },
  {
    id: "robot",
    file: "robot.glb",
    build: buildRobot,
    required: ["robot_body", "robot_head", "robot_eyes", "robot_arms"],
  },
  { id: "bowl", file: "bowl.glb", build: buildBowl, required: ["bowl"] },
  {
    id: "liquid_bottle",
    file: "liquid_bottle.glb",
    build: buildLiquidBottle,
    required: ["glass", "liquid_inner", "cork"],
  },
  {
    id: "gas_bottle",
    file: "gas_bottle.glb",
    build: buildGasBottle,
    required: ["glass", "gas_inner", "cork"],
  },
  { id: "coin", file: "coin.glb", build: buildCoin, required: ["coin"] },
  { id: "crate", file: "crate.glb", build: buildCrate, required: ["crate"] },
  {
    id: "lantern",
    file: "lantern.glb",
    build: buildLantern,
    required: ["lantern_body", "lantern_glass"],
  },
]

async function main() {
  const args = parseArgs(process.argv)
  const shelfCheck = verifyRuntimeShelfConstants()
  console.log(
    `Shelf layout matches frontend/src/lib/container.ts: bay ${shelfCheck.bayWidth}×${shelfCheck.bayHeight}, board tops ${shelfCheck.boardTops.join(" / ")} (grooves at y +0.31 / -0.31).`
  )

  fs.mkdirSync(args.out, { recursive: true })
  const results = []
  let failures = 0
  for (const spec of MODELS) {
    if (args.only && !args.only.has(spec.id)) continue
    try {
      const root = spec.build()
      const info = await exportGLB(root, spec.file, args.out, fs, path)
      const { json } = readGlbJson(fs.readFileSync(info.fullPath))
      const names = new Set(info.nodes)
      const missing = spec.required.filter((n) => !names.has(n))
      if (missing.length) throw new Error(`missing required node(s): ${missing.join(", ")}`)
      if (spec.test) spec.test(json)
      const dims = info.bounds.size
      results.push(info)
      console.log(
        `✓ ${spec.file.padEnd(20)} ${String(info.bytes).padStart(8)} B  ` +
          `${dims[0].toFixed(3)}×${dims[1].toFixed(3)}×${dims[2].toFixed(3)} m  ` +
          `nodes=[${info.nodes.join(", ")}]  materials=${info.materials.length}` +
          (info.extensionsUsed.length ? `  ext=${info.extensionsUsed.join(",")}` : "")
      )
    } catch (err) {
      failures++
      console.error(`✗ ${spec.file}: ${err.stack || err}`)
    }
  }

  const total = results.reduce((sum, r) => sum + r.bytes, 0)
  console.log(`\nExported ${results.length}/${args.only ? args.only.size : MODELS.length} models → ${args.out}`)
  console.log(`Total GLB payload: ${(total / 1024 / 1024).toFixed(2)} MB (${total} bytes)`)
  if (failures) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
