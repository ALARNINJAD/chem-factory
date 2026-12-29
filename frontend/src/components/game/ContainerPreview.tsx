import * as React from "react"
import { cn } from "@/lib/utils"
import { LogoBadge } from "@/components/game/LogoBadge"
import { ERASER_HEX, parseLogoDraft } from "@/lib/logo"

export type ContainerPreviewSize = "sm" | "md" | "lg"
export type ContainerKind = "solid" | "gas" | "liquid" | "unknown" | "empty"

export type ContainerPreviewProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** Material type from the server; unknown/empty values render the sealed jar. */
  type?: string | null
  /** Server 10×10 hex logo grid; missing/malformed falls back to the deterministic sigil. */
  logo?: unknown
  /** Material id that seeds the fallback sigil. */
  materialId?: number | string
  /** `sm` 48 px · `md` 64 px · `lg` 96 px (naming preview). Default `"md"`. */
  size?: ContainerPreviewSize
  /** Force the empty sealed jar (no logo, empty label plate). */
  empty?: boolean
  /** Hide the whole preview from assistive tech when adjacent text already names the material. */
  decorative?: boolean
  /** Accessible name override; defaults to the per-container description. */
  label?: string
}

/** Warm shadow ink for soft SVG gradients (matches `--cf-shadow`'s hue). */
const INK = "#1b120c"
/** Cork tones (the solid-type sigil accent family: leathery tan). */
const CORK_LIGHT = "#d9a066"
const CORK = "#a97142"
const CORK_DARK = "#6b4526"
/** Slightly deeper tint for the shaded side of pale sky glass. */
const GLASS_DEEP = "#9ec7e6"
/** Default liquid/vapour accent — Potion Blue, the `--cf-potion` token. */
const DEFAULT_ACCENT = "#468dd1"

/** Shared silhouettes (viewBox 64×64). */
const BOWL_PATH = "M5.5 30 C5.5 45.4 17.4 57.4 32 57.4 C46.6 57.4 58.5 45.4 58.5 30 Z"
const FLASK_PATH =
  "M26 14 L26 20.2 C26 25.4 12 26.6 12 40.5 A20 20 0 0 0 52 40.5 " +
  "C52 26.6 38 25.4 38 20.2 L38 14 Z"
const JAR_PATH =
  "M25.5 15 L25.5 19 C25.5 22.5 14 23 12.8 32 C12 38 12 48 13.2 52.5 " +
  "C14.6 57.2 17.6 59.2 21.8 59.2 L42.2 59.2 C46.4 59.2 49.4 57.2 50.8 52.5 " +
  "C52 48 52 38 51.2 32 C50 23 38.5 22.5 38.5 19 L38.5 15 Z"
const FLASK_LIQUID_PATH =
  "M8 35 C16 31.4 24 37.8 32 35 C40 32.2 48 37.4 56 34.4 L56 64 L8 64 Z"
const FLASK_SURFACE_PATH = "M8 35 C16 31.4 24 37.8 32 35 C40 32.2 48 37.4 56 34.4"
const AMBER_FILL_PATH = "M9 33 C17 30.4 24 35.6 32 33.2 C40 30.8 47 34.6 55 32.4 L55 64 L9 64 Z"
const AMBER_SURFACE_PATH = "M9 33 C17 30.4 24 35.6 32 33.2 C40 30.8 47 34.6 55 32.4"
const MOUND_PATH =
  "M14 30.8 C15.4 24.8 21.4 21 26 18.4 C28.2 15.6 30.4 12.4 32.6 12.4 " +
  "C35 12.4 37.2 15.6 39.4 18.6 C44 21.2 48.8 24.8 50 30.8 C44.4 36 21 36.6 14 30.8 Z"

type LabelRect = { x: number; y: number; w: number }

type ContainerArt = {
  label: string
  /** Square badge slot (viewBox units) — `null` hides the badge (empty jar). */
  logo: LabelRect | null
}

const SIZE_CLASSES: Record<ContainerPreviewSize, string> = {
  sm: "size-12",
  md: "size-16",
  lg: "size-24",
}

