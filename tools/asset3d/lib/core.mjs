/**
 * core.mjs — shared helpers for the Chem-Factory 3D asset generators.
 *
 * Uses ONLY the frontend's installed `three@0.188.0` (no new npm packages).
 * All geometry is authored in metres, Y-up, +Z toward the viewer, with smooth
 * normals and PBR materials (MeshStandardMaterial / MeshPhysicalMaterial).
 */
import * as THREE from "../../../frontend/node_modules/three/build/three.module.js"
import { GLTFExporter } from "../../../frontend/node_modules/three/examples/jsm/exporters/GLTFExporter.js"
import { RoundedBoxGeometry } from "../../../frontend/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { mergeGeometries, mergeVertices, toCreasedNormals } from "../../../frontend/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js"

// GLTFExporter's binary path needs FileReader in Node. This minimal polyfill
// is enough for parseAsync(scene, { binary: true }).
if (typeof globalThis.FileReader === "undefined") {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = buffer
        if (typeof this.onloadend === "function") this.onloadend()
      })
    }
  }
}

export { THREE }

/** Shared palette — warm, tactile, stylized-realistic cozy alchemist workshop. */
export const COLORS = {
  castIron: "#343236",
  castIronDark: "#222024",
  castIronEdge: "#55515a",
  soot: "#151416",
  brass: "#c7964a",
  brassPolished: "#ddb15f",
  brassAged: "#9b753d",
  bronzeDark: "#6e5631",
  copper: "#b86f4a",
  walnut: "#533322",
  walnutDark: "#3a2217",
  walnutLight: "#70492f",
  oak: "#8d603c",
  oakLight: "#aa784b",
  oakDark: "#6c4528",
  stone: "#897f72",
  stoneLight: "#a19686",
  stoneDark: "#5f5850",
  slate: "#66635f",
  ceramicCream: "#e8d5b2",
  ceramicGlaze: "#3f7066",
  ceramicGlazeDark: "#2a504a",
  terracotta: "#bd7448",
  clayLight: "#d6a674",
  cream: "#f1e5cb",
  ivory: "#efe3c8",
  rubber: "#302d29",
  cork: "#b68c5d",
  rope: "#a88a61",
  burlap: "#b89a6a",
  fabricCream: "#f3e7d3",
  fabricTerracotta: "#c97a3d",
  clothTeal: "#315b55",
  clothBurgundy: "#6b2f35",
  leather: "#5b3926",
  glass: "#dff3ee",
  potionLiquid: "#2eac9c",
  potionEmissive: "#168475",
  gasGlow: "#9fe9db",
  gasEmissive: "#6bd3c2",
  brew: "#34a595",
  brewEmissive: "#1c8a7c",
  lanternGlow: "#ffc36a",
  lanternEmissive: "#ff8f2a",
  eyeGlow: "#ffc45c",
  eyeEmissive: "#ff9524",
  keyhole: "#16110d",
  fruitOrange: "#cb7738",
  fruitAmber: "#dda049",
  fruitGreen: "#98a05a",
}

/* -------------------------------------------------------------------------- */
/* Materials                                                                  */
/* -------------------------------------------------------------------------- */

function applyCommon(material, opts = {}) {
  if (opts.emissive !== undefined) {
    material.emissive = new THREE.Color(opts.emissive)
    material.emissiveIntensity = opts.emissiveIntensity ?? 1
  }
  if (opts.transparent) {
    material.transparent = true
    material.opacity = opts.opacity ?? 1
  }
  if (opts.depthWrite !== undefined) material.depthWrite = opts.depthWrite
  if (opts.side === "double") material.side = THREE.DoubleSide
  if (opts.side === "back") material.side = THREE.BackSide
  if (opts.flatShading) material.flatShading = true
  return material
}

/** Named MeshStandardMaterial (glTF metallic-roughness PBR). */
export function pbr(name, color, opts = {}) {
  const material = new THREE.MeshStandardMaterial({
    color,
    metalness: opts.metalness ?? 0,
    roughness: opts.roughness ?? 0.6,
  })
  material.name = name
  return applyCommon(material, opts)
}

/** Named MeshPhysicalMaterial (clearcoat / sheen / physical extras where useful). */
export function physical(name, color, opts = {}) {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    metalness: opts.metalness ?? 0,
    roughness: opts.roughness ?? 0.5,
    clearcoat: opts.clearcoat ?? 0,
    clearcoatRoughness: opts.clearcoatRoughness ?? 0.15,
    sheen: opts.sheen ?? 0,
    sheenRoughness: opts.sheenRoughness ?? 0.6,
    sheenColor: opts.sheenColor ?? 0xffffff,
    transmission: opts.transmission ?? 0,
    thickness: opts.thickness ?? 0,
    ior: opts.ior ?? 1.5,
    specularIntensity: opts.specularIntensity ?? 1,
  })
  material.name = name
  return applyCommon(material, opts)
}

