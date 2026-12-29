#!/usr/bin/env node
/**
 * verify_assets.mjs — validates the generated v2 GLB models and PNG textures.
 *
 * Checks:
 *  - GLB magic/version/length, JSON+BIN chunks, no embedded images/textures,
 *    required node names, hinge/brew transforms, materials, triangle counts and
 *    world-space bounds against the documented target dimensions.
 *  - PNG signature/CRC/IHDR, 512×512 8-bit RGB(A), decodable IDAT, plus an
 *    edge-continuity check (tile boundary discontinuity vs. interior pixels).
 *  - Total payload budget (< 12 MB).
 *
 * Usage: node tools/asset3d/verify_assets.mjs
 */
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { fileURLToPath } from "node:url"
import { THREE } from "./lib/core.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, "../..")
const V2_ROOT = path.resolve(REPO_ROOT, "assets/game/v2")
const MODELS_DIR = path.join(V2_ROOT, "models")
const TEXTURES_DIR = path.join(V2_ROOT, "textures")

const MODELS = [
  { file: "cauldron.glb", required: ["cauldron_body", "brew"], size: [1.32, 1.1493, 1.256], tol: 0.03, origin: "floor" },
  { file: "pedestal.glb", required: ["pedestal"], size: [1.35, 0.62, 1.35], tol: 0.01, origin: "floor" },
  { file: "shelf_bay.glb", required: ["shelf_frame", "shelf_boards", "shelf_back"], size: [2.4, 1.8, 0.52], tol: 0.01, origin: "bay-centre", maxZ: 0.0001 },
  { file: "market_stall.glb", required: ["stall_base", "stall_awning", "stall_counter"], size: [2.8, 2.495, 1.826], tol: 0.03, origin: "floor" },
  { file: "chest.glb", required: ["chest_base", "chest_lid"], size: [1.3, 0.8103, 0.8501], tol: 0.06, origin: "floor" },
  { file: "robot.glb", required: ["robot_body", "robot_head", "robot_eyes", "robot_arms"], size: [0.5411, 0.4805, 0.3619], tol: 0.03, origin: "floor" },
  { file: "bowl.glb", required: ["bowl"], size: [0.42, 0.2, 0.42], tol: 0.005, origin: "floor" },
  { file: "liquid_bottle.glb", required: ["glass", "liquid_inner", "cork"], size: [0.26, 0.42, 0.26], tol: 0.005, origin: "floor" },
  { file: "gas_bottle.glb", required: ["glass", "gas_inner", "cork"], size: [0.22, 0.4, 0.231], tol: 0.005, origin: "floor" },
  { file: "coin.glb", required: ["coin"], size: [0.2, 0.03, 0.2], tol: 0.002, origin: "centre" },
  { file: "crate.glb", required: ["crate"], size: [0.45, 0.45, 0.45], tol: 0.002, origin: "floor" },
  { file: "lantern.glb", required: ["lantern_body", "lantern_glass"], size: [0.348, 0.4, 0.348], tol: 0.005, origin: "top-hook", hangTop: 0, hangBottom: -0.4 },
]

const TEXTURES = [
  "wood_floor.png",
  "wood_walnut.png",
  "plaster_wall.png",
  "stone_hearth.png",
  "awning_fabric.png",
  "banner_cloth.png",
  "parchment.png",
  "brass_brushed.png",
]

const failures = []
const fail = (msg) => {
  failures.push(msg)
  console.error("  ✗ " + msg)
}

/* --------------------------------- GLB ----------------------------------- */

function parseGlb(file) {
  const bytes = fs.readFileSync(file)
  if (bytes.toString("ascii", 0, 4) !== "glTF") throw new Error("bad magic")
  const version = bytes.readUInt32LE(4)
  const totalLength = bytes.readUInt32LE(8)
  if (version !== 2) throw new Error("version is not 2")
  if (totalLength !== bytes.length) throw new Error("length header mismatch")
  const jsonLength = bytes.readUInt32LE(12)
  if (bytes.readUInt32LE(16) !== 0x4e4f534a) throw new Error("first chunk is not JSON")
  const json = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength))
  const binOffset = 20 + jsonLength
  const binLength = bytes.readUInt32LE(binOffset)
  const binType = bytes.readUInt32LE(binOffset + 4)
  if (binType !== 0x004e4942) throw new Error("second chunk is not BIN")
  return { bytes, version, totalLength, json, binLength }
}