/**
 * Smooth, softly shaded 64×64 silhouettes (design 04 §11.4, HVR §3 spirit,
 * re-skinned to the cozy modern theme): solid = glazed ceramic/wood bowl with
 * a rim, inner basin and a heaped mound; gas = round-shouldered glass
 * apothecary jar with a cork stopper and drifting vapour swirls; liquid =
 * corked bulb flask holding tinted potion; unknown = sealed amber jar; empty =
 * blank sealed amber-glass jar with an empty label plate. The `LogoBadge`
 * plaque sits on the front of each filled container (hidden for the empty jar).
 */
const ART: Record<ContainerKind, ContainerArt> = {
  solid: { label: "Solid material in a wooden bowl", logo: { x: 21, y: 32.5, w: 22 } },
  gas: { label: "Gas material in a glassy corked bottle", logo: { x: 20.5, y: 30.5, w: 23 } },
  liquid: { label: "Liquid material in a lab bottle", logo: { x: 21, y: 32.5, w: 22 } },
  unknown: { label: "Unknown material in a sealed jar", logo: { x: 20.5, y: 31.5, w: 23 } },
  empty: { label: "Empty container", logo: null },
}

const VIEW = 64
const pct = (units: number) => `${(units / VIEW) * 100}%`

function resolveKind(type: string | null | undefined, empty: boolean): ContainerKind {
  if (empty) return "empty"
  if (type === "solid" || type === "gas" || type === "liquid") return type
  return "unknown"
}

type Rgb = readonly [number, number, number]

function hexToRgb(hex: string): Rgb {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
}

function rgbToHex([r, g, b]: Rgb): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0")
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

/** Linear blend of two `#rrggbb` colours; `amount` = share of `towards` (0..1). */
function mixHex(from: string, towards: string, amount: number): string {
  const a = hexToRgb(from)
  const b = hexToRgb(towards)
  return rgbToHex([
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ])
}

type Accent = {
  /** Dominant logo colour (or the blue default). */
  base: string
  /** Lighter surface tone. */
  light: string
  /** Very pale tint for vapour and highlights. */
  pale: string
  /** Shaded lower tone. */
  dark: string
  /** Deepest tone for the base of the liquid. */
  deep: string
}

/**
 * Picks the liquid/vapour accent from the material logo: the most frequent
 * non-erased cell colour (ties resolved by first appearance). Missing,
 * malformed or fully erased logos fall back to Potion Blue.
 */
function resolveAccent(logo: unknown): Accent {
  const parsed = parseLogoDraft(logo)
  let base = DEFAULT_ACCENT
  if (parsed) {
    const counts = new Map<string, number>()
    for (const row of parsed) {
      for (const hex of row) {
        if (hex === null || hex === ERASER_HEX) continue
        counts.set(hex, (counts.get(hex) ?? 0) + 1)
      }
    }
    let bestCount = 0
    for (const [hex, count] of counts) {
      if (count > bestCount) {
        base = hex
        bestCount = count
      }
    }
  }
  return {
    base,
    light: mixHex(base, "#ffffff", 0.42),
    pale: mixHex(base, "#ffffff", 0.72),
    dark: mixHex(base, INK, 0.34),
    deep: mixHex(base, INK, 0.56),
  }
}

type IdFn = (name: string) => string

/** Soft radial ground shadow (ellipse fill). */
function ShadowDef({ id }: { id: string }) {
  return (
    <radialGradient id={id} cx="50%" cy="50%" r="50%">
      <stop offset="0" stopColor={INK} stopOpacity="0.42" />
      <stop offset="0.6" stopColor={INK} stopOpacity="0.18" />
      <stop offset="1" stopColor={INK} stopOpacity="0" />
    </radialGradient>
  )
}

/** Pale sky glass: bright at top-left, cooler and deeper toward the base. */
function GlassDef({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0.12" y1="0" x2="0.88" y2="1">
      <stop offset="0" stopColor="#ffffff" stopOpacity="0.94" />
      <stop offset="0.42" stopColor="var(--cf-glass)" stopOpacity="0.82" />
      <stop offset="1" stopColor={GLASS_DEEP} stopOpacity="0.9" />
    </linearGradient>
  )
}

/** Sheen laid over glass and liquid: lit from the left, clear to the right. */
function SheenDef({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="1" y2="0.35">
      <stop offset="0" stopColor="#ffffff" stopOpacity="0.42" />
      <stop offset="0.38" stopColor="#ffffff" stopOpacity="0.06" />
      <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
    </linearGradient>
  )
}