/** Transmissive glass (runtime may override with its own transmission material). */
export function glass(name, color = COLORS.glass, opts = {}) {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0,
    roughness: opts.roughness ?? 0.06,
    transmission: opts.transmission ?? 0.92,
    thickness: opts.thickness ?? 0.012,
    ior: opts.ior ?? 1.46,
    transparent: true,
    opacity: opts.opacity ?? 0.32,
    depthWrite: false,
    side: opts.side === "double" ? THREE.DoubleSide : THREE.FrontSide,
  })
  material.name = name
  if (opts.attenuationColor) {
    material.attenuationColor = new THREE.Color(opts.attenuationColor)
    material.attenuationDistance = opts.attenuationDistance ?? 0.6
  }
  if (opts.emissive) {
    material.emissive = new THREE.Color(opts.emissive)
    material.emissiveIntensity = opts.emissiveIntensity ?? 0.2
  }
  return material
}

export const M = {
  castIron: () => pbr("cast_iron", COLORS.castIron, { metalness: 0.78, roughness: 0.56 }),
  castIronDark: () => pbr("cast_iron_dark", COLORS.castIronDark, { metalness: 0.7, roughness: 0.62 }),
  castIronEdge: () => pbr("cast_iron_edge", COLORS.castIronEdge, { metalness: 0.82, roughness: 0.44 }),
  soot: () => pbr("cauldron_soot", COLORS.soot, { metalness: 0.35, roughness: 0.82 }),
  brass: () => pbr("brass", COLORS.brass, { metalness: 1.0, roughness: 0.3 }),
  brassPolished: () => pbr("brass_polished", COLORS.brassPolished, { metalness: 1.0, roughness: 0.2 }),
  brassAged: () => pbr("brass_aged", COLORS.brassAged, { metalness: 0.95, roughness: 0.42 }),
  bronzeDark: () => pbr("bronze_dark", COLORS.bronzeDark, { metalness: 0.9, roughness: 0.46 }),
  copper: () => pbr("copper", COLORS.copper, { metalness: 0.95, roughness: 0.34 }),
  walnut: () => pbr("walnut", COLORS.walnut, { metalness: 0, roughness: 0.58 }),
  walnutDark: () => pbr("walnut_dark", COLORS.walnutDark, { metalness: 0, roughness: 0.62 }),
  walnutLight: () => pbr("walnut_light", COLORS.walnutLight, { metalness: 0, roughness: 0.56 }),
  oak: () => pbr("oak", COLORS.oak, { metalness: 0, roughness: 0.64 }),
  oakLight: () => pbr("oak_light", COLORS.oakLight, { metalness: 0, roughness: 0.62 }),
  oakDark: () => pbr("oak_dark", COLORS.oakDark, { metalness: 0, roughness: 0.68 }),
  stone: () => pbr("carved_stone", COLORS.stone, { metalness: 0, roughness: 0.84 }),
  stoneLight: () => pbr("carved_stone_light", COLORS.stoneLight, { metalness: 0, roughness: 0.8 }),
  stoneDark: () => pbr("carved_stone_dark", COLORS.stoneDark, { metalness: 0, roughness: 0.88 }),
  ceramicOuter: () => pbr("ceramic_cream_glaze", COLORS.ceramicCream, { metalness: 0, roughness: 0.48 }),
  ceramicInner: () => physical("ceramic_glaze_inner", COLORS.ceramicGlaze, {
    metalness: 0,
    roughness: 0.22,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
  }),
  terracotta: () => pbr("terracotta", COLORS.terracotta, { metalness: 0, roughness: 0.78 }),
  clayLight: () => pbr("clay_light", COLORS.clayLight, { metalness: 0, roughness: 0.74 }),
  ivory: () => pbr("robot_ivory_enamel", COLORS.ivory, { metalness: 0.05, roughness: 0.34 }),
  rubber: () => pbr("robot_rubber", COLORS.rubber, { metalness: 0, roughness: 0.86 }),
  cork: () => pbr("cork", COLORS.cork, { metalness: 0, roughness: 0.92 }),
  rope: () => pbr("rope", COLORS.rope, { metalness: 0, roughness: 0.9 }),
  burlap: () => pbr("burlap", COLORS.burlap, { metalness: 0, roughness: 0.95 }),
  leather: () => pbr("leather", COLORS.leather, { metalness: 0, roughness: 0.72 }),
  fabricCream: () => pbr("awning_cream", COLORS.fabricCream, { metalness: 0, roughness: 0.92, side: "double" }),
  fabricTerracotta: () => pbr("awning_terracotta", COLORS.fabricTerracotta, { metalness: 0, roughness: 0.9, side: "double" }),
  keyhole: () => pbr("lock_keyhole", COLORS.keyhole, { metalness: 0.4, roughness: 0.7 }),
}

