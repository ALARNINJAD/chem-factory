# Chem-Factory — v2 3D art kit (stylized-realistic cozy alchemist workshop)

True 3D glTF 2.0 binary models + smooth, seamless 512×512 PBR base-colour textures for the
v2 hub. No pixel art, no sprites, no billboards. Assets live under the MinIO key prefix
`game/v2/`:

```
game/v2/
├── README.md
├── models/    12 × *.glb   (6.56 MB total, no embedded textures)
└── textures/   8 × *.png   (1.02 MB total, 512×512 RGB8)
```

Runtime URLs follow `${ASSET_BASE}/game/v2/models/<file>.glb` and
`${ASSET_BASE}/game/v2/textures/<file>.png` and load with `GLTFLoader` / `TextureLoader`.

## Conventions

- **Units / axes:** metres, right-handed, Y-up, **+Z toward the viewer** (front of a model).
- **Format:** glTF 2.0 binary (`.glb`), header version 2, single embedded BIN buffer, no images or
  textures embedded. Materials are PBR `metallic-roughness` (`MeshStandardMaterial` /
  `MeshPhysicalMaterial`), exported with `trs: true` so pivots and translations are readable.
- **Origins:** floor/base centre unless noted. `coin.glb` is centred on its origin; `lantern.glb`
  is origin-at-top-hook; `shelf_bay.glb` is origin-at-bay-centre.
- **Names:** required node names below are guaranteed by `generate_all.mjs` and re-checked by
  `verify_assets.mjs`. Single-part props (`pedestal`, `bowl`, `coin`, `crate`) are the root node
  itself. Other models have a named root plus the required child nodes. Unnamed leaf nodes are
  individual sub-meshes.
- **Extensions used:** `KHR_materials_emissive_strength` (emissive brewing/liquid/gas/eyes/lantern),
  `KHR_materials_transmission` + `KHR_materials_volume` + `KHR_materials_ior` (default glass),
  `KHR_materials_clearcoat` (bowl inner glaze). All are supported by three.js `GLTFLoader` and may
  of course be replaced at runtime.

## Quick start — re-running the generators

Generators live in `tools/asset3d/` at the repo root and use only Node 26 + the frontend's
existing `three@0.188.0` (models) and the Python standard library (textures). No new npm or pip
dependencies.

```bash
# from the repo root — regenerate all 12 GLBs (≈0.5 s)
node tools/asset3d/generate_all.mjs

# optional subset / alternate output directory
node tools/asset3d/generate_all.mjs --only cauldron,chest
node tools/asset3d/generate_all.mjs --out /tmp/models

# regenerate all 8 textures (≈13 s pure Python; writes PNGs with adaptive filters)
python3 tools/asset3d/generate_textures.py

# optional subset / alternate output directory
python3 tools/asset3d/generate_textures.py --only wood_floor,stone_hearth
python3 tools/asset3d/generate_textures.py --out /tmp/textures

# verify every GLB/PNG, names, pivots, dimensions, seams and payload budget
node tools/asset3d/verify_assets.mjs
```

Generator layout:

| File | Purpose |
|---|---|
| `tools/asset3d/generate_all.mjs` | model entry point; exports all 12 GLBs into `assets/game/v2/models/` and asserts the shelf layout still matches `frontend/src/lib/container.ts` |
| `tools/asset3d/lib/core.mjs` | shared palette, PBR material factories, rounded-box/lathe/tube/surface helpers, GLB export/parse |
| `tools/asset3d/models/cauldron.mjs` | `cauldron.glb` |
| `tools/asset3d/models/pedestal.mjs` | `pedestal.glb` |
| `tools/asset3d/models/shelf_bay.mjs` | `shelf_bay.glb` (layout constants + `groovePosition`) |
| `tools/asset3d/models/market_stall.mjs` | `market_stall.glb` (posts, cart, counter, props, sagging striped awning) |
| `tools/asset3d/models/chest.mjs` | `chest.glb` (hollow base + hinged arch lid) |
| `tools/asset3d/models/robot.mjs` | `robot.glb` |
| `tools/asset3d/models/containers.mjs` | `bowl.glb`, `liquid_bottle.glb`, `gas_bottle.glb`, `coin.glb` |
| `tools/asset3d/models/props.mjs` | `crate.glb`, `lantern.glb` |
| `tools/asset3d/generate_textures.py` | texture entry point (pure stdlib PNG writer + periodic noise fields) |
| `tools/asset3d/verify_assets.mjs` | independent GLB/PNG validator + payload check |

`generate_all.mjs` reads/validates the following constants against
`frontend/src/lib/container.ts` before exporting and fails loudly if they drift:
`SHELF_BAY_SIZE` (2.4 × 1.8), `SHELF_GRID_COLS=5`, `SHELF_GRID_ROWS=2`, `SHELF_GROOVE_GRID`
(`pitchX 0.45`, `pitchY 0.62`, `centerX 0`, `centerY 0`), `CONTAINER_BASE_SIZE=0.42`.

---

## Models (`assets/game/v2/models/`)

