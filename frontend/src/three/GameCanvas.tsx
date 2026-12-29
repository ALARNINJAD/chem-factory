/**
 * GameCanvas — reusable R3F `<Canvas>` host for the in-app real-3D hub
 * (cozy-real direction; v2 GLB art kit).
 *
 * Pipeline:
 * - `<Canvas shadows gl={{ antialias:true, alpha:false, stencil:false,
 *   powerPreference:'high-performance' }} dpr={[1, 2]}
 *   camera={{ fov:32, near:0.1, far:60, position: HUB_POSE.pos }}
 *   style={{ touchAction:'none' }}>` — a crisp, antialiased, high-DPR
 *   picture. `onCreated` applies ACES Filmic tone mapping (exposure 1.08),
 *   sRGB output, `PCFSoftShadowMap` shadows and a lighter transmission buffer.
 * - `frameloop` is always `'never'`: `<FrameLimiter>` drives R3F's `advance`
 *   from its own rAF loop, capped at `MAX_FPS` (60) frames per second on any
 *   display refresh (120/144 Hz included), and stops entirely while paused /
 *   hidden / context-lost. A `ResizeObserver` is not needed for DPR anymore.
 * - `computeDpr(cssWidth, isMobile)` and its constants remain exported for
 *   backwards compatibility with the legacy pixel-pipeline tests; the canvas
 *   no longer uses them.
 * - Pauses when `paused` (host: covered stage / full-screen sheet), when the
 *   tab is hidden (`visibilitychange`), or while the WebGL context is lost.
 * - Context loss: `webglcontextlost` (preventDefault) shows a cozy DOM
 *   overlay — "The lanterns flickered out…" — with **Try again** (remounts the
 *   canvas through a React key; a fresh context) and **Switch to 2D**
 *   (`onSwitch2D`, default: navigate to `/play?mode=2d`).
 *   `webglcontextrestored` clears the overlay. `onFallbackReady` fires when
 *   the overlay takes over (host pauses robot playback etc.).
 * - `<RealHubScene>` receives every scene prop unchanged. `children` (drop
 *   rings, labels) and `chestChildren` (lazy coin island) each sit in their
 *   own error boundary + `<Suspense fallback={null}>` so a failing optional
 *   subtree never reaches R3F's rethrow boundary and never takes the hub down.
 * - Dev only: a `perfProbe` samples frame times through `useFrame` (never
 *   created or logged in production builds). Unmount disposes the Canvas root
 *   and every listener created here.
 */
import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"
import {
  Canvas,
  useFrame,
  useThree,
  type CameraProps,
  type GLProps,
  type RootState,
} from "@react-three/fiber"
import { cn } from "cn"

import type {
  InventoryExport,
  MarketExport,
  MixerSlot,
  MixersResponse,
  MixesResponse,
} from "@/api/types"
import type { Layer } from "@/stores/game.store"
import { RealHubScene } from "./real/RealHubScene"
import type { RealMixerWells } from "./real/RealMixerStation"
import type { RealPoseOverrides } from "./real/realCameraPoses"
import {
  REAL_DPR_RANGE,
  REAL_GL_PROPS,
  REAL_TONE_MAPPING_EXPOSURE,
  configureRealRenderer,
} from "./real/renderer"
import {
  CAMERA_FAR,
  CAMERA_FOV,
  CAMERA_NEAR,
  HUB_POSE,
  type CameraViewport,
} from "./cameraPoses"
import { createPerfProbe, type PerfProbe } from "./perfProbe"
import { FrameLimiter, MAX_FPS } from "./frameLimit"

// ── Legacy pixel-pipeline DPR helper (kept for backwards compatibility) ──────

