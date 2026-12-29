/**
 * Landing hero poster sources (cozy-real direction; v2 art kit).
 *
 * The hero art is optional remote art: `<picture>` prefers
 * `landing/v2/images/landing-hero.webp` on narrow screens and falls back to
 * `landing/v2/images/landing-hero.png` everywhere else. Both URLs resolve from
 * `env.assetBaseUrl` (trailing slashes stripped) so the real-3D hero
 * screenshot can be uploaded to MinIO under `landing/v2/images/` without a
 * code change.
 *
 * The legacy `landing/v1` pixel-art posters are no longer referenced. When a
 * file is missing or MinIO is offline the `<img>` fires `error` and
 * `HeroStage` renders a clean warm gradient + serif wordmark fallback — the
 * page never depends on remote art to work.
 */

import { env } from "@/lib/env"

/** Alt text shared by the `<img>` poster and the CSS/SVG fallback. */
export const HERO_ALT_TEXT =
  "Cozy alchemist workshop with a glowing cauldron, potion shelves and a striped market stall."

/** Media query that selects the compact WebP source. */
export const HERO_SMALL_MEDIA = "(max-width: 900px)"

/** MinIO object keys of the v2 hero poster (uploaded after QA). */
export const HERO_POSTER_KEYS = {
  webp: "landing/v2/images/landing-hero.webp",
  png: "landing/v2/images/landing-hero.png",
} as const

export interface HeroPosterSources {
  /** WebP poster for narrow viewports (`<source type="image/webp">`). */
  webp: string
  /** PNG fallback (`<img src>`), also the full-size poster. */
  png: string
  /** Shared accessible description for the poster / fallback. */
  alt: string
  /** Media query attached to the WebP `<source>`. */
  media: string
}

/** Joins the live asset base URL with a poster key (never doubles slashes). */
function assetKeyUrl(key: string): string {
  return `${env.assetBaseUrl.replace(/\/+$/, "")}/${key}`
}

/**
 * Resolves the landing poster URLs against the live `env.assetBaseUrl`
 * (resolved on every call, so tests can `vi.stubEnv` and `HeroStage` always
 * renders the current configuration).
 */
export function heroPosterSources(): HeroPosterSources {
  return {
    webp: assetKeyUrl(HERO_POSTER_KEYS.webp),
    png: assetKeyUrl(HERO_POSTER_KEYS.png),
    alt: HERO_ALT_TEXT,
    media: HERO_SMALL_MEDIA,
  }
}