| File | Size (bytes) | Bounds X×Y×Z (m) | Origin | Required nodes (exact) |
|---|---:|---|---|---|
| `cauldron.glb` | 688,836 | 1.320 × 1.149 × 1.256 | floor centre | `cauldron_body`, `brew` |
| `pedestal.glb` | 775,376 | 1.350 × 0.620 × 1.350 | floor centre | `pedestal` (root) |
| `shelf_bay.glb` | 510,704 | 2.400 × 1.800 × 0.520 | bay centre | `shelf_frame`, `shelf_boards`, `shelf_back` |
| `market_stall.glb` | 1,670,016 | 2.800 × 2.495 × 1.826 | floor centre | `stall_base`, `stall_counter`, `stall_awning` |
| `chest.glb` | 978,172 | 1.300 × 0.810 × 0.850 | floor centre | `chest_base`, `chest_lid` |
| `robot.glb` | 768,876 | 0.541 × 0.481 × 0.362 | floor centre | `robot_body`, `robot_head`, `robot_eyes`, `robot_arms` |
| `bowl.glb` | 123,156 | 0.420 × 0.200 × 0.420 | base centre | `bowl` (root) |
| `liquid_bottle.glb` | 140,348 | 0.260 × 0.420 × 0.260 | base centre | `glass`, `liquid_inner`, `cork` |
| `gas_bottle.glb` | 280,160 | 0.220 × 0.400 × 0.231 | base centre | `glass`, `gas_inner`, `cork` |
| `coin.glb` | 147,700 | 0.200 × 0.030 × 0.200 | centre | `coin` (root) |
| `crate.glb` | 494,548 | 0.450 × 0.450 × 0.450 | base centre | `crate` (root) |
| `lantern.glb` | 300,988 | 0.348 × 0.400 × 0.348 | top hook | `lantern_body`, `lantern_glass` |

All exports are smooth-normal geometry (lathes, spheres/capsules, tori, tubes, rounded boxes;
lathe/ring bodies 40–56 radial segments) with named PBR materials.

### 1. `cauldron.glb` — cast-iron cauldron

- **Root:** `cauldron`. **Children:** `cauldron_body` (group), `brew` (direct mesh).
- **Dimensions:** body outer Ø **1.25** (max radius 0.625, belly y ≈ 0.65), rolled rim Ø 1.074,
  total height **1.149** (rim top 1.15), depth 1.256. Three legs touch the floor; two side ring
  handles on ±X lugs widen the overall span to **1.320**.
- **`cauldron_body`:** lathed hollow pot (inner wall + bottom), rolled torus rim, forged shoulder
  band with 12 aged-brass rivets, lower belly band, two forged side ring handles on lugs with brass
  pins, three short tilted legs (`leg_1/2/3` + `leg_1_pivot/2_pivot/3_pivot`; feet at y = 0).
- **`brew`:** single cylinder mesh, local translation **[0, 0.95, 0]**, radius **0.42**, height
  0.018 (top at y = 0.959). Material `brew_surface` (base `#34a595`, emissive `#1c8a7c`, roughness
  0.16, `KHR_materials_emissive_strength`). Runtime can recolour/emissive it directly:
  ```js
  const brew = gltf.scene.getObjectByName('brew')
  brew.material.color.set('#4aa3ff')
  brew.material.emissive.set('#2c6fd6')
  brew.material.emissiveIntensity = 1.4
  ```
  The inner wall clears the disc by ≈ 3–4 cm, so raising/lowering `brew.position.y` inside
  ≈ 0.90–1.02 is safe.
- **Materials:** `cast_iron`, `cast_iron_edge`, `cast_iron_dark`, `brass_aged`, `brew_surface`.

### 2. `pedestal.glb` — carved stone & brass pedestal

- **Root node:** `pedestal` (the root itself is the required node). Extra named groups
  `medallion_1..4` (front/right/back/left rosettes).
- **Dimensions:** Ø **1.35** at the base plinth and top slab, height **0.620**, flat top face at
  **y = 0.62**. Origin floor centre.
- **Design:** dark stone stepped base, slightly swollen main drum with 16 carved lighter flutes,
  four brass rosette medallions, polished studs, brass collar bands at y = 0.086 and y = 0.50, and
  a bullnose top slab. The top face is a flat disc of radius 0.64 at y = 0.62.
- **Runtime use:** place a cauldron (or any mixer model) at local `[0, 0.62, 0]` on top.
- **Materials:** `carved_stone_dark`, `carved_stone`, `carved_stone_light`, `brass`,
  `brass_polished`.

### 3. `shelf_bay.glb` — walnut shelf bay (runtime groove layout matched)

- **Root:** `shelf_bay`. **Children:** `shelf_frame` (posts, capitals/plinths, pilasters, crown/top
  trim, brass crest), `shelf_back` (backing + 8 vertical walnut planks), `shelf_boards` (3 shelves,
  bullnose lips, brass edge strips, four carved corbel brackets). Extra groups: `post_left/right`,
  `shelf_level` ×3, `shelf_bracket` ×4.
- **Bounds:** x **−1.20 … +1.20** (2.4 wide), y **−0.90 … +0.90** (1.8 high), z **−0.52 … 0.00**
  (0.52 deep). Origin = bay centre on the bay plane; **all structure is at z ≤ 0**; +Z is toward
  the viewer/room.
