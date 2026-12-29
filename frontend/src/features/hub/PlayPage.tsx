/**
 * PlayPage — `/play` entry (design 04 §4.1, §12.4, §13.3; UX §3.4, §6.1;
 * FE-2h). Rendered as the index child of `<RequireAuth>`.
 *
 * Responsibilities:
 * 1. Mode + boot (`useHubMode`): `?mode=2d`, missing WebGL2, Save-Data or a
 *    3D chunk failure select the complete 2D workbench; otherwise the 3D hub
 *    chunk (`HubShell`) is dynamically imported.
 * 2. Boot gate: a cozy poster ("Opening your workshop…") covers the stage
 *    while the capability probe / URL normalisation runs and until the four
 *    core queries (profile, inventory, mixers, mixes) settle (success or
 *    error — never a flash of a broken hub, no hub controls before data).
 * 3. Mounts `useDiscoveriesRecorder()` once for BOTH modes.
 * 4. Error boundary + dynamic-import guard around the 3D hub chunk: a
 *    rejected import or render crash falls back to `/play?mode=2d` gracefully
 *    (toast + 2D workbench). The 2D branch never requests the 3D chunk.
 * 5. `bg-cf-stage` background; 3D = `<HubShell />`, 2D = `<Workbench2D />`.
 */