/* -------------------------------------------------------------------------- */
/* Scene-graph + geometry helpers                                             */
/* -------------------------------------------------------------------------- */

export function makeGroup(name, parent = null, position = [0, 0, 0]) {
  const node = new THREE.Group()
  node.name = name
  node.position.set(position[0], position[1], position[2])
  if (parent) parent.add(node)
  return node
}

export function makeRoot(name) {
  const root = new THREE.Group()
  root.name = name
  return root
}

/** Adds a mesh to a parent. `name` is optional; required node names are groups/root children. */
export function add(parent, geometry, material, opts = {}) {
  const mesh = new THREE.Mesh(geometry, material)
  if (opts.name) mesh.name = opts.name
  if (opts.position) mesh.position.set(opts.position[0], opts.position[1], opts.position[2])
  if (opts.rotation) mesh.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2])
  if (opts.scale) {
    if (typeof opts.scale === "number") mesh.scale.setScalar(opts.scale)
    else mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2])
  }
  if (opts.order !== undefined) mesh.renderOrder = opts.order
  mesh.castShadow = opts.castShadow ?? true
  mesh.receiveShadow = opts.receiveShadow ?? true
  parent.add(mesh)
  return mesh
}

/** Rounded box: (width X, height Y, depth Z), edge radius, rounding segments. */
export function roundedBox(w, h, d, radius = 0.02, segments = 2) {
  const r = Math.min(radius, w / 2 - 1e-5, h / 2 - 1e-5, d / 2 - 1e-5)
  const geo = new RoundedBoxGeometry(w, h, d, segments, Math.max(r, 1e-5))
  // RoundedBoxGeometry is non-indexed; indexing shared face vertices roughly
  // halves the vertex buffer without changing shading.
  return mergeVertices(geo, 1e-4)
}

/**
 * Smooth lathe from profile points [[radius, y], ...].
 * Profile order: bottom-centre → outward along underside → up the outside →
 * over the rim → down the inside → inside centre. That yields outward normals.
 */
export function lathe(profile, segments = 48, phiStart = 0, phiLength = Math.PI * 2) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)),
    segments,
    phiStart,
    phiLength
  )
}

/** Cylinder along Y with smooth 32-segment sides. */
export function cylinder(radiusTop, radiusBottom, height, segments = 32) {
  return new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments)
}

export function sphere(radius, widthSegments = 32, heightSegments = 20) {
  return new THREE.SphereGeometry(radius, widthSegments, heightSegments)
}

/** Torus in the XY plane (axis Z) unless rotated at the mesh level. */
export function torus(radius, tube, radialSegments = 14, tubularSegments = 48, arc = Math.PI * 2) {
  return new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc)
}

/** Horizontal ring around the Y axis. */
export function ringY(radius, tube, radialSegments = 14, tubularSegments = 48, arc = Math.PI * 2) {
  return new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc).rotateX(Math.PI / 2)
}

export function capsule(radius, length, capSegments = 8, radialSegments = 24) {
  return new THREE.CapsuleGeometry(radius, length, capSegments, radialSegments)
}

/** Tube through a list of [x, y, z] control points. */
export function tube(points, radius, tubularSegments = 48, radialSegments = 10, closed = false, curveType = "centripetal") {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, curveType)
  return new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, closed)
}

/** Rounded, tapered peg / rivet head (sphere cap) cheaply via sphere. */
export function rivet(parent, material, position, radius = 0.015, normal = [0, 0, 1]) {
  const mesh = add(parent, sphere(radius, 16, 10), material, { position })
  // Slightly squash along the surface normal so it reads as a domed rivet.
  const n = new THREE.Vector3(...normal).normalize()
  if (Math.abs(n.y) > 0.99) mesh.scale.set(1, 0.55, 1)
  else if (Math.abs(n.x) > 0.99) mesh.scale.set(0.55, 1, 1)
  else mesh.scale.set(1, 1, 0.55)
  return mesh
}

/** Ball/knob finial. */
export function finial(parent, material, position, radius, scale = [1, 1, 1]) {
  return add(parent, sphere(radius, 24, 16), material, { position, scale })
}