- **Layout match:** mirrors `src/lib/container.ts`:
  `SHELF_BAY_SIZE = 2.4 × 1.8`, grid 5 cols × 2 rows, `pitchX = 0.45`, `pitchY = 0.62`,
  centre `(0, 0)`, `CONTAINER_BASE_SIZE = 0.42`. Bay-local groove centres
  `groovePosition(indexInSection)`:

  | Slot in bay | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
  |---|---|---|---|---|---|---|---|---|---|---|
  | x | −0.90 | −0.45 | 0.00 | 0.45 | 0.90 | −0.90 | −0.45 | 0.00 | 0.45 | 0.90 |
  | y | +0.31 | +0.31 | +0.31 | +0.31 | +0.31 | −0.31 | −0.31 | −0.31 | −0.31 | −0.31 |

- **Shelf surface heights:** top-row shelf top = **y = +0.10**; bottom-row shelf top =
  **y = −0.52**; decorative base board top = **y = −0.82**. These equal
  `grooveY − CONTAINER_BASE_SIZE / 2`, so a 3D container whose origin is its base centre sits
  flush on the board when placed at:
  ```js
  const g = groovePosition(indexInSection) // { x, y }
  container.position.set(g.x, g.y - 0.21, 0.04) // 0.04 typical; 0.02–0.05 works
  // optional small yaw for life: container.rotation.y = ±0.2
  ```
  At `z = 0.04` containers occupy the requested z ≈ 0.02–0.25 band (the widest bowl at Ø 0.42
  reaches z = +0.25); bottles (Ø 0.26 / 0.22) occupy roughly z −0.09 … +0.17. The board tops
  start at z = 0 and extend back to z = −0.42; the showcase render in review used this exact
  formula with `liquid_bottle`, `gas_bottle` and `bowl` (base at `groove.y − 0.21`, `z = 0.06`) and
  all ten sat vertically on the boards.
- **Runtime material notes:** no required overrides. Optional: supply `wood_walnut.png` (and/or
  `brass_brushed.png`) as `map` on the `walnut*` / `oak` / `brass*` materials; the meshes carry
  standard glTF UVs (rounded boxes use 0–1 per face, so set per-material repeat/tiling to taste).
- **Materials:** `walnut`, `walnut_dark`, `walnut_light`, `oak`, `brass_aged`, `brass_polished`.

### 4. `market_stall.glb` — wooden market stall / cart

- **Root:** `market_stall`. **Required children:** `stall_base`, `stall_counter`, `stall_awning`.
  Extra child: `stall_props` (sack, fruit crate, brass balance scale, loose fruit).
- **Bounds:** **2.800 wide × 2.495 high × 1.826 deep**; origin at floor centre, customer side is
  +Z. Posts at x = ±1.30, z = ±0.78; canopy overhangs to x = ±1.40, z = ±0.90 (+ valance folds to
  ±0.913).
- **`stall_base`:** four corner posts with plinth feet and aged-brass collars, cart chassis deck
  and rails, top header frame, iron axle, and two spoked wooden wheels (`wheel_left`,
  `wheel_right`, centres `[±0.93, 0.30, 0.79]`, outer Ø ≈ 0.59, brass tyres/hub caps). Wheels are
  separate groups pivoted at their centres (spin about local **Z**).
- **`stall_counter`:** main walnut carcass, toe kick, top/bottom rails, outer/inner stiles, three
  raised-and-recessed oak/walnut panels, round brass knobs, brass alchemist crest (`counter_crest`),
  thick rounded oak countertop (top **y = 1.085**, x ±1.24, z ±0.72), brass front edge strip and
  corner guards.
- **`stall_props`:** lathed burlap sack with rope tie at left; open fruit crate with five round
  fruits at centre-left; two loose fruits; brass balance scale at right (`brass_scale` → tilted
  `scale_beam` with two `scale_pan` groups, suspension rods and stacked weights).
- **`stall_awning`:** 12 separate fabric stripes across X (6 cream + 6 terracotta), each a
  4×16 smooth grid following the sagged canopy:
  - **awning_cream** `#f3e7d3`, **awning_terracotta** `#c97a3d` (exact base colours, double-sided,
    roughness 0.92 / 0.90).
  - Ridge along X, pitched to front/back edges; ridge droops 4.5 cm at the centre between posts,
    plus a shallow mid-slope sag, edge height ≈ 2.01–2.03, ridge height ≈ 2.45–2.495.
  - Scalloped valances (12 stripes front + 12 back) hanging ~0.10–0.145 below the canopy edges,
    and a subtle fabric fold ripple.
  - Wood ridge beam, eave bars, four sloping rafters and brass eave finials, all positioned
    **below** the fabric so nothing pokes through the canopy top.
- **Runtime overrides:** optional. If you prefer the striped texture map elsewhere, the canopy
  geometry already carries the two built-in fabric materials; `awning_fabric.png` matches the
  same colours and 6-stripe rhythm for flat awnings/backdrops. The only emissive is none; all
  materials are core glTF metallic-roughness.
- **Materials (16):** `walnut_dark`, `walnut`, `walnut_light`, `oak`, `oak_light`, `oak_dark`,
  `brass`, `brass_aged`, `brass_polished`, `cast_iron_dark`, `burlap`, `rope`, `fruit_orange`,
  `fruit_amber`, `fruit_green`, `awning_cream`, `awning_terracotta`.

