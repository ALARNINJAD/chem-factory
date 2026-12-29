import * as React from "react"
import { cn } from "@/lib/utils"
import { ERASER_HEX, LOGO_SIZE, parseLogoDraft, sigilColors } from "@/lib/logo"

export type LogoBadgeSize = "sm" | "md" | "lg"

export type LogoBadgeProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** Server 10×10 hex logo grid (`material_logo`). Missing/malformed input falls back to the deterministic sigil. */
  logo?: unknown
  /** Material id (or seeded key) that seeds the fallback sigil. */
  materialId?: number | string
  /** Material type accent for the fallback sigil (`solid` | `gas` | `liquid`; unknown → parchment). */
  type?: string | null
  /** `sm` 24 px · `md` 40 px (4× integer reference) · `lg` 64 px. Default `"md"`. */
  size?: LogoBadgeSize
  /** Set when the logo sits beside always-present text so it is hidden from assistive tech. */
  decorative?: boolean
  /** Accessible name when not decorative. Default `"Material logo"`. */
  label?: string
}

const SIZE_CLASSES: Record<LogoBadgeSize, string> = {
  sm: "size-6",
  md: "size-10",
  lg: "size-16",
}

/** 1 backdrop path + at most 8 colour paths = ≤ 9 `<path>` elements (design 04 §11.4). */
const MAX_COLOR_PATHS = 8
const BACKDROP_FILL = "var(--cf-walnut)"

type Rgb = readonly [number, number, number]

function hexToRgb(hex: string): Rgb {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
}

function distanceSq(a: Rgb, b: Rgb): number {
  const dr = a[0] - b[0]
  const dg = a[1] - b[1]
  const db = a[2] - b[2]
  return dr * dr + dg * dg + db * db
}

type LogoPlan = {
  /** Colour per cell: `null` = backdrop, otherwise a `#rrggbb` path colour. */
  cells: (string | null)[][]
  /** Distinct non-backdrop colours to draw, in first-appearance order (≤ 8). */
  colors: string[]
}

/**
 * Decides which colours get their own `<path>`. Palette logos (≤ 8 colours +
 * walnut) always map 1:1. When a grid has more than 8 non-backdrop hexes, the
 * 8 most frequent keep their colour and rarer cells snap to the nearest kept
 * colour, so the badge stays cell-exact and within the 9-path budget.
 */
function planLogoPaths(grid: string[][]): LogoPlan {
  const counts = new Map<string, number>()
  for (const row of grid) {
    for (const hex of row) {
      const color = hex.toLowerCase()
      if (color === ERASER_HEX) continue
      counts.set(color, (counts.get(color) ?? 0) + 1)
    }
  }

  const kept = new Set(
    Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_COLOR_PATHS)
      .map(([color]) => color)
  )
  // First-appearance order keeps the rendered path order deterministic.
  const colors = Array.from(counts.keys()).filter((color) => kept.has(color))

  let remap: Map<string, string> | null = null
  if (counts.size > MAX_COLOR_PATHS) {
    remap = new Map()
    const keptRgb = colors.map((color) => [color, hexToRgb(color)] as const)
    for (const color of counts.keys()) {
      if (kept.has(color)) continue
      const rgb = hexToRgb(color)
      let best = colors[0]
      let bestDistance = Number.POSITIVE_INFINITY
      for (const [candidate, candidateRgb] of keptRgb) {
        const distance = distanceSq(rgb, candidateRgb)
        if (distance < bestDistance) {
          bestDistance = distance
          best = candidate
        }
      }
      remap.set(color, best)
    }
  }

  const cells = grid.map((row) =>
    row.map((hex) => {
      const color = hex.toLowerCase()
      if (color === ERASER_HEX) return null
      return remap?.get(color) ?? color
    })
  )

  return { cells, colors }
}

/** Unit-square cells merged into horizontal runs: `M{x} {y}h{run}v1h-{run}z`. */
function pathDataForColor(cells: (string | null)[][], color: string | null): string {
  let d = ""
  for (let y = 0; y < LOGO_SIZE; y++) {
    let x = 0
    while (x < LOGO_SIZE) {
      if (cells[y][x] !== color) {
        x++
        continue
      }
      let run = 1
      while (x + run < LOGO_SIZE && cells[y][x + run] === color) run++
      d += `M${x} ${y}h${run}v1h-${run}z`
      x += run
    }
  }
  return d
}