/** Bent 2D or 3D ribbon/grid surface for fabric. fn(u, v, target) sets position. */
export function parametricSurface(uSegments, vSegments, fn, uvScale = [1, 1]) {
  const positions = []
  const uvs = []
  const indices = []
  const p = new THREE.Vector3()
  for (let j = 0; j <= vSegments; j++) {
    const v = j / vSegments
    for (let i = 0; i <= uSegments; i++) {
      const u = i / uSegments
      fn(u, v, p)
      positions.push(p.x, p.y, p.z)
      uvs.push(u * uvScale[0], v * uvScale[1])
    }
  }
  for (let j = 0; j < vSegments; j++) {
    for (let i = 0; i < uSegments; i++) {
      const a = j * (uSegments + 1) + i
      const b = a + 1
      const c = a + (uSegments + 1)
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Merge compatible geometries into one mesh (all indexed, or all non-indexed). */
export function mergeGeos(geometries) {
  const allIndexed = geometries.every((g) => g.index !== null)
  const prepared = allIndexed ? geometries : geometries.map((g) => (g.index ? g.toNonIndexed() : g))
  const merged = mergeGeometries(prepared, false)
  if (!merged) throw new Error("mergeGeos: geometries have incompatible attributes")
  return merged
}

/** Creased smooth normals for extruded pieces (smooth arcs, crisp bevels). */
export function creasedNormals(geometry, creaseAngle = Math.PI / 3) {
  const result = toCreasedNormals(geometry, creaseAngle)
  result.computeBoundingBox()
  result.computeBoundingSphere()
  return result
}

/** Index duplicated non-indexed vertices and normalize normals (smaller GLB, no exporter warnings). */
export function dedupeVertices(geometry, tolerance = 1e-4) {
  const indexed = mergeVertices(geometry, tolerance)
  indexed.normalizeNormals()
  // ExtrudeGeometry can emit a few degenerate cap triangles with zero-length
  // normals; give those vertices a harmless fallback so the exporter does not
  // have to re-normalize the whole attribute.
  const n = indexed.getAttribute("normal")
  for (let i = 0; i < n.count; i++) {
    const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i))
    if (!(len > 1e-6)) n.setXYZ(i, 0, 1, 0)
  }
  n.needsUpdate = true
  indexed.computeBoundingBox()
  indexed.computeBoundingSphere()
  return indexed
}

/** Clone + transform a geometry (position/rot/scale) before using it in a mesh. */
export function xform(geometry, { position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale)
  )
  return geometry.clone().applyMatrix4(m)
}

/* -------------------------------------------------------------------------- */
/* Bounds + GLB export                                                        */
/* -------------------------------------------------------------------------- */

export function boundsOf(root) {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const round = (v) => Math.round(v * 10000) / 10000
  return {
    min: box.min.toArray().map(round),
    max: box.max.toArray().map(round),
    size: size.toArray().map(round),
    center: center.toArray().map(round),
  }
}

/** Parse the JSON chunk of a GLB buffer (no external deps). */
export function readGlbJson(buffer) {
  const bytes = Buffer.from(buffer)
  if (bytes.toString("ascii", 0, 4) !== "glTF") throw new Error("missing glTF magic")
  const version = bytes.readUInt32LE(4)
  const totalLength = bytes.readUInt32LE(8)
  const jsonLength = bytes.readUInt32LE(12)
  const jsonType = bytes.readUInt32LE(16)
  if (jsonType !== 0x4e4f534a) throw new Error("first chunk is not JSON")
  const json = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength))
  return { version, totalLength, json }
}

/**
 * Exports a root object as a binary glTF 2.0 file and verifies its header.
 * Returns { fileName, bytes, nodes, materials, bounds }.
 */
export async function exportGLB(root, fileName, outDir, fs, path) {
  root.updateMatrixWorld(true)
  const bounds = boundsOf(root)
  const scene = new THREE.Scene()
  scene.name = root.name
  scene.add(root)
  scene.updateMatrixWorld(true)

  const exporter = new GLTFExporter()
  const arrayBuffer = await exporter.parseAsync(scene, {
    binary: true,
    trs: true,
    onlyVisible: true,
  })
  const buffer = Buffer.from(arrayBuffer)
  const { version, totalLength, json } = readGlbJson(buffer)
  if (version !== 2) throw new Error(`${fileName}: expected glTF 2, got ${version}`)
  if (totalLength !== buffer.length) throw new Error(`${fileName}: GLB length header mismatch`)

  fs.mkdirSync(outDir, { recursive: true })
  const fullPath = path.join(outDir, fileName)
  fs.writeFileSync(fullPath, buffer)

  const nodeNames = (json.nodes ?? []).map((n) => n.name).filter(Boolean)
  const materialNames = (json.materials ?? []).map((m) => m.name).filter(Boolean)
  return {
    fileName,
    fullPath,
    bytes: buffer.length,
    nodes: nodeNames,
    rootNodes: (json.scenes?.[json.scene ?? 0]?.nodes ?? []).map((i) => json.nodes[i]?.name),
    materials: materialNames,
    meshes: (json.meshes ?? []).length,
    extensionsUsed: json.extensionsUsed ?? [],
    bounds,
  }
}