### 5. `chest.glb` — hinged treasure chest

- **Root:** `chest`. **Children:** `chest_base` (group), `chest_lid` (group, **pivot at hinge**).
- **Closed bounds:** **1.300 wide × 0.810 high × 0.850 deep** including brass hardware. The
  wooden body itself is 1.30 × 0.80 × 0.80 (x ±0.65, z ±0.40, y 0…0.50 base + 0.50…0.795 lid);
  brass lid straps, lip, hasp and hinge barrels add ≈ 0.015 height and ≈ 0.05 depth.
- **`chest_base`:** hollow walnut plank box — bottom floor at y = 0.035 (top 0.07), burgundy cloth
  lining top **y ≈ 0.083**, usable cavity ≈ **1.15 wide × 0.65 deep × 0.41 high** (rim opening
  x ±0.575, z ±0.325), rim trim top at **y = 0.50**, front/back/side plank walls, aged-brass straps
  and rivets, brass corner blocks, oval brass lock plate with dark keyhole, hinge mounting plates.
- **`chest_lid`:** barrel-arch lid (outer wood half-depth 0.40, height 0.285, shell thickness
  ≈ 0.058, smooth creased normals), three brass arch straps with rivets, brass front lip and corner
  caps, central lock hasp, two hinge barrels (`x = ±0.42`) centered on the hinge axis.
  - **Hinge pivot in chest-local coordinates:** **(0, 0.50, −0.40)** — this is exactly the
    `chest_lid` node translation.
  - **Hinge axis:** local **+X** (the rotation axis is the X axis through the pivot; lid children
    are authored in hinge-local space with +Z toward the front lip and +Y up).
  - **Opening direction:** rotate `chest_lid` around local X by a **NEGATIVE** angle:
    ```js
    lid.rotation.x = -1.75 // ≈ -100°, open; 0 = closed; about -1.85 ≈ -106° is a nice max
    ```
    With a back-edge hinge, the right-hand rule about +X moves the front lip (+Z) **down** for a
    positive angle, so positive values would swing the lid through the chest. Negative values lift
    the front lip up and back over the hinge (verified in review at −1.75 rad).
- **Runtime material notes:** `chest_lid` is the only moving part; interior floor can receive
  dynamic coins. No required material overrides.
- **Materials:** `walnut`, `walnut_dark`, `walnut_light`, `brass`, `brass_aged`, `brass_polished`,
  `lock_keyhole`, `chest_lining_burgundy`.

### 6. `robot.glb` — ivory & brass helper robot

- **Root:** `robot`. Faces **+Z**; origin floor centre. **Height 0.4805** (floor → antenna ball
  tip), width 0.541 across stubby arms, depth 0.362 (chest dial → wind-up key).
- **`robot_body` (group):** rounded rubber wheel base (Ø 0.232, brass belt and brass hub caps;
  bottom y = 0), egg-shaped ivory torso (`robot_ivory_enamel`), brass waist belt, chest dial with
  warm emissive face (`robot_dial_glow`), needle and stud, three rivets, back wind-up key, brass
  neck collar (neck pivot y = 0.34).
- **`robot_head` (group):** **pivot translation [0, 0.34, 0]**. Contains the squashed ivory head
  shell (top ≈ 0.452 world), brass visor frame + dark glass visor, brass smile, brass ear caps,
  forehead stud, and the antenna (base + stem + glowing ball tip at world y = 0.4805).
- **`robot_eyes` (group):** **child of `robot_head`** (so eyes follow head turns). Contains two
  flattened-sphere eye meshes sharing material **`robot_eye_emissive`** (base `#ffc45c`, emissive
  `#ff9524`, emissiveIntensity 3.0, `KHR_materials_emissive_strength`). The antenna ball shares
  this material. Override eyes with:
  ```js
  const eyes = gltf.scene.getObjectByName('robot_eyes')
  // both eye meshes share one material instance, so editing it once is enough:
  const eyeMat = eyes.children[0].material // material name: robot_eye_emissive
  eyeMat.emissive.set('#7fe9d8')
  eyeMat.emissiveIntensity = 2.6
  ```
- **`robot_arms` (group):** group at origin with `robot_arm_left` / `robot_arm_right` pivoted at
  their shoulders `[∓0.142, 0.262, 0]` (default rotation z = ∓0.55). Each holds a brass shoulder
  ball, ivory capsule arm, brass cuff and mitten-hand ball. Rotate arm groups around local Z
  (and/or X) to wave.
- **Animate:** turn head around local Y at `[0, 0.34, 0]`; nod around local X; spin base/body
  around Y (keeping `robot_eyes` under `robot_head`).
- **Materials (9):** `robot_rubber`, `robot_ivory_enamel`, `robot_visor`, `robot_dark_metal`,
  `robot_dial_glow`, `robot_eye_emissive`, `brass`, `brass_aged`, `brass_polished`.

### 7. `bowl.glb` — glazed ceramic bowl (solid container)

