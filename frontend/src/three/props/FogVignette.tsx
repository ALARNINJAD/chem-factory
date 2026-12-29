/**
 * FogVignette — CSS vignette overlay framing the 3D stage (design 04 F5,
 * §7.2, §13.1; AM §2.2).
 *
 * Renders `game/v1/ui/fog-vignette.png` (512×288, `#120B07` 0 → 85 % alpha)
 * via `assetUrlFor("fogVignette")` over a CSS `radial-gradient` fallback.
 * The gradient is always painted on the container; when the PNG fails to load
 * (MinIO down, missing key) the `<img>` is dropped and the gradient remains —
 * no console noise, no layout shift. `pointer-events: none`, `aria-hidden`.
 *
 * Coordinates: absolutely fills the stage container (`inset-0`). The default
 * `zIndex` (5) keeps it above the canvas and below DOM plates (use z ≥ 10).
 */
import { useState, type CSSProperties } from "react"

import { assetUrlFor } from "@/assets/manifest"

/** CSS radial-gradient fallback (Stage Shadow `#120B07` fading to clear). */
export const FOG_VIGNETTE_FALLBACK_GRADIENT =
  "radial-gradient(ellipse 74% 70% at 50% 46%, rgba(18, 11, 7, 0) 40%, rgba(18, 11, 7, 0.32) 70%, rgba(18, 11, 7, 0.84) 100%)"

export interface FogVignetteProps {
  className?: string
  style?: CSSProperties
  /** Stack order inside the stage container (default 5). */
  zIndex?: number
}

export function FogVignette({
  className,
  style,
  zIndex = 5,
}: FogVignetteProps) {
  const [failed, setFailed] = useState(false)
  const src = assetUrlFor("fogVignette")

  return (
    <div
      aria-hidden="true"
      data-fog-vignette=""
      data-vignette-source={failed ? "fallback" : "image"}
      className={
        className
          ? `pointer-events-none absolute inset-0 select-none ${className}`
          : "pointer-events-none absolute inset-0 select-none"
      }
      style={{
        backgroundImage: FOG_VIGNETTE_FALLBACK_GRADIENT,
        zIndex,
        ...style,
      }}
    >
      {failed ? null : (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => setFailed(true)}
          className="pointer-events-none block h-full w-full object-cover select-none"
        />
      )}
    </div>
  )
}

export default FogVignette