import {
  Component,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react"
import { FlaskConicalIcon } from "lucide-react"

import {
  useInventory,
  useMixers,
  useMixes,
  useProfile,
} from "@/queries/queries"
import { useDiscoveriesRecorder } from "./useDiscoveriesRecorder"
import { useHubMode } from "./useHubMode"

/** Boot / loading poster copy (design 04 §12.4, UX §6.1). */
export const PLAY_BOOT_LABEL = "Opening your workshop…"
/** Loading copy while the 3D hub chunk downloads. */
export const PLAY_3D_CHUNK_LABEL = "Lighting the lanterns…"
/** Loading copy while the 2D workbench chunk downloads. */
export const PLAY_2D_CHUNK_LABEL = "Setting up your 2D workbench…"

type HubShellComponent = ComponentType<{ onSwitch2D: () => void }>
type Workbench2DComponent = ComponentType<Record<string, never>>

/** Dynamically imports the 3D hub shell (its own chunk; never loaded in 2D). */
export function loadHubShell(): Promise<{ default: HubShellComponent }> {
  return import("./HubShell") as Promise<{ default: HubShellComponent }>
}

/**
 * Dynamically imports the 2D workbench (own chunk: station cards + shared
 * station components, zero three/R3F/Rapier imports) so the entry chunk stays
 * small and `/play?mode=2d` never requests the 3D chunks.
 */
export function loadWorkbench2D(): Promise<{ default: Workbench2DComponent }> {
  return import("./fallback/Workbench2D") as Promise<{
    default: Workbench2DComponent
  }>
}

/** Cozy poster shown while the hub boots or the 3D chunk loads. */
export function HubBootPoster({
  label = PLAY_BOOT_LABEL,
}: {
  label?: string
}) {
  return (
    <div
      data-slot="play-boot"
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-cf-stage px-6 text-center"
    >
      <FlaskConicalIcon aria-hidden="true" className="size-10 text-cf-brass" />
      <p className="font-display text-xs leading-relaxed text-cf-brass uppercase">
        {label}
      </p>
      <div
        aria-hidden="true"
        className="h-3 w-48 max-w-full overflow-hidden rounded-full border border-cf-parchment/15 bg-cf-deepwood"
      >
        <span className="block h-full w-1/2 animate-pulse rounded-full bg-cf-brass motion-reduce:animate-none" />
      </div>
      <p className="max-w-xs font-body text-sm leading-relaxed text-cf-parchment/80">
        Lighting the lanterns and dusting the shelves.
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 3D chunk loader + error boundary                                           */
/* -------------------------------------------------------------------------- */

interface LazyHubShellProps {
  onSwitch2D: () => void
  /** Chunk import rejected (network / stale deploy) → host falls back to 2D. */
  onImportError: (error: unknown) => void
}

/**
 * Loads the 3D hub chunk on mount. The import is attempted only when this
 * component mounts in 3D mode (the 2D workbench never mounts it), and a fresh
 * mount after `Try 3D` retries the import.
 */
export function LazyHubShell({
  onSwitch2D,
  onImportError,
}: LazyHubShellProps) {
  const [Loaded, setLoaded] = useState<HubShellComponent | null>(null)
  const onImportErrorRef = useRef(onImportError)
  useEffect(() => {
    onImportErrorRef.current = onImportError
  }, [onImportError])

  useEffect(() => {
    let cancelled = false
    loadHubShell()
      .then((module) => {
        if (cancelled) return
        setLoaded(() => module.default)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        onImportErrorRef.current(error)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (Loaded === null) return <HubBootPoster label={PLAY_3D_CHUNK_LABEL} />
  return <Loaded onSwitch2D={onSwitch2D} />
}

/**
 * Loads the 2D workbench chunk on mount (only in 2D mode). A failed import
 * offers a Retry that remounts this loader.
 */
export function LazyWorkbench2D() {
  const [Loaded, setLoaded] = useState<Workbench2DComponent | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    loadWorkbench2D()
      .then((module) => {
        if (cancelled) return
        setLoaded(() => module.default)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (import.meta.env.DEV) {
          console.warn("[PlayPage] 2D workbench chunk failed to load.", error)
        }
        setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  if (Loaded !== null) return <Loaded />
  if (failed) {
    return (
      <div
        data-slot="play-2d-error"
        role="alert"
        className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-cf-stage px-6 text-center"
      >
        <p className="font-display text-xs leading-relaxed text-cf-brass uppercase">
          The workbench didn’t open.
        </p>
        <p className="max-w-xs font-body text-sm leading-relaxed text-cf-parchment/80">
          Check your connection and try again — your workshop is safe.
        </p>
        <button
          type="button"
          onClick={() => {
            setFailed(false)
            setAttempt((value) => value + 1)
          }}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border-2 border-cf-frame/20 bg-cf-amber px-5 font-display text-xs leading-none font-semibold tracking-wide text-cf-walnut uppercase shadow-md shadow-black/20 transition-all duration-150 hover:bg-cf-brass active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
        >
          Try again
        </button>
      </div>
    )
  }
  return <HubBootPoster label={PLAY_2D_CHUNK_LABEL} />
}

interface ThreeDErrorBoundaryProps {
  children: ReactNode
  /** Called once with the failure; the host switches to the 2D workbench. */
  onError: (error: unknown) => void
}

interface ThreeDErrorBoundaryState {
  failed: boolean
}

/**
 * Catches render errors from the 3D hub (lazy-import rejections are handled
 * by `LazyHubShell`). The parent's `onError` calls `fallbackTo2D("chunk")`.
 */
export class ThreeDErrorBoundary extends Component<
  ThreeDErrorBoundaryProps,
  ThreeDErrorBoundaryState
> {
  state: ThreeDErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ThreeDErrorBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    if (import.meta.env.DEV) {
      console.warn(
        "[PlayPage] 3D hub crashed; falling back to the 2D workshop.",
        error
      )
    }
    this.props.onError(error)
  }

  render(): ReactNode {
    if (this.state.failed) {
      return <HubBootPoster label={PLAY_3D_CHUNK_LABEL} />
    }
    return this.props.children
  }
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * `/play` page. Must sit inside `<RequireAuth>` (session guaranteed),
 * `QueryClientProvider` and the router.
 */
export function PlayPage() {
  const hub = useHubMode()

  // Record discovered materials from the shared query cache in both modes.
  useDiscoveriesRecorder()

  // Boot gate: core queries settled (success or error) before any hub UI.
  const profileQuery = useProfile()
  const inventoryQuery = useInventory()
  const mixersQuery = useMixers()
  const mixesQuery = useMixes()
  const bootSettled =
    profileQuery.status !== "pending" &&
    inventoryQuery.status !== "pending" &&
    mixersQuery.status !== "pending" &&
    mixesQuery.status !== "pending"

  if (hub.booting || !bootSettled) {
    return (
      <main
        data-slot="play-page"
        data-mode="boot"
        className="relative min-h-dvh w-full overflow-hidden bg-cf-stage"
      >
        <HubBootPoster />
      </main>
    )
  }

  if (hub.mode === "2d") {
    return (
      <main
        data-slot="play-page"
        data-mode="2d"
        className="relative min-h-dvh w-full overflow-hidden bg-cf-stage"
      >
        <LazyWorkbench2D />
      </main>
    )
  }

  return (
    <main
      data-slot="play-page"
      data-mode="3d"
      className="relative h-dvh min-h-dvh w-full overflow-hidden bg-cf-stage"
    >
      <ThreeDErrorBoundary onError={() => hub.fallbackTo2D("chunk")}>
        <LazyHubShell
          onSwitch2D={hub.switchTo2D}
          onImportError={() => hub.fallbackTo2D("chunk")}
        />
      </ThreeDErrorBoundary>
    </main>
  )
}

export default PlayPage