- **Root node:** `bowl` (root itself). Origin base centre, foot ring at y ≈ 0.
- **Dimensions:** Ø **0.42** (max radius 0.21), height **0.20** (rim top).
- **Design:** terracotta unglazed foot ring (`terracotta`), cream stoneware outer wall with two
  throwing/brass accent rings (`ceramic_cream_glaze`, `brass`), glossy moss-teal glazed inner basin
  (`ceramic_glaze_inner`, clearcoat 0.8 via `KHR_materials_clearcoat`), inner floor at y ≈ 0.056.
- **Runtime overrides:** optional — tint/replace `ceramic_cream_glaze` / `ceramic_glaze_inner` for
  material-type or rarity looks. Materials: `ceramic_cream_glaze`, `ceramic_glaze_inner`,
  `terracotta`, `brass`.

### 8. `liquid_bottle.glb` — glass bulb flask with potion

- **Root:** `liquid_bottle`. **Children (all direct, single-mesh nodes):** `glass`,
  `liquid_inner`, `cork`. Origin base centre.
- **Dimensions:** max Ø **0.26** (radius 0.13 at bulb y ≈ 0.11), total height **0.42**. Flat
  resting foot at y = 0; glass lip top ≈ 0.374; cork top = 0.420. Flask bulb outer radius 0.13,
  neck radius 0.038, rolled lip radius 0.052.
- **`glass`:** merged lathe outer+inner shell + lip torus, material `flask_glass` (default:
  MeshPhysical transmission 0.94, roughness 0.05, thickness 0.014, ior 1.46, base alpha 0.30,
  `KHR_materials_transmission/volume/ior`, BLEND). Replace material at runtime for the hub's glass:
  ```js
  const glassMesh = gltf.scene.getObjectByName('glass')
  glassMesh.material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, transmission: 1.0, roughness: 0.06, metalness: 0, ior: 1.45,
    thickness: 0.02, transparent: true, opacity: 0.35, depthWrite: false,
  })
  glassMesh.renderOrder = 2
  ```
- **`liquid_inner`:** single lathe volume with flat surface, material `potion_liquid` (base
  `#2eac9c`, emissive `#168475`, emissiveIntensity 0.65, roughness 0.12, BLEND, opacity 0.9).
  Volume spans **y 0.019 … 0.222**, surface radius ≈ 0.085 at **y = 0.222** — 53 % of total height
  and ≈ 60 % of the bulb's volume (lower ~60 % fill). Clearance to the inner glass wall ≈ 4–7 mm.
  Override `liquid_inner.material.color` / `.emissive` / `.emissiveIntensity` / `.opacity`.
- **`cork`:** tapered lathe cork stopper from y = 0.326 (inside neck) to y = 0.420, material
  `cork` (roughness 0.92).
- **Materials:** `flask_glass`, `potion_liquid`, `cork`.

### 9. `gas_bottle.glb` — apothecary jar with inner gas swirl

- **Root:** `gas_bottle`. **Children:** `glass` (single mesh), `gas_inner` (group), `cork` (single
  mesh), plus extra `label` (group: leather neck cord + hanging brass oval plaque with dark inset
  and brass diamond emblem — no text).
- **Dimensions:** glass body Ø **0.22** (radius 0.11), total height **0.400** (cork top exactly
  0.400; glass lip top ≈ 0.345; rounded shoulders). The front label protrudes to z = +0.121, so
  overall bounds are 0.220 × 0.400 × 0.231. Distinct silhouette from the liquid flask: wide
  cylindrical apothecary jar, broad cork, rolled lip, hanging label.
- **`glass`:** merged lathe outer+inner shell + lip torus, material `apothecary_glass` (default
  physical transmission 0.9, roughness 0.07, thickness 0.012, ior 1.46, alpha 0.34, slight mint
  attenuation, BLEND). Override with the same transmission material recipe as `liquid_bottle`.
- **`gas_inner` (group, optional):** contains (1) inner gas volume lathe (y 0.02…0.29,
  material **`gas_volume`**: base `#9fe9db`, emissive `#6bd3c2` ×0.45, transparent 0.14,
  depthWrite false, `KHR_materials_emissive_strength`), (2) a 2.25-turn helical swirl tube
  (`gas_swirl`: same base/emissive, opacity 0.55, roughness 0.3) and (3) three small bubble
  spheres sharing `gas_swirl`. Hide the whole group to drop the effect, or traverse to recolour:
  ```js
  const gas = gltf.scene.getObjectByName('gas_inner')
  gas.traverse(o => { if (o.isMesh) { o.material.color.set('#ffd27a'); o.material.emissive.set('#ff9a2e'); o.material.emissiveIntensity = 1.2 } })
  ```
  (Traverse both children because `gas_volume` and `gas_swirl` are separate materials. If only
  `gas_swirl` is visible, both still work; `gas_inner.visible = false` hides everything.)
- **`cork`:** wide tapered cork from y = 0.294 inside the neck to top y = 0.400 (radius 0.056).
- **`label`:** leather cord around the neck (y = 0.303) with two straps down to the oval brass
  plaque at y = 0.132, z ≈ 0.108–0.121. Optional decorative node; leave or hide.
- **Materials (8):** `apothecary_glass`, `gas_volume`, `gas_swirl`, `cork`, `leather`, `brass`,
  `brass_polished`, `label_dark_plate`.

### 10. `coin.glb` — embossed brass/gold coin