/** Backing-store width budget on desktop stages (legacy pixel pipeline, F5). */
export const DPR_DESKTOP_TARGET_PX = 480
/** Backing-store width budget on mobile stages (legacy pixel pipeline, F5). */
export const DPR_MOBILE_TARGET_PX = 640
/** Lowest allowed pixel ratio (legacy low-DPR floor, F5). */
export const DPR_MIN = 0.35
/** Highest allowed pixel ratio of the legacy low-DPR helper. */
export const DPR_MAX = 1
/** Stage widths up to this many CSS px counted as mobile (legacy, §13.5). */
export const MOBILE_STAGE_MAX_PX = 640

/**
 * Legacy low-res pixel-pipeline DPR target:
 * `clamp((isMobile ? 640 : 480) / cssWidth, 0.35, 1)`.
 * Retained (and exported) only for backwards compatibility with existing
 * tests; the real-3D canvas always renders at `dpr={[1, 2]}`.
 */
export function computeDpr(cssWidth: number, isMobile: boolean): number {
  if (!Number.isFinite(cssWidth) || cssWidth <= 0) return DPR_MAX
  const target = isMobile ? DPR_MOBILE_TARGET_PX : DPR_DESKTOP_TARGET_PX
  const ratio = target / cssWidth
  if (!Number.isFinite(ratio)) return DPR_MAX
  return Math.min(DPR_MAX, Math.max(DPR_MIN, ratio))
}

// ── Renderer quality (ACES Filmic, sRGB, soft shadows) ───────────────────────

export { REAL_DPR_RANGE, REAL_TONE_MAPPING_EXPOSURE, configureRealRenderer }

/** Stable R3F prop objects (identity never changes between renders). */
const CANVAS_STYLE: CSSProperties = {
  touchAction: "none",
}
const GL_PROPS: GLProps = { ...REAL_GL_PROPS }
const CAMERA_POSITION: [number, number, number] = [
  HUB_POSE.pos[0],
  HUB_POSE.pos[1],
  HUB_POSE.pos[2],
]
const CAMERA_PROPS: CameraProps = {
  fov: CAMERA_FOV,
  near: CAMERA_NEAR,
  far: CAMERA_FAR,
  position: CAMERA_POSITION,
}

// ── Optional-subtree error boundary (no R3F rethrow) ─────────────────────────

interface SceneSlotBoundaryProps {
  children?: ReactNode
  /** When this value changes after a failure, the subtree is retried once. */
  resetKey?: unknown
}

interface SceneSlotBoundaryState {
  failed: boolean
}

/**
 * Error boundary for optional scene content mounted inside the R3F tree.
 * R3F's own Canvas boundary rethrows child errors into the DOM tree; catching
 * them here keeps a broken coin island / drag overlay from unmounting the hub.
 */
class SceneSlotBoundary extends Component<
  SceneSlotBoundaryProps,
  SceneSlotBoundaryState
> {
  state: SceneSlotBoundaryState = { failed: false }

  static getDerivedStateFromError(): SceneSlotBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    if (import.meta.env.DEV) {
      console.warn(
        "[GameCanvas] optional scene content failed; continuing without it.",
        error
      )
    }
  }

  componentDidUpdate(previous: SceneSlotBoundaryProps): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false })
    }
  }

  render(): ReactNode {
    return this.state.failed ? null : (this.props.children ?? null)
  }
}

/** Boundary + Suspense wrapper for an optional R3F subtree. */
function SceneSlot({
  children,
  resetKey,
}: {
  children?: ReactNode
  resetKey?: unknown
}) {
  if (children === null || children === undefined || children === false) {
    return null
  }
  return (
    <SceneSlotBoundary resetKey={resetKey}>
      <Suspense fallback={null}>{children}</Suspense>
    </SceneSlotBoundary>
  )
}

// ── Dev-only perf sampling ───────────────────────────────────────────────────

/** Calls `probe.tick(gl.info)` once per rendered frame (mounted in DEV only). */
function DevPerfSampler({ probe }: { probe: PerfProbe }) {
  const gl = useThree((state) => state.gl)
  useFrame(() => {
    probe.tick(gl.info)
  })
  return null
}

