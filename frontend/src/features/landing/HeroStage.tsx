/**
 * Landing hero stage (cozy-real direction).
 *
 * Renders the v2 poster art immediately as `<picture>` (`landing-hero.webp`
 * on narrow screens, `landing-hero.png` otherwise — both optional remote files
 * resolved from `env.assetBaseUrl` through `posterFallback`). Missing or
 * failed art swaps in a clean, non-pixel fallback: a dark warm gradient with a
 * smooth vector diorama illustration (glowing cauldron, shelf bottles, striped
 * awning, hanging lantern) and a serif “Chem Factory” wordmark, with the same
 * alt text, so the landing page never breaks and never depends on the image to
 * be usable.
 *
 * Framing: the hero art is 16:9 with the diorama in its right 58 % and a dark
 * copy-safe left 42 %, while this stage sits in the right column (near-square
 * on desktop, 16:10 below the copy on mobile). `object-right` keeps the
 * diorama in view and lets only the dark copy-safe band crop away.
 *
 * FE-2g hook point: pass the lazy `HeroScene` (WebGL2 && !reducedMotion &&
 * !saveData) through `heroSlot` — it is layered on top of the poster, which
 * stays underneath as the loading and failure state. This module must never
 * import `three` / `@react-three/*` so the landing chunk stays light.
 */

import * as React from "react"
import { cn } from "cn"

import { heroPosterSources } from "@/assets/posterFallback"

export interface HeroStageProps
  extends Omit<React.ComponentProps<"div">, "children"> {
  /**
   * Optional animated hero layered over the poster (lazy `HeroScene`).
   * Decorative only: wrapped in an `aria-hidden` overlay, never blocks the
   * CTAs. When omitted (default, reduced motion, Save-Data, no WebGL2) the
   * poster alone is shown.
   */
  heroSlot?: React.ReactNode
}

/** Bottle silhouettes on the fallback shelf (smooth vector shapes). */
const FALLBACK_BOTTLES = [
  { x: 66, h: 36, fill: "#38b6ff" },
  { x: 92, h: 28, fill: "#8fc46b" },
  { x: 118, h: 42, fill: "#e05a7a" },
  { x: 144, h: 32, fill: "#f2b33d" },
] as const

/**
 * Clean CSS/SVG fallback (never pixel art): warm radial gradient stage with a
 * smooth vector diorama — glowing cauldron on its pedestal, potion shelf,
 * striped market awning, hanging lantern and drifting motes — plus a serif
 * “Chem Factory” wordmark rendered as HTML. The SVG stays text-free and
 * smoothly anti-aliased (no `shape-rendering="crispEdges"`).
 */