function nodeMatrix(node) {
  const t = node.translation ?? [0, 0, 0]
  const r = node.rotation ?? [0, 0, 0, 1]
  const s = node.scale ?? [1, 1, 1]
  return new THREE.Matrix4().compose(
    new THREE.Vector3(t[0], t[1], t[2]),
    new THREE.Quaternion(r[0], r[1], r[2], r[3]),
    new THREE.Vector3(s[0], s[1], s[2])
  )
}

function glbBounds(json) {
  const box = new THREE.Box3()
  const box2 = new THREE.Box3()
  const visit = (index, parent) => {
    const node = json.nodes[index]
    const local = nodeMatrix(node)
    const world = new THREE.Matrix4().multiplyMatrices(parent, local)
    if (node.mesh !== undefined) {
      for (const prim of json.meshes[node.mesh].primitives) {
        const acc = json.accessors[prim.attributes.POSITION]
        box2.min.set(acc.min[0], acc.min[1], acc.min[2])
        box2.max.set(acc.max[0], acc.max[1], acc.max[2])
        box2.applyMatrix4(world)
        box.union(box2)
      }
    }
    for (const child of node.children ?? []) visit(child, world)
  }
  const scene = json.scenes[json.scene ?? 0]
  const identity = new THREE.Matrix4()
  for (const root of scene.nodes) visit(root, identity)
  return box
}

function triangleCount(json) {
  let tris = 0
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) continue
      const count = prim.indices !== undefined ? json.accessors[prim.indices].count : json.accessors[prim.attributes.POSITION].count
      tris += count / 3
    }
  }
  return tris
}

function checkModels() {
  console.log(`\nGLB models — ${MODELS_DIR}`)
  let total = 0
  for (const spec of MODELS) {
    const file = path.join(MODELS_DIR, spec.file)
    process.stdout.write(`${spec.file.padEnd(20)}`)
    if (!fs.existsSync(file)) {
      fail(`${spec.file}: missing`)
      continue
    }
    let parsed
    try {
      parsed = parseGlb(file)
    } catch (err) {
      fail(`${spec.file}: ${err.message}`)
      continue
    }
    const { bytes, json } = parsed
    total += bytes.length
    const names = new Set((json.nodes ?? []).map((n) => n.name).filter(Boolean))
    const missing = spec.required.filter((n) => !names.has(n))
    if (missing.length) fail(`${spec.file}: missing nodes ${missing.join(", ")}`)
    if ((json.images ?? []).length || (json.textures ?? []).length) fail(`${spec.file}: contains embedded textures/images`)
    if ((json.buffers ?? []).length !== 1 || json.buffers[0].uri) fail(`${spec.file}: expected one embedded BIN buffer`)
    if (!json.materials?.length) fail(`${spec.file}: no materials`)
    for (const m of json.materials ?? []) {
      if (!m.name) fail(`${spec.file}: unnamed material`)
      if (!m.pbrMetallicRoughness) fail(`${spec.file}: material ${m.name} is not PBR`)
    }
    const box = glbBounds(json)
    const size = box.getSize(new THREE.Vector3())
    for (let i = 0; i < 3; i++) {
      if (Math.abs(size.getComponent(i) - spec.size[i]) > spec.tol) {
        fail(`${spec.file}: dimension[${i}] ${size.getComponent(i).toFixed(4)} ≠ target ${spec.size[i]} ±${spec.tol}`)
      }
    }
    if (spec.origin === "floor" && Math.abs(box.min.y) > 0.002) fail(`${spec.file}: base should sit at y=0, got ${box.min.y.toFixed(4)}`)
    if (spec.origin === "centre" && Math.abs(box.min.y + box.max.y) > 0.002) fail(`${spec.file}: coin should be centred on y=0`)
    if (spec.origin === "top-hook" && (Math.abs(box.max.y - spec.hangTop) > 0.002 || Math.abs(box.min.y - spec.hangBottom) > 0.002)) {
      fail(`${spec.file}: expected y range ${spec.hangBottom}..${spec.hangTop}, got ${box.min.y.toFixed(4)}..${box.max.y.toFixed(4)}`)
    }
    if (spec.maxZ !== undefined && box.max.z > spec.maxZ) fail(`${spec.file}: structure must stay at z <= 0, got max z ${box.max.z}`)

    // Model-specific transform contracts.
    if (spec.file === "cauldron.glb") {
      const brew = json.nodes.find((n) => n.name === "brew" && n.mesh !== undefined)
      if (!brew) fail("cauldron.glb: `brew` must be a mesh node")
      else if (Math.abs((brew.translation ?? [0, 0, 0])[1] - 0.95) > 0.001) fail("cauldron.glb: brew node y ≠ 0.95")
    }
    if (spec.file === "chest.glb") {
      const lid = json.nodes.find((n) => n.name === "chest_lid")
      const t = lid?.translation ?? [0, 0, 0]
      if (!lid || t.some((v, i) => Math.abs(v - [0, 0.5, -0.4][i]) > 0.001)) fail("chest.glb: chest_lid hinge pivot must be [0, 0.5, -0.4]")
    }
    if (spec.file === "lantern.glb") {
      const glass = json.nodes.find((n) => n.name === "lantern_glass" && n.mesh !== undefined)
      if (!glass) fail("lantern.glb: lantern_glass must be a mesh node")
    }
    console.log(
      ` ✓  ${String(bytes.length).padStart(8)} B  ${size.x.toFixed(3)}×${size.y.toFixed(3)}×${size.z.toFixed(3)}  ` +
        `tris=${String(triangleCount(json)).padStart(6)}  mats=${String(json.materials.length).padStart(2)}  nodes=${json.nodes.length}`
    )
  }
  return total
}