- **Root node:** `coin` (root itself). **Centred at origin** (lying flat, axis **Y**), y range
  **−0.015 … +0.015**, radius **0.10**, diameter **0.20**, height **0.03**.
- **Design:** lathed beveled/dished profile with raised rim (top/bottom at ±0.015) and recessed
  faces (±0.011); both faces carry a raised ring (R 0.048), an eight-point compass-star relief and
  a centre stud. Smooth profile, 48 radial segments.
- **Runtime use:** for coin physics keep origin at centre and spawn at `floorY + 0.015` (or stack
  with 0.03 pitch) unless you re-centre the pivot. Resting on a countertop at y = 1.085 → coin
  centre y = 1.10.
- **Materials:** `coin_gold` (base `#d6a64b`, metalness 1.0, roughness 0.27), `coin_gold_emboss`
  (`#e7bd6c`, metalness 1.0, roughness 0.20).

### 11. `crate.glb` — slatted wooden crate

- **Root node:** `crate` (root itself). Origin base centre. Bounds **x ±0.225, y 0…0.45,
  z ±0.225** (exact 0.45 m cube).
- **Design:** two dark walnut base runners, four bottom deck slats, four corner posts, four rows
  of horizontal slats on all four faces (alternating oak/oak-light) with low-profile brass nail
  heads, a dark inner bottom, and 8 aged-brass corner caps (top caps reach y = 0.45; bottom caps
  y 0.03–0.09). Open top; inner clear width ≈ 0.35 × 0.35, floor top ≈ y 0.067, wall top ≈ 0.418.
- **Runtime use:** fill with bottles/bowls/fruit at y ≈ 0.067 or stack/scale as decor. No required
  material overrides.
- **Materials:** `oak`, `oak_light`, `oak_dark`, `walnut_dark`, `brass_aged`, `brass_polished`.

### 12. `lantern.glb` — hanging brass lantern

- **Root:** `lantern`. **Children:** `lantern_body` (group: hook ring, eyelet, finial, pagoda roof,
  collars, 4 curved cage ribs, flared bottom cup + rings), `lantern_glass` (**direct single mesh**,
  warm emissive globe).
- **Dimensions/origin:** origin at the **top of the hanging ring**, hanging downward: **y = 0 at
  ring top, lowest finial tip y = −0.400** (height 0.400). Max radius 0.174 at the roof eave →
  Ø 0.348. Glass globe spans y ≈ −0.155 … −0.318, radius 0.104.
- **`lantern_glass`:** material `lantern_glass_glow` (base `#ffc36a`, emissive `#ff8f2a`,
  emissiveIntensity 2.3, roughness 0.16, transparent 0.88, `KHR_materials_emissive_strength`).
  Override directly:
  ```js
  const glass = gltf.scene.getObjectByName('lantern_glass')
  glass.material.emissiveIntensity = 2.6 // flicker between ~2.0 and 3.2
  // optional: add a warm PointLight at the lantern-local position [0, -0.24, 0]
  ```
- **Attach:** hang at the hook/cable point with the model origin; no offset needed. If the hub uses
  a chain, it should end at the origin. Top ring is in the XY plane (facing the viewer), eyelet
  link in YZ, so it reads as a ring + hook from the front.
- **Materials:** `lantern_brass`, `lantern_brass_aged`, `lantern_brass_polished`,
  `lantern_glass_glow`.

### Runtime override summary

| Model | Node | Type | Default material | Intended override |
|---|---|---|---|---|
| `cauldron` | `brew` | Mesh | `brew_surface` | recolour / emissive / intensity for brew state |
| `liquid_bottle` | `glass` | Mesh | `flask_glass` | hub glass transmission material |
| `liquid_bottle` | `liquid_inner` | Mesh | `potion_liquid` | colour, emissive, intensity, opacity |
| `gas_bottle` | `glass` | Mesh | `apothecary_glass` | hub glass transmission material |
| `gas_bottle` | `gas_inner` | Group | `gas_volume`, `gas_swirl` | traverse and recolour / emissive; hide group to disable |
| `robot` | `robot_eyes` | Group (child of `robot_head`) | `robot_eye_emissive` (shared with antenna tip) | override via group traversal or edit shared material |
| `lantern` | `lantern_glass` | Mesh | `lantern_glass_glow` | emissive colour / intensity / flicker |
| `chest` | `chest_lid` | Group (pivot at hinge) | n/a | `rotation.x` from `0` (closed) to about `-1.85` (open) |
| `market_stall` | `wheel_left`, `wheel_right` | Group | n/a | optional spin about local Z |
| `robot` | `robot_head`, `robot_arm_left/right` | Group | n/a | optional head turn / nod and arm wave |

---

## Textures (`assets/game/v2/textures/`)

All eight textures are **512 × 512, 8-bit RGB PNG**, built from continuous periodic value-noise
fields / continuous-coordinate patterns (no pixel-art dithering), independently validated by
`verify_assets.mjs` (CRCs, IHDR, inflate, wrap-edge continuity). Use `colorSpace = SRGBColorSpace`
when binding them as `map`; they are base-colour/albedo maps (no normal/roughness PNGs were
requested; PBR metalness/roughness values live on the GLB materials and recommended values are
noted below). No alpha channel; wrap mode should be repeat (`RepeatWrapping`) on both axes.

