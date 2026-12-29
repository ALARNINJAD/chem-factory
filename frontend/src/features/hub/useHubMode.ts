/**
 * Hub display-mode controller (design 04 §13.3, §4.1, UX §5–§6; FE-2h).
 *
 * Mode lives in the URL (`/play?mode=2d`) and mirrors into the game store
 * (`setMode`) so the robot queue and scene read one truth:
 *
 * - `/play?mode=2d` → 2D workbench, always.
 * - `/play` without WebGL2, or with Save-Data (`prefersReducedData()`) →
 *   2D + URL normalised to `/play?mode=2d` (replace) and a one-time toast
 *   "3D isn’t available here, so we opened your 2D workshop.".
 * - 3D chunk load failure (`fallbackTo2D("chunk")`) → 2D + same URL.
 * - `try3D()` → `/play` only when WebGL2 is available (explicit choice also
 *   overrides Save-Data for this mount); returns `false` otherwise.
 * - `switchTo2D()` → `/play?mode=2d` (PlayerMenu / context-lost overlay).
 *
 * `booting` is `true` for the first commit only (capability probe + URL
 * normalisation), so `PlayPage` shows its poster instead of flashing a mode.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"

import { showToast } from "@/components/ui/use-toast"
import { hasWebGL2, prefersReducedData } from "@/lib/webgl"
import { useGameStore, type GameMode } from "@/stores/game.store"

/** URL search value that selects the 2D workbench. */
export const HUB_2D_QUERY = "?mode=2d"
/** Cookie-free, single-page URL of the 2D workbench. */
export const HUB_2D_PATH = `/play${HUB_2D_QUERY}`
/** 3D hub URL. */
export const HUB_3D_PATH = "/play"

/** Toast shown when the hub auto-opens in 2D because 3D is unavailable. */
export const HUB_AUTO_2D_TOAST =
  "3D isn’t available here, so we opened your 2D workshop."
/** Toast detail shown when the 3D chunk fails to load and the hub falls back to 2D. */
export const HUB_CHUNK_FALLBACK_TOAST =
  "Your workshop is open in the cozy 2D view."

/** Pure inputs of {@link resolveHubMode}. */
export interface HubModeInputs {
  /** URL carries `?mode=2d`. */
  urlMode2d: boolean
  /** `hasWebGL2()` capability probe. */
  webgl2: boolean
  /** `prefersReducedData()` (Save-Data). */
  reducedData: boolean
  /** The player explicitly chose "Try 3D" this mount (overrides Save-Data only). */
  prefer3D?: boolean
  /** The 3D chunk failed to load / the host forced the fallback. */
  chunkFailed?: boolean
}

/** Pure mode decision (never both 3D and Save-Data unless the player chose it). */
export function resolveHubMode(inputs: HubModeInputs): GameMode {
  if (inputs.urlMode2d || inputs.chunkFailed === true) return "2d"
  if (!inputs.webgl2) return "2d"
  if (inputs.reducedData && inputs.prefer3D !== true) return "2d"
  return "3d"
}

/**
 * True when `/play` should be rewritten to `/play?mode=2d`: the hub would
 * open in 2D on its own (no WebGL2, or Save-Data without an explicit choice)
 * and the URL does not carry `?mode=2d` yet.
 */
export function shouldNormalizeTo2DUrl(inputs: HubModeInputs): boolean {
  if (inputs.urlMode2d) return false
  if (resolveHubMode(inputs) !== "2d") return false
  // A chunk failure sets the URL itself in `fallbackTo2D`, never via this effect.
  return inputs.chunkFailed !== true
}

/** `true` when the player may attempt 3D ("Try 3D" enabled). */
export function canTry3D(webgl2: boolean): boolean {
  return webgl2 === true
}

export interface HubModeController {
  /** Resolved mode for this commit (URL + capabilities + fallback state). */
  mode: GameMode
  /** `hasWebGL2()` probe result (cached by lib/webgl). */
  webgl2: boolean
  /** `prefersReducedData()` (Save-Data) probe result. */
  reducedData: boolean
  /** True until the first capability/URL effect has run (poster gate). */
  booting: boolean
  /** True when 3D cannot run here (no WebGL2). */
  forced2D: boolean
  /** Manual switch to 2D (`/play?mode=2d`, replace). */
  switchTo2D: () => void
  /** Explicit opt-in to 3D (`/play`, replace); `false` without WebGL2. */
  try3D: () => boolean
  /** 3D chunk failure / host fallback → 2D + URL replace (+ optional toast). */
  fallbackTo2D: (reason?: "chunk" | "context", options?: { silent?: boolean }) => void
}