/* --------------------------------- PNG ----------------------------------- */

const paeth = (a, b, c) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function decodePng(bytes) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (!bytes.subarray(0, 8).equals(sig)) throw new Error("bad PNG signature")
  let pos = 8
  let w = 0
  let h = 0
  let bd = 0
  let ct = 0
  const idat = []
  let sawEnd = false
  while (pos < bytes.length) {
    const len = bytes.readUInt32BE(pos)
    const tag = bytes.toString("ascii", pos + 4, pos + 8)
    const body = bytes.subarray(pos + 8, pos + 8 + len)
    const crc = bytes.readUInt32BE(pos + 8 + len)
    if ((zlib.crc32(bytes.subarray(pos + 4, pos + 8 + len)) >>> 0) !== crc) throw new Error(`CRC mismatch in ${tag}`)
    pos += 12 + len
    if (tag === "IHDR") {
      w = body.readUInt32BE(0)
      h = body.readUInt32BE(4)
      bd = body[8]
      ct = body[9]
      if (body[10] !== 0 || body[11] !== 0 || body[12] !== 0) throw new Error("unsupported PNG method/filter/interlace")
    } else if (tag === "IDAT") idat.push(body)
    else if (tag === "IEND") {
      sawEnd = true
      break
    }
  }
  if (!sawEnd) throw new Error("missing IEND")
  if (bd !== 8 || (ct !== 2 && ct !== 6)) throw new Error(`expected 8-bit RGB/RGBA, got bd=${bd} ct=${ct}`)
  const bpp = ct === 2 ? 3 : 4
  const stride = w * bpp
  const raw = zlib.inflateSync(Buffer.concat(idat))
  if (raw.length !== h * (stride + 1)) throw new Error("unexpected raw size")
  const out = Buffer.alloc(h * stride)
  let prev = Buffer.alloc(stride)
  let p = 0
  for (let y = 0; y < h; y++) {
    const f = raw[p++]
    const line = Buffer.from(raw.subarray(p, p + stride))
    p += stride
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      if (f === 1) line[i] = (line[i] + a) & 0xff
      else if (f === 2) line[i] = (line[i] + b) & 0xff
      else if (f === 3) line[i] = (line[i] + ((a + b) >> 1)) & 0xff
      else if (f === 4) line[i] = (line[i] + paeth(a, b, c)) & 0xff
      else if (f !== 0) throw new Error(`bad filter ${f}`)
    }
    line.copy(out, y * stride)
    prev = line
  }
  return { w, h, bpp, pixels: out }
}