function PosterFallback({
  alt,
  showWordmark = true,
  bare = false,
}: {
  alt: string
  /** Hidden while the live 3D hero overlays the poster (no ghost text through the mask). */
  showWordmark?: boolean
  /** Plain dark gradient only — used behind the live 3D hero so nothing ghosts through its mask. */
  bare?: boolean
}) {
  if (bare) {
    return (
      <div
        data-slot="poster-fallback"
        role="img"
        aria-label={alt}
        className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_60%_40%,#1b1628_0%,#0d0b14_55%,#07060b_100%)]"
      />
    )
  }
  return (
    <div
      data-slot="poster-fallback"
      role="img"
      aria-label={alt}
      className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_60%_34%,#5a361d_0%,#2a1a11_48%,#120b07_100%)]"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 480 320"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
      >
        <defs>
          <radialGradient id="cf-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffd98a" stopOpacity="0.85" />
            <stop offset="45%" stopColor="#f2a53d" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#f2a53d" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="cf-brew" cx="50%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#9ff3e2" />
            <stop offset="55%" stopColor="#2fa898" />
            <stop offset="100%" stopColor="#17615c" />
          </radialGradient>
          <linearGradient id="cf-floor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5c3b22" />
            <stop offset="100%" stopColor="#22140c" />
          </linearGradient>
          <linearGradient id="cf-iron" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4a474e" />
            <stop offset="60%" stopColor="#2b292e" />
            <stop offset="100%" stopColor="#19171b" />
          </linearGradient>
          <linearGradient id="cf-wood" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8a5a35" />
            <stop offset="100%" stopColor="#4a2c18" />
          </linearGradient>
          <linearGradient id="cf-cloth" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f3e7d3" />
            <stop offset="100%" stopColor="#d9c7a9" />
          </linearGradient>
          <linearGradient id="cf-stripe" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d98a4c" />
            <stop offset="100%" stopColor="#b5602c" />
          </linearGradient>
          <linearGradient id="cf-gold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffe9a8" />
            <stop offset="100%" stopColor="#c98a2e" />
          </linearGradient>
          <filter id="cf-soft" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          <filter id="cf-soft-sm" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>

        {/* Warm wall wash + floor. */}
        <rect x="0" y="0" width="480" height="320" fill="transparent" />
        <ellipse cx="255" cy="160" rx="210" ry="150" fill="url(#cf-glow)" opacity="0.32" />
        <rect x="0" y="226" width="480" height="94" fill="url(#cf-floor)" />
        <ellipse cx="250" cy="248" rx="210" ry="34" fill="#0f0906" opacity="0.55" filter="url(#cf-soft)" />

        {/* Hanging lantern with warm halo. */}
        <g data-part="lantern">
          <circle cx="248" cy="54" r="44" fill="url(#cf-glow)" opacity="0.8" />
          <line x1="248" y1="0" x2="248" y2="36" stroke="#c9964a" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M230 46 Q248 28 266 46 L262 50 L234 50 Z" fill="url(#cf-gold)" />
          <circle cx="248" cy="60" r="11" fill="#ffd98a" filter="url(#cf-soft-sm)" />
          <circle cx="248" cy="60" r="9" fill="#ffe6ad" />
          <path d="M234 72 Q248 84 262 72" fill="none" stroke="#c9964a" strokeWidth="3" strokeLinecap="round" />
        </g>

        {/* Ingredient shelf on the left wall. */}
        <g data-part="shelf">
          <rect x="44" y="118" width="128" height="10" rx="4" fill="url(#cf-wood)" />
          <rect x="52" y="128" width="10" height="88" rx="3" fill="#4a2c18" />
          <rect x="154" y="128" width="10" height="88" rx="3" fill="#4a2c18" />
          <rect x="44" y="200" width="128" height="10" rx="4" fill="url(#cf-wood)" />
          {FALLBACK_BOTTLES.map((bottle) => (
            <g key={bottle.x}>
              <rect
                x={bottle.x - 1}
                y={118 - bottle.h - 8}
                width="26"
                height={bottle.h + 8}
                rx="9"
                fill="#bfe9ff"
                fillOpacity="0.22"
                stroke="#dff4ff"
                strokeOpacity="0.55"
                strokeWidth="1.4"
              />
              <rect
                x={bottle.x + 3}
                y={118 - bottle.h * 0.62}
                width="18"
                height={bottle.h * 0.62 - 2}
                rx="7"
                fill={bottle.fill}
                fillOpacity="0.9"
              />
              <rect x={bottle.x + 7} y={118 - bottle.h - 16} width="10" height="9" rx="3" fill="#b58b5d" />
            </g>
          ))}
        </g>

        {/* Glowing cauldron on its stone pedestal (centerpiece). */}
        <g data-part="cauldron">
          <ellipse cx="246" cy="252" rx="74" ry="16" fill="#0d0806" opacity="0.6" filter="url(#cf-soft-sm)" />
          <path d="M204 236 L288 236 L280 260 Q246 270 212 260 Z" fill="#6f685e" />
          <rect x="198" y="228" width="96" height="12" rx="6" fill="#8a8378" />
          <circle cx="246" cy="196" r="72" fill="#2fa898" opacity="0.4" filter="url(#cf-soft)" />
          <path d="M180 180 Q182 236 246 238 Q310 236 312 180 Z" fill="url(#cf-iron)" />
          <ellipse cx="246" cy="180" rx="67" ry="15" fill="#4a474e" />
          <ellipse cx="246" cy="180" rx="56" ry="10" fill="url(#cf-brew)" />
          <circle cx="228" cy="177" r="5" fill="#c8fff4" opacity="0.85" />
          <circle cx="258" cy="174" r="7" fill="#a8f5e6" opacity="0.8" />
          <circle cx="272" cy="181" r="4" fill="#c8fff4" opacity="0.75" />
          <circle cx="244" cy="170" r="4.5" fill="#d9fff8" opacity="0.7" />
          <path d="M176 168 Q180 156 190 158" fill="none" stroke="#c9964a" strokeWidth="5" strokeLinecap="round" />
          <path d="M316 168 Q312 156 302 158" fill="none" stroke="#c9964a" strokeWidth="5" strokeLinecap="round" />
          <circle cx="246" cy="181" r="66" fill="none" stroke="url(#cf-gold)" strokeWidth="3" opacity="0.9" />
        </g>

        {/* Striped market stall on the right. */}
        <g data-part="stall">
          <rect x="352" y="150" width="9" height="92" rx="3" fill="#4a2c18" />
          <rect x="438" y="150" width="9" height="92" rx="3" fill="#4a2c18" />
          <rect x="342" y="204" width="116" height="14" rx="5" fill="url(#cf-wood)" />
          <rect x="350" y="218" width="100" height="34" rx="5" fill="#5d3a20" />
          <rect x="362" y="228" width="34" height="16" rx="3" fill="#7c5029" />
          <rect x="404" y="228" width="34" height="16" rx="3" fill="#7c5029" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <path
              key={i}
              d={`M${338 + i * 20} 150 Q${348 + i * 20} 122 ${358 + i * 20} 150 L${358 + i * 20} 170 Q${348 + i * 20} 180 ${338 + i * 20} 170 Z`}
              fill={i % 2 === 0 ? "url(#cf-cloth)" : "url(#cf-stripe)"}
            />
          ))}
          <rect x="336" y="168" width="122" height="5" rx="2.5" fill="#c9964a" opacity="0.85" />
          <rect x="388" y="206" width="20" height="12" rx="4" fill="#e08a2c" opacity="0.9" />
        </g>

        {/* Drifting warm motes. */}
        <g fill="#ffe2a6">
          <circle cx="150" cy="86" r="2.2" opacity="0.7" />
          <circle cx="322" cy="96" r="1.8" opacity="0.6" />
          <circle cx="210" cy="120" r="1.5" opacity="0.55" />
          <circle cx="296" cy="136" r="2" opacity="0.6" />
          <circle cx="110" cy="160" r="1.6" opacity="0.45" />
        </g>
      </svg>

      {/* Serif wordmark + vignette (HTML, not baked into the SVG). */}
      {showWordmark ? (
        <div className="absolute inset-x-0 bottom-0 flex justify-center p-5 sm:justify-end sm:p-7 lg:justify-center">
          <p className="font-display text-3xl font-semibold tracking-wide text-cf-brass drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:text-4xl">
            Chem Factory
          </p>
        </div>
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_42%,rgba(14,8,5,0.62)_100%)]"
      />
    </div>
  )
}