/**
 * Hub mode hook. Must be called inside a Router (`useSearchParams` /
 * `useNavigate`); PlayPage calls it once and passes the controller down.
 */
export function useHubMode(): HubModeController {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const urlMode2d = searchParams.get("mode") === "2d"

  const [capabilities] = useState(() => ({
    webgl2: hasWebGL2(),
    reducedData: prefersReducedData(),
  }))
  const [prefer3D, setPrefer3D] = useState(false)
  const [chunkFailed, setChunkFailed] = useState(false)
  const [booting, setBooting] = useState(true)

  const setStoreMode = useGameStore((state) => state.setMode)

  const inputs: HubModeInputs = useMemo(
    () => ({
      urlMode2d,
      webgl2: capabilities.webgl2,
      reducedData: capabilities.reducedData,
      prefer3D,
      chunkFailed,
    }),
    [urlMode2d, capabilities.webgl2, capabilities.reducedData, prefer3D, chunkFailed]
  )
  const mode = resolveHubMode(inputs)

  // Mirror the URL/capability decision into the game store (`robot` queue reads it).
  useEffect(() => {
    setStoreMode(mode)
  }, [mode, setStoreMode])

  // First commit: normalise the URL when 3D is unavailable, then lift boot gate
  // (async so the very first paint is the boot poster, never a mode flash).
  // The ref keeps StrictMode's double effect from navigating/toasting twice.
  const normalizedRef = useRef(false)
  useEffect(() => {
    if (!normalizedRef.current && shouldNormalizeTo2DUrl(inputs)) {
      normalizedRef.current = true
      navigate(HUB_2D_PATH, { replace: true })
      showToast({ id: "hub-auto-2d", title: HUB_AUTO_2D_TOAST, type: "info" })
    }
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) setBooting(false)
    })
    return () => {
      cancelled = true
    }
    // Runs once per capability decision; later changes are user actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The URL switched from 2D back to 3D (e.g. "Try 3D" from the 2D workbench
  // via the store/navigate, including under Save-Data): explicit opt-in and a
  // fresh 3D attempt (clears a previous chunk fallback).
  const previousUrlMode2dRef = useRef(urlMode2d)
  useEffect(() => {
    const previous = previousUrlMode2dRef.current
    previousUrlMode2dRef.current = urlMode2d
    if (previous && !urlMode2d) {
      setPrefer3D(true)
      setChunkFailed(false)
    }
  }, [urlMode2d])

  const switchTo2D = useCallback(() => {
    setPrefer3D(false)
    setStoreMode("2d")
    navigate(HUB_2D_PATH, { replace: true })
  }, [navigate, setStoreMode])

  const try3D = useCallback((): boolean => {
    if (!canTry3D(capabilities.webgl2)) return false
    setPrefer3D(true)
    setChunkFailed(false)
    setStoreMode("3d")
    navigate(HUB_3D_PATH, { replace: true })
    return true
  }, [capabilities.webgl2, navigate, setStoreMode])

  const fallbackTo2D = useCallback(
    (reason: "chunk" | "context" = "chunk", options?: { silent?: boolean }) => {
      setChunkFailed(true)
      setPrefer3D(false)
      setStoreMode("2d")
      navigate(HUB_2D_PATH, { replace: true })
      if (reason === "chunk" && options?.silent !== true) {
        showToast({
          title: "3D took a nap.",
          description: HUB_CHUNK_FALLBACK_TOAST,
          type: "info",
        })
      }
    },
    [navigate, setStoreMode]
  )

  return useMemo<HubModeController>(
    () => ({
      mode,
      webgl2: capabilities.webgl2,
      reducedData: capabilities.reducedData,
      booting,
      forced2D: !capabilities.webgl2,
      switchTo2D,
      try3D,
      fallbackTo2D,
    }),
    [
      mode,
      capabilities.webgl2,
      capabilities.reducedData,
      booting,
      switchTo2D,
      try3D,
      fallbackTo2D,
    ]
  )
}

export default useHubMode