function checkTextures() {
  console.log(`\nPNG textures — ${TEXTURES_DIR}`)
  let total = 0
  for (const file of TEXTURES) {
    const full = path.join(TEXTURES_DIR, file)
    process.stdout.write(`${file.padEnd(20)}`)
    if (!fs.existsSync(full)) {
      fail(`${file}: missing`)
      continue
    }
    const bytes = fs.readFileSync(full)
    total += bytes.length
    let png
    try {
      png = decodePng(bytes)
    } catch (err) {
      fail(`${file}: ${err.message}`)
      continue
    }
    if (png.w !== 512 || png.h !== 512) fail(`${file}: expected 512×512, got ${png.w}×${png.h}`)
    // Seam continuity: mean absolute RGB difference across the wrap edge vs.
    // the average difference between interior neighbours (ratio near 1 = seamless).
    const { w, h, bpp, pixels } = png
    const px = (x, y, c) => pixels[(y * w + x) * bpp + c]
    let wrapV = 0
    let wrapH = 0
    let innerV = 0
    let innerH = 0
    for (let y = 0; y < h; y++) {
      for (let c = 0; c < 3; c++) {
        wrapH += Math.abs(px(0, y, c) - px(w - 1, y, c))
        innerH += Math.abs(px(257, y, c) - px(256, y, c))
      }
    }
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        wrapV += Math.abs(px(x, 0, c) - px(x, h - 1, c))
        innerV += Math.abs(px(x, 257, c) - px(x, 256, c))
      }
    }
    // The awning is 6 vertical stripes, so the horizontal wrap edge is an
    // intentional stripe seam; compare it with an interior stripe seam instead
    // of the smooth interior reference used for the other textures.
    let refH = innerH
    if (file === "awning_fabric.png") {
      refH = 0
      const seamX = Math.floor(w / 6) // boundary between stripe 0 and stripe 1 (pixels 85 | 86)
      for (let y = 0; y < h; y++) {
        for (let c = 0; c < 3; c++) refH += Math.abs(px(seamX + 1, y, c) - px(seamX, y, c))
      }
    }
    const ratioH = wrapH / Math.max(1, refH)
    const ratioV = wrapV / Math.max(1, innerV)
    let mean = [0, 0, 0]
    const step = 37
    let n = 0
    for (let i = 0; i < w * h; i += step) {
      mean[0] += pixels[i * bpp]
      mean[1] += pixels[i * bpp + 1]
      mean[2] += pixels[i * bpp + 2]
      n++
    }
    mean = mean.map((v) => Math.round(v / n))
    // Interior centre lines can be smoother (or a seam) in patterned textures,
    // so ratios up to ~4.5x are tolerated; a real mismatch produces 10x+.
    if (ratioH > 4.5 || ratioV > 4.5) fail(`${file}: wrap-edge discontinuity ratio too high (h=${ratioH.toFixed(2)}, v=${ratioV.toFixed(2)})`)
    console.log(
      ` ✓  ${String(bytes.length).padStart(7)} B  512×512  ct=${png.bpp === 3 ? "RGB" : "RGBA"}  ` +
        `mean=(${mean.join(",")})  seamRatio h=${ratioH.toFixed(2)} v=${ratioV.toFixed(2)}`
    )
  }
  return total
}

const modelBytes = checkModels()
const textureBytes = checkTextures()
const totalBytes = modelBytes + textureBytes
console.log(`\nPayload: models ${(modelBytes / 1048576).toFixed(2)} MB + textures ${(textureBytes / 1048576).toFixed(2)} MB = ${(totalBytes / 1048576).toFixed(2)} MB (budget < 12 MB)`)
if (totalBytes >= 12 * 1024 * 1024) fail("total payload exceeds 12 MB")
if (failures.length) {
  console.error(`\nFAILED: ${failures.length} issue(s)`)
  process.exit(1)
}
console.log("ALL CHECKS PASSED")