/**
 * Full-bleed hero stage. The poster fills the box (`object-cover`,
 * `object-right`) and the optional `heroSlot` overlays it; the box itself is
 * sized by the caller (`aspect-[16/10]` on mobile, stretched column on
 * desktop).
 */
export function HeroStage({
  heroSlot,
  className,
  ...props
}: HeroStageProps) {
  const [failed, setFailed] = React.useState(false)
  const sources = heroPosterSources()

  return (
    <div
      data-slot="hero-stage"
      className={cn("relative isolate overflow-hidden bg-cf-walnut", className)}
      {...props}
    >
      {failed ? (
        <PosterFallback alt={sources.alt} showWordmark={!heroSlot} bare={Boolean(heroSlot)} />
      ) : (
        <picture data-slot="hero-picture" className="absolute inset-0 block">
          <source
            srcSet={sources.webp}
            media={sources.media}
            type="image/webp"
          />
          <img
            data-slot="hero-poster"
            src={sources.png}
            alt={sources.alt}
            width={2560}
            height={1440}
            draggable={false}
            decoding="async"
            fetchPriority="high"
            className="h-full w-full object-cover object-right select-none"
            onError={() => setFailed(true)}
          />
        </picture>
      )}
      {heroSlot ? (
        <div
          data-slot="hero-scene-slot"
          aria-hidden="true"
          className="absolute inset-0"
          // Soft radial mask blends the live 3D canvas into the page so the
          // dark-fantasy diorama floats without a hard canvas edge.
          style={{
            WebkitMaskImage:
              "radial-gradient(ellipse 74% 72% at 52% 48%, #000 56%, transparent 100%)",
            maskImage:
              "radial-gradient(ellipse 74% 72% at 52% 48%, #000 56%, transparent 100%)",
          }}
        >
          {heroSlot}
        </div>
      ) : null}
    </div>
  )
}