/**
 * Nudges R3F to render when the scene goes live again (paused / hidden /
 * context-lost → live). With `frameloop="never"` `invalidate()` is a harmless
 * no-op; `<FrameLimiter>` repaints on resume.
 */
function FrameLoopWake({ active }: { active: boolean }) {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    if (active) invalidate()
  }, [active, invalidate])
  return null
}

// ── Context-lost overlay (cozy, rounded, modern) ─────────────────────────────

const OVERLAY_PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-cf-amber px-5 font-body text-sm font-bold text-cf-walnut shadow-pixel transition-[transform,box-shadow,background-color] hover:bg-cf-brass active:translate-y-px"
const OVERLAY_SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-cf-oak/70 bg-cf-oak/80 px-5 font-body text-sm font-bold text-cf-parchment shadow-pixel transition-[transform,box-shadow,background-color] hover:bg-cf-oak active:translate-y-px"

/** Where the overlay's "Switch to 2D" goes when no `onSwitch2D` is supplied. */
export const HUB_2D_HREF = "/play?mode=2d"

/** Props of {@link ContextLostOverlay}. */
export interface ContextLostOverlayProps {
  /** Remount the canvas with a fresh WebGL context. */
  onRetry: () => void
  /** Switch to the 2D view (default: navigate to {@link HUB_2D_HREF}). */
  onSwitch2D?: () => void
}

/**
 * Cozy DOM fallback shown over the hub stage while the WebGL context is lost:
 * announced as an alert, never technical wording, 44 px targets, soft rounded
 * panel. Exported for component tests.
 */