/** Cork/stopper: lit tan at left, leathery oak at right. */
function CorkDef({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="1" y2="0.2">
      <stop offset="0" stopColor={CORK_LIGHT} />
      <stop offset="0.5" stopColor={CORK} />
      <stop offset="1" stopColor={CORK_DARK} />
    </linearGradient>
  )
}

/** Waxed brass/wood lid gradient shared by the sealed jars. */
function LidDef({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="1" y2="0.4">
      <stop offset="0" stopColor="var(--cf-brass)" />
      <stop offset="0.55" stopColor="var(--cf-amber)" />
      <stop offset="1" stopColor="var(--cf-oak)" />
    </linearGradient>
  )
}

function SolidArt({ id }: { id: IdFn }) {
  return (
    <>
      <defs>
        <ShadowDef id={id("shadow")} />
        <linearGradient id={id("bowl")} x1="0" y1="0" x2="1" y2="0.25">
          <stop offset="0" stopColor="var(--cf-deepwood)" />
          <stop offset="0.24" stopColor="var(--cf-oak)" />
          <stop offset="0.52" stopColor="var(--cf-amber)" />
          <stop offset="0.8" stopColor="var(--cf-oak)" />
          <stop offset="1" stopColor="var(--cf-deepwood)" />
        </linearGradient>
        <linearGradient id={id("rim")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--cf-amber)" />
          <stop offset="0.42" stopColor="var(--cf-brass)" />
          <stop offset="0.72" stopColor="var(--cf-amber)" />
          <stop offset="1" stopColor="var(--cf-oak)" />
        </linearGradient>
        <radialGradient id={id("basin")} cx="42%" cy="32%" r="78%">
          <stop offset="0" stopColor="var(--cf-walnut)" />
          <stop offset="1" stopColor="var(--cf-deepwood)" />
        </radialGradient>
        <radialGradient id={id("mound")} cx="36%" cy="28%" r="82%">
          <stop offset="0" stopColor="var(--cf-coin)" />
          <stop offset="0.4" stopColor="var(--cf-brass)" />
          <stop offset="0.78" stopColor="var(--cf-amber)" />
          <stop offset="1" stopColor="var(--cf-oak)" />
        </radialGradient>
      </defs>
      <ellipse cx="32" cy="58.6" rx="25" ry="4.4" fill={`url(#${id("shadow")})`} />
      {/* turned foot */}
      <rect x="22" y="53.6" width="20" height="5.4" rx="2.6" fill="var(--cf-deepwood)" />
      <rect x="24.4" y="54.6" width="15.2" height="1.6" rx="0.8" fill="var(--cf-oak)" opacity="0.7" />
      {/* glazed bowl body */}
      <path
        data-part="bowl"
        d={BOWL_PATH}
        fill={`url(#${id("bowl")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.65"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M11.4 35.4 C13.4 43.8 18.6 49.6 24.6 52.4"
        fill="none"
        stroke="var(--cf-coin)"
        strokeOpacity="0.38"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M52.8 35.4 C51 43 46.8 48.4 41.4 51.4"
        fill="none"
        stroke="var(--cf-walnut)"
        strokeOpacity="0.28"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* rolled rim + inner basin */}
      <ellipse
        cx="32"
        cy="30"
        rx="27"
        ry="8.6"
        fill={`url(#${id("rim")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
      />
      <path
        d="M8.6 27.2 C11.8 22.6 19.8 20.3 29 20"
        fill="none"
        stroke="var(--cf-frost)"
        strokeOpacity="0.6"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <ellipse
        data-part="basin"
        cx="32"
        cy="30.6"
        rx="22.4"
        ry="6"
        fill={`url(#${id("basin")})`}
        stroke="var(--cf-walnut)"
        strokeOpacity="0.55"
        strokeWidth="0.9"
      />
      {/* heaped powder */}
      <path data-part="mound" d={MOUND_PATH} fill={`url(#${id("mound")})`} />
      <path
        d="M21.8 27.6 C25.4 22.6 29.2 19.4 32.2 15.6"
        fill="none"
        stroke="var(--cf-frost)"
        strokeOpacity="0.32"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* soft flecks in the heap */}
      <circle cx="24.2" cy="26.2" r="1.15" fill="var(--cf-coin)" opacity="0.9" />
      <circle cx="38.6" cy="23.6" r="0.95" fill="var(--cf-leaf)" opacity="0.9" />
      <circle cx="32.8" cy="20.6" r="0.8" fill="var(--cf-frost)" opacity="0.75" />
      <circle cx="41.6" cy="28.4" r="1" fill="var(--cf-moss)" opacity="0.8" />
      <circle cx="19.4" cy="29.6" r="0.85" fill="var(--cf-frost)" opacity="0.65" />
      <circle cx="35.4" cy="27.4" r="0.7" fill="var(--cf-walnut)" opacity="0.45" />
      <circle cx="44.6" cy="30.2" r="0.7" fill="var(--cf-coin)" opacity="0.8" />
    </>
  )
}

function LiquidArt({ id, accent }: { id: IdFn; accent: Accent }) {
  return (
    <>
      <defs>
        <ShadowDef id={id("shadow")} />
        <GlassDef id={id("glass")} />
        <SheenDef id={id("sheen")} />
        <CorkDef id={id("cork")} />
        <linearGradient id={id("liquid")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={accent.light} />
          <stop offset="0.5" stopColor={accent.base} />
          <stop offset="1" stopColor={accent.dark} />
        </linearGradient>
        <clipPath id={id("flask-clip")}>
          <path d={FLASK_PATH} />
        </clipPath>
      </defs>
      <ellipse cx="32" cy="59.6" rx="20" ry="3.6" fill={`url(#${id("shadow")})`} />
      {/* glass body */}
      <path data-part="flask" d={FLASK_PATH} fill={`url(#${id("glass")})`} />
      {/* tinted potion clipped to the bulb */}
      <g clipPath={`url(#${id("flask-clip")})`}>
        <path data-part="liquid" d={FLASK_LIQUID_PATH} fill={`url(#${id("liquid")})`} />
        <path
          d={FLASK_SURFACE_PATH}
          fill="none"
          stroke={accent.pale}
          strokeOpacity="0.8"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <ellipse cx="32" cy="57.2" rx="12" ry="3.4" fill={accent.deep} opacity="0.35" />
        <circle cx="21.6" cy="45.4" r="1.9" fill="#ffffff" opacity="0.34" />
        <circle cx="21" cy="44.8" r="0.6" fill="#ffffff" opacity="0.7" />
        <circle cx="42.4" cy="48.2" r="2.3" fill="#ffffff" opacity="0.28" />
        <circle cx="41.6" cy="47.4" r="0.7" fill="#ffffff" opacity="0.65" />
        <circle cx="28.6" cy="53.6" r="1.2" fill="#ffffff" opacity="0.34" />
        <circle cx="46.6" cy="40" r="1" fill="#ffffff" opacity="0.4" />
      </g>
      {/* glass sheen, outline and speculars */}
      <path d={FLASK_PATH} fill={`url(#${id("sheen")})`} />
      <path
        data-part="flask-outline"
        d={FLASK_PATH}
        fill="none"
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.68"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M19.4 41 C19.5 35 22.2 30.8 26 28.4"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.85"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="18.5" cy="46.6" r="1.25" fill="#ffffff" opacity="0.72" />
      <path
        d="M29.4 16 L29.4 20.8"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.65"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* rolled lip */}
      <rect
        x="21.5"
        y="10.4"
        width="21"
        height="5.4"
        rx="2.7"
        fill={`url(#${id("glass")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.68"
        strokeWidth="1.3"
      />
      <path
        d="M25 12.6 C28 11.6 33 11.4 37.4 12"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.7"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* cork stopper */}
      <path
        data-part="cork"
        d="M27.6 4.6 C27.6 3 28.8 2 30.2 2 L33.8 2 C35.2 2 36.4 3 36.4 4.6 L35.8 11.6 L28.2 11.6 Z"
        fill={`url(#${id("cork")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <ellipse cx="32" cy="4.4" rx="3.6" ry="1.4" fill="var(--cf-frost)" opacity="0.45" />
      <circle cx="30.4" cy="7.8" r="0.5" fill={CORK_DARK} opacity="0.55" />
      <circle cx="33.8" cy="6.8" r="0.45" fill={CORK_DARK} opacity="0.5" />
      <circle cx="34.2" cy="9.6" r="0.4" fill={CORK_LIGHT} opacity="0.7" />
    </>
  )
}

function GasArt({ id, accent }: { id: IdFn; accent: Accent }) {
  return (
    <>
      <defs>
        <ShadowDef id={id("shadow")} />
        <GlassDef id={id("glass")} />
        <SheenDef id={id("sheen")} />
        <CorkDef id={id("cork")} />
        <radialGradient id={id("vapor")} cx="50%" cy="42%" r="62%">
          <stop offset="0" stopColor={accent.pale} stopOpacity="0.85" />
          <stop offset="0.65" stopColor={accent.light} stopOpacity="0.4" />
          <stop offset="1" stopColor={accent.light} stopOpacity="0" />
        </radialGradient>
        <clipPath id={id("jar-clip")}>
          <path d={JAR_PATH} />
        </clipPath>
      </defs>
      <ellipse cx="32" cy="59.8" rx="21.5" ry="3.6" fill={`url(#${id("shadow")})`} />
      {/* glass apothecary jar */}
      <path data-part="jar" d={JAR_PATH} fill={`url(#${id("glass")})`} />
      {/* pale vapour cloud + swirls clipped to the jar */}
      <g clipPath={`url(#${id("jar-clip")})`}>
        <ellipse data-part="vapor" cx="32" cy="39" rx="20" ry="17" fill={`url(#${id("vapor")})`} />
        <path
          d="M21 47 C24 41 30 45 32 39 C34 33.4 40 34 43 28.6"
          fill="none"
          stroke={accent.base}
          strokeOpacity="0.7"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M22 35.6 C25.6 31.4 30 33.6 32.4 30.4 C34.8 27.4 39.4 27.6 43 25"
          fill="none"
          stroke={accent.pale}
          strokeOpacity="0.9"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M25 51.6 C28.6 47.6 34.4 51 38.2 46.4 C40 44.2 42 43.6 44.4 43"
          fill="none"
          stroke={accent.light}
          strokeOpacity="0.75"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <circle cx="27.6" cy="42" r="1.5" fill="#ffffff" opacity="0.6" />
        <circle cx="37.4" cy="36.4" r="1.1" fill="#ffffff" opacity="0.65" />
        <circle cx="35" cy="48.4" r="1.3" fill="#ffffff" opacity="0.5" />
        <circle cx="23.6" cy="30" r="0.9" fill="#ffffff" opacity="0.55" />
      </g>
      {/* glass sheen, outline and speculars */}
      <path d={JAR_PATH} fill={`url(#${id("sheen")})`} />
      <path
        data-part="jar-outline"
        d={JAR_PATH}
        fill="none"
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.68"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M17.4 36.4 C17.4 31.4 19.6 27.6 23 25.6"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.82"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="17.2" cy="42.6" r="1.2" fill="#ffffff" opacity="0.65" />
      <path
        d="M28.8 16.4 L28.8 21.4"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.65"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* rolled lip */}
      <rect
        x="21"
        y="12.2"
        width="22"
        height="5.4"
        rx="2.7"
        fill={`url(#${id("glass")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.68"
        strokeWidth="1.3"
      />
      <path
        d="M24.8 14.2 C28 13.4 33 13.2 37.6 13.8"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.7"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* rounded cork stopper */}
      <path
        data-part="cork"
        d="M27.4 3.6 C27.4 2.4 28.4 1.6 29.6 1.6 L34.4 1.6 C35.6 1.6 36.6 2.4 36.6 3.6 L36.6 8.4 C36.6 10.2 35.5 11.4 33.8 11.4 L30.2 11.4 C28.5 11.4 27.4 10.2 27.4 8.4 Z"
        fill={`url(#${id("cork")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <ellipse cx="32" cy="4" rx="2.8" ry="1.1" fill="var(--cf-frost)" opacity="0.45" />
      <circle cx="30.6" cy="7.6" r="0.5" fill={CORK_DARK} opacity="0.5" />
      <circle cx="33.8" cy="6.6" r="0.45" fill={CORK_DARK} opacity="0.45" />
    </>
  )
}

/** Knob + sealed lid + parchment seal strap shared by the sealed jars. */
function SealedLid({ id }: { id: IdFn }) {
  return (
    <>
      <circle
        cx="32"
        cy="8.2"
        r="4"
        fill={`url(#${id("lid")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
      />
      <circle cx="30.7" cy="6.9" r="1.15" fill="#ffffff" opacity="0.45" />
      <rect
        x="19.2"
        y="12"
        width="25.6"
        height="7.2"
        rx="3.2"
        fill={`url(#${id("lid")})`}
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.62"
        strokeWidth="1.3"
      />
      <path
        d="M23.4 14.2 C28 13.4 35.6 13.2 40.6 14"
        fill="none"
        stroke="var(--cf-frost)"
        strokeOpacity="0.6"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M22.4 17.4 L41.6 17.4"
        fill="none"
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.3"
        strokeWidth="1"
        strokeLinecap="round"
      />
      {/* parchment seal strap + wax dot */}
      <rect
        data-part="seal"
        x="28.8"
        y="19.2"
        width="6.4"
        height="9"
        rx="1.8"
        fill="var(--cf-parchment)"
        stroke="var(--cf-oak)"
        strokeOpacity="0.55"
        strokeWidth="0.9"
      />
      <circle
        cx="32"
        cy="26.6"
        r="1.9"
        fill="var(--cf-berry)"
        stroke="var(--cf-walnut)"
        strokeOpacity="0.5"
        strokeWidth="0.6"
      />
      <circle cx="31.4" cy="26" r="0.55" fill="#ffffff" opacity="0.5" />
    </>
  )
}

function UnknownArt({ id }: { id: IdFn }) {
  return (
    <>
      <defs>
        <ShadowDef id={id("shadow")} />
        <GlassDef id={id("glass")} />
        <SheenDef id={id("sheen")} />
        <LidDef id={id("lid")} />
        <linearGradient id={id("amber")} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="var(--cf-coin)" />
          <stop offset="0.42" stopColor="var(--cf-brass)" />
          <stop offset="0.8" stopColor="var(--cf-amber)" />
          <stop offset="1" stopColor="var(--cf-oak)" />
        </linearGradient>
        <clipPath id={id("jar-clip")}>
          <path d={JAR_PATH} />
        </clipPath>
      </defs>
      <ellipse cx="32" cy="59.8" rx="21.5" ry="3.6" fill={`url(#${id("shadow")})`} />
      <path data-part="jar" d={JAR_PATH} fill={`url(#${id("glass")})`} />
      {/* glowing amber contents clipped to the jar */}
      <g clipPath={`url(#${id("jar-clip")})`}>
        <path data-part="amber" d={AMBER_FILL_PATH} fill={`url(#${id("amber")})`} />
        <path
          d={AMBER_SURFACE_PATH}
          fill="none"
          stroke="var(--cf-frost)"
          strokeOpacity="0.65"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="25.4" cy="41.4" r="1.5" fill="var(--cf-frost)" opacity="0.55" />
        <circle cx="40.4" cy="46.4" r="1.1" fill="var(--cf-frost)" opacity="0.5" />
        <circle cx="24.4" cy="50.6" r="0.9" fill="var(--cf-frost)" opacity="0.45" />
        <circle cx="43.6" cy="39" r="0.8" fill="var(--cf-frost)" opacity="0.5" />
        <ellipse cx="32" cy="57.4" rx="13" ry="3.4" fill="var(--cf-walnut)" opacity="0.3" />
      </g>
      <path d={JAR_PATH} fill={`url(#${id("sheen")})`} />
      <path
        data-part="jar-outline"
        d={JAR_PATH}
        fill="none"
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.7"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M17.4 36.4 C17.4 31.4 19.6 27.6 23 25.6"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.82"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="17.2" cy="42.6" r="1.2" fill="#ffffff" opacity="0.6" />
      <SealedLid id={id} />
    </>
  )
}

function EmptyArt({ id }: { id: IdFn }) {
  return (
    <>
      <defs>
        <ShadowDef id={id("shadow")} />
        {/* empty amber-tinted glass */}
        <linearGradient id={id("amber-glass")} x1="0.12" y1="0" x2="0.88" y2="1">
          <stop offset="0" stopColor="#fff9ec" stopOpacity="0.95" />
          <stop offset="0.46" stopColor="var(--cf-frost)" stopOpacity="0.86" />
          <stop offset="1" stopColor="var(--cf-coin)" stopOpacity="0.78" />
        </linearGradient>
        <SheenDef id={id("sheen")} />
        <LidDef id={id("lid")} />
      </defs>
      <ellipse cx="32" cy="59.8" rx="21.5" ry="3.6" fill={`url(#${id("shadow")})`} />
      <path data-part="jar" d={JAR_PATH} fill={`url(#${id("amber-glass")})`} />
      <path d={JAR_PATH} fill={`url(#${id("sheen")})`} />
      <path
        data-part="jar-outline"
        d={JAR_PATH}
        fill="none"
        stroke="var(--cf-deepwood)"
        strokeOpacity="0.66"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M17.4 36.4 C17.4 31.4 19.6 27.6 23 25.6"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.82"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="17.2" cy="42.6" r="1.2" fill="#ffffff" opacity="0.6" />
      {/* blank parchment label plate — nothing in the jar */}
      <g data-part="label-plate">
        <rect
          x="19.6"
          y="32.6"
          width="24.8"
          height="17.6"
          rx="3.4"
          fill="var(--cf-parchment)"
          stroke="var(--cf-oak)"
          strokeOpacity="0.6"
          strokeWidth="1.1"
        />
        <rect
          x="21.4"
          y="34.4"
          width="21.2"
          height="14"
          rx="2.4"
          fill="none"
          stroke="var(--cf-brass)"
          strokeOpacity="0.65"
          strokeWidth="0.7"
        />
        <rect x="24.4" y="38.4" width="15.2" height="1.7" rx="0.85" fill="var(--cf-oak)" opacity="0.4" />
        <rect x="27.4" y="42.2" width="9.2" height="1.5" rx="0.75" fill="var(--cf-oak)" opacity="0.32" />
      </g>
      <SealedLid id={id} />
    </>
  )
}

function Artwork({ kind, accent, id }: { kind: ContainerKind; accent: Accent; id: IdFn }) {
  switch (kind) {
    case "solid":
      return <SolidArt id={id} />
    case "liquid":
      return <LiquidArt id={id} accent={accent} />
    case "gas":
      return <GasArt id={id} accent={accent} />
    case "unknown":
      return <UnknownArt id={id} />
    case "empty":
      return <EmptyArt id={id} />
  }
}

/**
 * 2D material container preview (design 04 §11.4, HVR §3): smooth, softly
 * shaded inline SVG illustrations — glazed bowl (solid), glass apothecary jar
 * with vapour swirls (gas), corked bulb flask with logo-tinted potion
 * (liquid), sealed amber jar (unknown), blank sealed amber-glass jar with an
 * empty label plate (empty) — with the rounded `LogoBadge` plaque mounted on
 * the front label slot (hidden for the empty jar). Gradients and palette
 * tokens only; no external assets.
 */
function ContainerPreview({
  type,
  logo,
  materialId,
  size = "md",
  empty = false,
  decorative = false,
  label,
  className,
  ...props
}: ContainerPreviewProps) {
  const kind = resolveKind(type, empty)
  const art = ART[kind]
  const resolvedLabel = label ?? art.label
  const accent = React.useMemo(() => resolveAccent(logo), [logo])
  // Sanitised `useId` keeps gradient/clip ids unique per mounted preview.
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const id: IdFn = (name) => `cf-cp-${uid}-${name}`

  return (
    <span
      data-slot="container-preview"
      data-container={kind}
      data-size={size}
      data-empty={kind === "empty" ? "true" : undefined}
      aria-hidden={decorative || undefined}
      className={cn("relative inline-flex shrink-0 align-middle", SIZE_CLASSES[size], className)}
      {...props}
    >
      <svg
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        focusable="false"
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : resolvedLabel}
        aria-hidden={decorative || undefined}
        className="block size-full overflow-visible"
      >
        <Artwork kind={kind} accent={accent} id={id} />
      </svg>
      {art.logo ? (
        <LogoBadge
          logo={logo}
          materialId={materialId}
          type={type}
          size="sm"
          decorative
          className="absolute"
          style={{
            left: pct(art.logo.x),
            top: pct(art.logo.y),
            width: pct(art.logo.w),
            height: pct(art.logo.w),
          }}
        />
      ) : null}
    </span>
  )
}

export { ContainerPreview }