/**
 * 10×10 material logo badge (design 04 §11.4, HVR §3, FE-2j): a rounded
 * brass-bound plaque in a `-2 -2 14 14` viewBox. The Night Walnut backdrop and
 * one `<path>` per distinct logo colour (≤ 9 paths in total, cell-aligned
 * unit squares clipped to a softly rounded mosaic, with a hairline walnut
 * seam between colour regions) sit inside a gradient frame, a bevelled bezel
 * and a soft gloss sheen — so the 10×10 logo stays readable with smooth,
 * rounded vector edges and no crisp-edge rendering hints. Missing or malformed
 * logos render the deterministic `sigilColors(materialId, type)` emblem —
 * never blank.
 *
 * Decorative by default in context: pass `decorative` beside always-present
 * names; otherwise the SVG exposes `role="img"` with `"Material logo"`.
 */
function LogoBadge({
  logo,
  materialId,
  type,
  size = "md",
  decorative = false,
  label = "Material logo",
  className,
  ...props
}: LogoBadgeProps) {
  const parsed = parseLogoDraft(logo)
  // Missing, malformed, or completely erased (all Night Walnut) logos fall back
  // to the deterministic sigil so a badge is never blank.
  const hasVisibleCells =
    parsed?.some((row) => row.some((cell) => cell !== ERASER_HEX)) ?? false
  const fallback = !hasVisibleCells
  const grid: string[][] = fallback ? sigilColors(materialId ?? "", type) : (parsed as string[][])
  const plan = planLogoPaths(grid)

  // Sanitised `useId` keeps gradient/clip ids unique across many badges.
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const frameId = `cf-logo-frame-${uid}`
  const glossId = `cf-logo-gloss-${uid}`
  const clipId = `cf-logo-clip-${uid}`

  return (
    <span
      data-slot="logo-badge"
      data-size={size}
      data-fallback={fallback ? "true" : undefined}
      aria-hidden={decorative || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center align-middle leading-none",
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    >
      <svg
        viewBox="-2 -2 14 14"
        focusable="false"
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : label}
        aria-hidden={decorative || undefined}
        className="block size-full overflow-visible"
      >
        <defs>
          <linearGradient id={frameId} x1="0" y1="0" x2="0.35" y2="1">
            <stop offset="0" stopColor="var(--cf-brass)" />
            <stop offset="0.5" stopColor="var(--cf-amber)" />
            <stop offset="1" stopColor="var(--cf-oak)" />
          </linearGradient>
          <linearGradient id={glossId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.34" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <clipPath id={clipId}>
            <rect x="0" y="0" width="10" height="10" rx="2.1" />
          </clipPath>
        </defs>
        {/* rounded plaque frame + bevelled rim */}
        <rect
          data-part="frame"
          x="-1.75"
          y="-1.75"
          width="13.5"
          height="13.5"
          rx="3.4"
          fill={`url(#${frameId})`}
        />
        <rect
          data-part="frame-rim"
          x="-1.75"
          y="-1.75"
          width="13.5"
          height="13.5"
          rx="3.4"
          fill="none"
          stroke="var(--cf-deepwood)"
          strokeOpacity="0.55"
          strokeWidth="0.5"
        />
        {/* dark bezel between frame and mosaic */}
        <rect
          data-part="bezel"
          x="-0.35"
          y="-0.35"
          width="10.7"
          height="10.7"
          rx="2.45"
          fill={BACKDROP_FILL}
        />
        {/* rounded 10×10 mosaic: ≤ 9 paths, soft seams, gloss sheen */}
        <g data-part="mosaic" clipPath={`url(#${clipId})`}>
          <path data-part="backdrop" d="M0 0h10v10h-10z" fill={BACKDROP_FILL} />
          {plan.colors.map((color) => (
            <path
              key={color}
              data-part="cells"
              data-color={color}
              d={pathDataForColor(plan.cells, color)}
              fill={color}
              stroke={BACKDROP_FILL}
              strokeWidth="0.12"
              strokeLinejoin="round"
            />
          ))}
          <rect data-part="gloss" x="0" y="0" width="10" height="5" rx="2.1" fill={`url(#${glossId})`} />
        </g>
      </svg>
    </span>
  )
}

export { LogoBadge }