| File | Size (bytes) | Mean RGB | What it is | Intended use / repeat | PBR partner values |
|---|---:|---|---|---|---|
| `wood_floor.png` | 121,330 | 167,120,78 | Warm oak floor planks, **5 seamless rows** (`row_h = 102.4 px`), 2–3 planks per row with staggered wrapping butt joints, 4 soft knots, smooth elongated grain, anti-aliased bevel seams/highlights | Hub floor, bar tops, decking. Existing v1 room repeats `[6, 5]` (10×8 room); use 1 tile ≈ 1.6 m. Wood roughness 0.62–0.72, metalness 0 | map as `map`; roughness ≈ 0.65 |
| `wood_walnut.png` | 120,314 | 102,64,41 | Rich dark walnut, seamless flowing cathedral grain (9 warped bands per tile), fine longitudinal streaks, open pores, no plank seams | Shelves, chest, counter carcass, stall posts, furniture. Repeat 1× per board/box face or 1–2× on custom panels | roughness ≈ 0.55–0.62, metalness 0 |
| `plaster_wall.png` | 119,792 | 228,206,169 | Warm cream/ochre hand-troweled plaster: layered low/medium mottling, directional trowel smears, curved sweep shading, ochre warmth and cool shadow pockets, very subtle fine grain | Back wall, left wall, cozy nook interior, plaster panels. Repeat ≈ 1.5–2× horizontally, 1–1.5× vertically (large soft pattern) | roughness ≈ 0.86–0.92, metalness 0 |
| `stone_hearth.png` | 124,785 | 105,101,94 | Slate/flagstone hearth tiles: 3 rows × 3 columns staggered bond with irregular hand-cut edges, dark recessed mortar (≈ 5 px half-width), soft bevel highlights/shadows, slate cleavage and mineral flecks | Hearth inlay under the mixer diamond (existing v1 `stoneRepeat [3, 2]`), steps, plinths, hearth slabs | roughness ≈ 0.8–0.88, metalness 0 |
| `awning_fabric.png` | 217,633 | 219,174,134 | 6 vertical stripes alternating cream `#f3e7d3` and terracotta `#c97a3d`; subtle plain-weave thread shading, slubs, gentle vertical drape fold; thin sewn seam shadow at stripe boundaries | Market stall fabric, bunting, seat cushions, small canopy quad. One UV tile = 6 stripes; use 1× across the awning width. The horizontal wrap edge is intentionally a stripe seam (still fully periodic) | roughness ≈ 0.9–0.94, metalness 0, double-sided if single plane |
| `banner_cloth.png` | 257,307 | 48,87,81 | Muted teal/moss heavy twill cloth: diagonal twill ribs, warp/weft modulation, soft vertical drape folds, gentle slub/fuzz mottling; **no text or emblem** | Wall banner cloth (blank centre for runtime/DOM text), table runners, curtains. Repeat 1× on banner (2.2 × 1.9 existing plane), 1–2× on cloth props | roughness ≈ 0.88–0.95, metalness 0, sheen optional |
| `parchment.png` | 86,303 | 227,207,166 | Smooth warm aged paper: cream/tea base, soft distributed stains and foxing, faint horizontal/vertical fibres, two heavily softened fold creases per tile; **no text** | Discovery-note cards, recipe sheets, labels, UI/menu paper backdrops. Repeat 1× per sheet; can overlay text/DOM | roughness ≈ 0.82–0.9, metalness 0 |
| `brass_brushed.png` | 22,974 | 201,158,86 | Subtle horizontally brushed brass: fine directional horizontal streaks, soft cloud sheen, low-contrast patches | Optional metal detail maps (lantern caps, medallions, counter trim) or brass UI/banner accents. Repeat 1× or 2× horizontally; line direction is U | metalness 1.0, roughness ≈ 0.28–0.38 (use as tinted `map` or `metalnessMap`/overlay) |

### Texture notes

- **Seamlessness:** every field is built on a periodic 512-lattice; patterned textures (planks,
  stones, stripes) use wrapping coordinates. `verify_assets.mjs` measures mean RGB difference
  across the wrap edge against interior reference lines; all textures report ratios within
  tolerance (most ≈ 0.0–2.9×, the extremely smooth brass/plaster ratios simply reflect tiny
  interior gradients; awning_fabric is compared against an interior stripe seam, ratio 1.03).
- **Colour:** sRGB 8-bit. `awning_fabric.png` uses the requested cream `#f3e7d3` and terracotta
  `#c97a3d` as the centre of its shading range; the GLB canopy materials use those exact hex
  values.
- **PBR:** these are base-colour maps. GLB materials already carry tuned metalness/roughness
  (brass ≈ 1.0/0.18–0.42, cast iron ≈ 0.70–0.82/0.44–0.62, glazed ceramic clearcoat, glass
  transmission, cloth 0.9+ roughness). If you bind `brass_brushed.png` to a standard material, use
  metalness 1.0 and roughness 0.3.

---

## Verification evidence

`node tools/asset3d/verify_assets.mjs` (run from the repo root) currently ends with
`ALL CHECKS PASSED` and reports:

```
Payload: models 6.56 MB + textures 1.02 MB = 7.58 MB (budget < 12 MB)
```

It checks, for every GLB: `glTF` magic, version 2, declared length equals file length, JSON+BIN
chunks, zero embedded images/textures, single embedded buffer, named PBR materials, required node
names, exact hinge/brew transforms, world-space bounds against the target table, and base/hang
alignment. For every PNG: signature, chunk CRCs, IHDR 512×512 8-bit RGB(A), IDAT inflate, decoded
size, and wrap-edge continuity.

Visual review was done by rendering the built GLBs with three.js `GLTFLoader` in headless
Chromium (warm studio lighting + RoomEnvironment, no changes to the assets): all 12 models in hero
and front/side/top/back angles, the chest closed and opened at `rotation.x = -1.75`, the shelf bay
populated with all ten containers at the runtime groove positions, and a 2×2 tiled contact sheet of
all eight textures. Review catches fixed before delivery: market-stall rafters/eave bars poking
through the canopy top (lowered under the fabric), lantern base ring z-fighting (repositioned),
chest lid opening sign (documented as negative rotation), duplicate single-node names (`pedestal`,
`bowl`, `coin`, `crate` are now root nodes), and vertex-buffer bloat (indexed rounded boxes/arch
shells; GLB total 11.3 MB → 6.56 MB). The chest hinge sign and the 3D shelf container offsets were
confirmed visually, not just numerically.

## Deviations / decisions worth knowing

- **`cauldron.glb`** body outer diameter is 1.25 and overall handle span is 1.32; the extra 7 cm is
  the two side ring handles on ±X. Overall height is 1.149 (target ≈ 1.15).
- **`chest.glb`** closed bounds are 1.300 × 0.810 × 0.850 because brass straps, hasp and hinge
  barrels protrude around the 1.30 × 0.80 × 0.80 wooden body. `chest_lid` opens with **negative**
  local-X rotation (back-edge hinge). The hinge pivot is `[0, 0.50, -0.40]`.
- **`shelf_bay.glb`** depth is 0.52 (target ≈ 0.55) and the local y range is exactly −0.90 … +0.90.
  Its boards use standard rounded-box/box UVs; texture tiling is intended to be set on the material
  at runtime, not baked into the GLB.
- **`market_stall.glb`** height is 2.495 (canopy top), depth 1.826 including the slight front/back
  valance fold (posts are at z = ±0.78, canopy edges at ±0.90). The 12-stripe canopy is built from
  alternating double-sided PBR materials (exact cream/terracotta) rather than a baked texture; the
  awning fabric texture is provided for flat awning quads and matching decor. Wheels are decorative
  geometry on the +Z side of the cart base with a connecting axle.
- **`robot.glb`** width is 0.541 across the arms; height 0.4805 includes the antenna tip (head top
  ≈ 0.452). `robot_eyes` is a child of `robot_head` so it follows head turns; `robot_eye_emissive`
  is shared with the antenna ball. Arm pivots are the `robot_arm_left/right` sub-groups inside
  `robot_arms`.
- **`bowl.glb`** uses two materials on separate shells (cream outer, teal glazed inner); inner
  basin and outer rim meet at r = 0.19, y = 0.20. There is no separate lid.
- **`liquid_bottle.glb`** `liquid_inner` is a single root-level mesh; the flask shell and lip torus
  are merged into the single `glass` mesh. Fill level is y = 0.222 (53 % of total height, ≈ 60 %
  of the bulb volume).
- **`gas_bottle.glb`** glass body diameter is 0.22; the hanging `label` adds 11 mm at +Z (bounds
  depth 0.231). `gas_inner` is a group of three sub-elements sharing two materials
  (`gas_volume` + `gas_swirl`), not a single mesh, so it can be hidden or recoloured as a unit.
- **`coin.glb`** origin is the coin centre (lying flat, Y axis), not its base; add 0.015 to floor
  contact. Both faces carry the same embossed star/ring relief.
- **`crate.glb`** is open-topped; nominal external 0.45³ includes brass corner caps, with slats
  standing slightly inside the corner posts.
- **Default glass materials** already export physical transmission via
  `KHR_materials_transmission/volume/ior` with BLEND alpha; if your hub environment does not use
  transmission rendering, override `glass` as shown above or replace it with a simple transparent
  physical material.
- **No material textures are embedded in GLBs** (per brief). Texture maps are separate PNGs for
  runtime surfaces; no normal/roughness/ORM PNGs were produced because the requested texture list
  contains base-colour maps only.

## File inventory

```
assets/game/v2/
├── README.md
├── models/
│   ├── bowl.glb
│   ├── cauldron.glb
│   ├── chest.glb
│   ├── coin.glb
│   ├── crate.glb
│   ├── gas_bottle.glb
│   ├── lantern.glb
│   ├── liquid_bottle.glb
│   ├── market_stall.glb
│   ├── pedestal.glb
│   ├── robot.glb
│   └── shelf_bay.glb
└── textures/
    ├── awning_fabric.png
    ├── banner_cloth.png
    ├── brass_brushed.png
    ├── parchment.png
    ├── plaster_wall.png
    ├── stone_hearth.png
    ├── wood_floor.png
    └── wood_walnut.png
```