export function ContextLostOverlay({
  onRetry,
  onSwitch2D,
}: ContextLostOverlayProps) {
  const titleId = useId()
  const handleSwitch2D = () => {
    if (onSwitch2D) {
      onSwitch2D()
      return
    }
    if (typeof window !== "undefined") window.location.assign(HUB_2D_HREF)
  }
  return (
    <div
      data-slot="game-canvas-fallback"
      role="alert"
      aria-labelledby={titleId}
      className="absolute inset-0 z-20 flex items-center justify-center bg-cf-stage/90 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-2xl border border-cf-oak/50 bg-cf-deepwood/95 p-5 text-center shadow-hard">
        <p
          id={titleId}
          className="font-display text-lg leading-snug text-cf-brass"
        >
          The lanterns flickered out…
        </p>
        <p className="mt-2 font-body text-sm leading-relaxed text-cf-parchment/90">
          3D took a nap. Your workshop is safe — try again, or keep playing in
          the cozy 2D view.
        </p>
        <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row">
          <button type="button" onClick={onRetry} className={OVERLAY_PRIMARY}>
            Try again
          </button>
          <button
            type="button"
            onClick={handleSwitch2D}
            className={OVERLAY_SECONDARY}
          >
            Switch to 2D
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Props ────────────────────────────────────────────────────────────────────

/** Props of {@link GameCanvas}. Scene props are forwarded to `<RealHubScene>`. */
export interface GameCanvasProps {
  /** Extra scene-space content rendered last (drop-zone rings, labels). */
  children?: ReactNode
  /** Wrapper class names (size the stage with `h-full w-full` by default). */
  className?: string
  /** Active overlay layer: drives camera pose, selection, chest open state. */
  layer: Layer
  /** Reduced motion: camera cuts, no sway / robot travel / bubbles / bob. */
  reducedMotion: boolean
  /** Host pause: covered stage / full-screen sheet open (hidden tab is automatic). */
  paused?: boolean
  /** Layout mode for responsive camera framing (default `desktop`). */
  viewport?: CameraViewport
  /** World drag in progress: pointer parallax is disabled (CameraRig). */
  dragging?: boolean
  /** `GET /api/inventory/export` (raw or normalized). */
  inventory?: InventoryExport | null
  /** `GET /api/market/export` (raw or normalized). */
  market?: MarketExport | null
  /** `GET /api/mixers`. */
  mixers?: MixersResponse | null
  /** `GET /api/mixer` (raw or normalized). */
  mixes?: MixesResponse | null
  /** Explicit per-slot finishing override (omitted → derived from the clock). */
  finishing?: Partial<Record<MixerSlot, boolean>>
  /** Robot walk active (queue sets this while `robot.playingId !== null`). */
  robotPlaying?: boolean
  /** Remount key for the robot so a new walk restarts from the hatch. */
  robotKey?: number | string
  /** Optional R3F clock start time (seconds) forwarded to the robot. */
  robotStartedAt?: number
  /** Playback speed multiplier forwarded to the robot (default 1). */
  robotSpeed?: number
  /** Hide the robot regardless of `robotPlaying` (default true → shown). */
  robotVisible?: boolean
  /** Fired once when the robot walk ends (or instantly under reduced motion). */
  onRobotEnd?: () => void
  /** World hotspot callback for interactive shelf bays. */
  onBayHotspot?: (section: number) => void
  /** World click on the chest; DOM plates stay primary. */
  onChestOpen?: () => void
  /** Offering-vessel contents (ingredient A / B) per owned mixer station. */
  mixerWells?: Partial<Record<MixerSlot, RealMixerWells>>
  /** World click on an owned/locked mixer station (pedestal, cauldron, wells, lever). */
  onMixerHotspot?: (slot: MixerSlot) => void
  /** World click on the market stall / display shelf / SELL table. */
  onMarketHotspot?: () => void
  /** World click on the discovery board. */
  onDiscoveryHotspot?: () => void
  /** World click on the wall banner / sign. */
  onBannerHotspot?: () => void
  /** Optional close-up camera overrides per pose id (refined framing). */
  cameraOverrides?: RealPoseOverrides
  /** Camera damping rate (1/s, default 5) — raise for snappier close-up flights. */
  cameraLambda?: number
  /** Coin count hint for the open chest (0 = visibly empty; omitted = lit). */
  chestCoins?: number
  /** Lazy coin island mounted at the chest mouth; isolated boundary. */
  chestChildren?: ReactNode
  /**
   * "Switch to 2D" action on the context-lost overlay (omitting it falls back
   * to navigating to `/play?mode=2d` directly).
   */
  onSwitch2D?: () => void
  /**
   * Fired when the WebGL context is lost and the cozy fallback overlay takes
   * over (host pauses robot playback / announces the fallback state).
   */
  onFallbackReady?: () => void
}

// ── Component ────────────────────────────────────────────────────────────────

/** Reusable real-3D hub canvas: ACES + soft shadows, pause, context-loss fallback, dev perf. */
export function GameCanvas({
  children,
  className,
  layer,
  reducedMotion,
  paused = false,
  viewport = "desktop",
  dragging = false,
  inventory,
  market,
  mixers,
  mixes,
  finishing,
  robotPlaying = false,
  robotKey,
  robotStartedAt,
  robotSpeed,
  robotVisible,
  onRobotEnd,
  onBayHotspot,
  onChestOpen,
  mixerWells,
  onMixerHotspot,
  onMarketHotspot,
  onDiscoveryHotspot,
  onBannerHotspot,
  cameraOverrides,
  cameraLambda,
  chestCoins,
  chestChildren,
  onSwitch2D,
  onFallbackReady,
}: GameCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null)
  const [canvasKey, setCanvasKey] = useState(0)
  const [contextLost, setContextLost] = useState(false)
  const [hidden, setHidden] = useState<boolean>(
    () => typeof document !== "undefined" && document.hidden === true
  )

  // Latest fallback callback without re-subscribing the canvas listeners.
  const onFallbackReadyRef = useRef(onFallbackReady)
  useEffect(() => {
    onFallbackReadyRef.current = onFallbackReady
  }, [onFallbackReady])

  // Pause the frameloop while the tab is hidden.
  useEffect(() => {
    if (typeof document === "undefined") return
    const update = () => setHidden(document.hidden === true)
    update()
    document.addEventListener("visibilitychange", update)
    return () => document.removeEventListener("visibilitychange", update)
  }, [])

  // WebGL context lost / restored on the live canvas element.
  useEffect(() => {
    if (!canvasEl) return
    const handleLost = (event: Event) => {
      // Allow the browser to restore the context later (`webglcontextrestored`).
      event.preventDefault()
      setContextLost(true)
      onFallbackReadyRef.current?.()
    }
    const handleRestored = () => setContextLost(false)
    canvasEl.addEventListener("webglcontextlost", handleLost, false)
    canvasEl.addEventListener("webglcontextrestored", handleRestored, false)
    return () => {
      canvasEl.removeEventListener("webglcontextlost", handleLost, false)
      canvasEl.removeEventListener(
        "webglcontextrestored",
        handleRestored,
        false
      )
    }
  }, [canvasEl])

  // Dev-only perf probe (never created in production builds).
  const perfProbe = useMemo<PerfProbe | null>(
    () => (import.meta.env.DEV ? createPerfProbe() : null),
    []
  )
  useEffect(() => {
    if (!perfProbe) return
    perfProbe.start()
    return () => perfProbe.stop()
  }, [perfProbe])

  const handleCreated = useCallback((state: RootState) => {
    const canvas = state.gl.domElement
    // The canvas is decorative; every label/plate is a DOM control (F8).
    canvas.setAttribute("aria-hidden", "true")
    configureRealRenderer(state.gl)
    setCanvasEl(canvas)
  }, [])

  const handleRetry = useCallback(() => {
    perfProbe?.reset()
    setCanvasEl(null)
    setContextLost(false)
    setCanvasKey((key) => key + 1)
  }, [perfProbe])

  const loopPaused = paused || hidden || contextLost
  const chestOpen = layer.kind === "chest"

  return (
    <div
      ref={containerRef}
      data-slot="game-canvas"
      data-context-lost={contextLost ? "true" : undefined}
      className={cn(
        "relative h-full w-full overflow-hidden bg-cf-stage",
        className
      )}
    >
      <Canvas
        key={canvasKey}
        gl={GL_PROPS}
        dpr={REAL_DPR_RANGE}
        camera={CAMERA_PROPS}
        frameloop="never"
        style={CANVAS_STYLE}
        onCreated={handleCreated}
      >
        <RealHubScene
          layer={layer}
          reducedMotion={reducedMotion}
          paused={loopPaused}
          viewport={viewport}
          dragging={dragging}
          inventory={inventory}
          market={market}
          mixers={mixers}
          mixes={mixes}
          finishing={finishing}
          robotPlaying={robotPlaying}
          robotKey={robotKey}
          robotStartedAt={robotStartedAt}
          robotSpeed={robotSpeed}
          robotVisible={robotVisible}
          onRobotEnd={onRobotEnd}
          onBayHotspot={onBayHotspot}
          onChestOpen={onChestOpen}
          mixerWells={mixerWells}
          onMixerHotspot={onMixerHotspot}
          onMarketHotspot={onMarketHotspot}
          onDiscoveryHotspot={onDiscoveryHotspot}
          onBannerHotspot={onBannerHotspot}
          cameraOverrides={cameraOverrides}
          cameraLambda={cameraLambda}
          chestChildren={
            <SceneSlot resetKey={chestOpen}>{chestChildren}</SceneSlot>
          }
          chestCoins={chestCoins}
        >
          <SceneSlot resetKey={layer.kind}>{children}</SceneSlot>
        </RealHubScene>
        <FrameLoopWake active={!loopPaused} />
        {/* 60 fps cap: sole driver of R3F `advance` (frameloop stays "never"). */}
        <FrameLimiter active={!loopPaused} fps={MAX_FPS} />
        {perfProbe ? <DevPerfSampler probe={perfProbe} /> : null}
      </Canvas>

      {contextLost ? (
        <ContextLostOverlay onRetry={handleRetry} onSwitch2D={onSwitch2D} />
      ) : null}
    </div>
  )
}

export default GameCanvas
