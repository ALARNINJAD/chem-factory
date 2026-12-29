/**
 * Landing page `/` — Direction A "Alchemist's Workbench" (design `04` §7.6,
 * `UX` §2, FE-1f).
 *
 * - Full-bleed dark charcoal/walnut stage: top bar (flask/home, Play, Log in or
 *   Log out), left 42 % copy column (eyebrow, serif brass title,
 *   Nunito subline, amber Play CTA with the accessible name "Play Chem Factory",
 *   secondary Log in / Log out) and right 58 % hero stage (`HeroStage`):
 *   poster art paints immediately; when `shouldMountHero({ webgl2,
 *   reducedMotion, saveData })` is true the lazy `HeroScene` chunk is laid on
 *   top through `heroSlot` (Suspense caption "Lighting the lanterns…", error
 *   boundary → poster stays on chunk-load / render failure). The reduced-motion
 *   preference is live (`subscribeReducedMotion`), so toggling it unmounts the
 *   hero back to the static poster. No poster / CTA ever waits for the chunk.
 * - Mobile (<1024 px): one column — compact top bar, centred copy, full-width
 *   Play (56 px) and Log in (48 px), hero below in a 16:10 crop.
 * - Session-aware CTAs (auth store, hydrated synchronously):
 *     checking   → Play → `/play`, secondary hidden but space reserved;
 *     logged out → Play → `/play` (the route guard redirects to
 *                  `/login?next=/play`), Log in + Create account links keep
 *                  `next=/play`;
 *     logged in  → Play → `/play`, "Welcome back, {username}" plaque, Log out
 *                  (store `logout()` + `queryClient.clear()` + `resetClock()` +
 *                  "Logged out." toast; manual logout never fires the expiry
 *                  redirect). The store's `expired` flag is ignored here.
 * - No queries and no static `three` import in this chunk (the hero scene is a
 *   separate lazy chunk); CTAs work with zero remote assets and without
 *   WebGL2 / under reduced motion / Save-Data.
 */

import { useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { FlaskConical } from "lucide-react"
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react"
import { Link } from "react-router-dom"

import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { useToast } from "@/components/ui/use-toast"
import { HeroStage } from "@/features/landing/HeroStage"
import { resetClock } from "@/lib/clock"
import { prefersReducedMotion, subscribeReducedMotion } from "@/lib/motion"
import { hasWebGL2, prefersReducedData } from "@/lib/webgl"
import { useAuthStore } from "@/stores/auth.store"

/** Primary PLAY destination; the `/play` guard adds `next` when logged out. */
export const PLAY_HREF = "/play"
/** Login keeps the workshop as `next` (UX §1–§2). */
export const LOGIN_HREF = "/login?next=/play"
/** Register keeps the same `next`; success returns to login with `registered=1`. */
export const REGISTER_HREF = "/register?next=/play"

type SessionState = "checking" | "logged-in" | "logged-out"

const HEADER_LINK =
  "inline-flex min-h-11 min-w-11 items-center justify-center px-2 font-pixel text-base font-bold tracking-wide text-cf-parchment uppercase underline-offset-4 transition-colors hover:text-cf-brass hover:underline sm:px-3"

const HEADER_PLAY =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-2 border-cf-frame/20 bg-cf-amber px-4 font-display text-xs leading-none font-semibold tracking-wide text-cf-walnut uppercase shadow-md shadow-black/15 transition-all duration-150 hover:bg-cf-brass active:scale-[0.98] sm:px-5"

const HEADER_LOGOUT =
  "min-h-11 min-w-11 rounded-xl border border-cf-parchment/25 bg-transparent px-3 text-sm text-cf-parchment shadow-none transition-all duration-150 hover:bg-cf-deepwood hover:text-cf-brass active:scale-[0.98]"

const PRIMARY_CTA =
  "inline-flex min-h-14 w-full items-center justify-center rounded-xl border-2 border-cf-frame/20 bg-cf-amber px-8 text-center font-display text-sm leading-none font-semibold tracking-wide text-cf-walnut uppercase shadow-lg shadow-black/25 transition-all duration-150 hover:bg-cf-brass active:scale-[0.98] sm:min-h-[54px] lg:w-auto lg:min-w-64 lg:text-base"

const SECONDARY_LINK =
  "inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-cf-walnut/40 bg-cf-deepwood px-6 text-center font-pixel text-lg font-bold text-cf-parchment shadow-md shadow-black/20 transition-all duration-150 hover:bg-cf-oak hover:text-cf-parchment active:scale-[0.98] lg:w-auto lg:min-w-40"

const HERO_LOGOUT =
  "min-h-12 w-full rounded-xl border border-cf-walnut/40 bg-cf-deepwood px-6 text-cf-parchment shadow-md shadow-black/20 transition-all duration-150 hover:bg-cf-oak hover:text-cf-parchment active:scale-[0.98] lg:w-auto lg:min-w-40"

const TERTIARY_LINK =
  "inline-flex min-h-11 items-center justify-center self-center px-2 font-pixel text-base font-bold text-cf-brass underline decoration-2 underline-offset-4 transition-colors hover:text-cf-coin lg:self-start"

// ── Lazy hero scene (FE-2g, design 04 §7.6 / §13.3–13.4, UX §2) ──────────────

/**
 * Separate chunk: nothing here is requested until the gate below passes, so a
 * WebGL-off / reduced-motion / Save-Data visit never downloads three/R3F.
 */
const LazyHeroScene = lazy(() => import("./hero/HeroScene"))

/** Inputs of the landing hero gate. */
export interface HeroGateInput {
  /** `hasWebGL2()` — WebGL2 available in this browser. */
  webgl2: boolean
  /** `prefers-reduced-motion: reduce` (live). */
  reducedMotion: boolean
  /** `navigator.connection.saveData` / reduced data. */
  saveData: boolean
}

/**
 * Pure mount gate (design 04 §7.6, §13.3–13.4): the animated hero mounts only
 * when WebGL2 is available AND the user has not asked for reduced motion or
 * Save-Data. The poster alone is shown otherwise.
 */
export function shouldMountHero({
  webgl2,
  reducedMotion,
  saveData,
}: HeroGateInput): boolean {
  return webgl2 && !reducedMotion && !saveData
}

interface HeroSceneBoundaryProps {
  children: ReactNode
}

interface HeroSceneBoundaryState {
  failed: boolean
}

/**
 * Keeps the poster when the lazy chunk fails to load or the hero throws while
 * rendering (R3F rethrows child errors into this DOM boundary). Renders
 * nothing on failure: `HeroStage`'s poster underneath is the fallback state.
 */
class HeroSceneBoundary extends Component<
  HeroSceneBoundaryProps,
  HeroSceneBoundaryState
> {
  state: HeroSceneBoundaryState = { failed: false }

  static getDerivedStateFromError(): HeroSceneBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.warn(
        "[landing] hero scene unavailable; keeping the poster.",
        error,
        info.componentStack
      )
    }
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

/** Visual loading caption shown over the poster while the hero chunk loads. */
function HeroLoadingCaption() {
  return (
    <div
      data-slot="hero-loading-caption"
      className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4"
    >
      <p className="rounded-full border border-cf-oak/60 bg-cf-walnut/90 px-3.5 py-1.5 font-pixel text-sm font-bold text-cf-brass shadow-lg shadow-black/25">
        Lighting the lanterns…
      </p>
    </div>
  )
}

/** Props of {@link HeroSlot}. */
export interface HeroSlotProps {
  /**
   * Scene component to load (default: the lazy `HeroScene` chunk). Injectable
   * so tests can exercise the loading caption and the failure fallback
   * without pulling three into jsdom.
   */
  scene?: ComponentType
}

/**
 * `HeroStage`'s `heroSlot` content: error boundary → Suspense → lazy
 * `HeroScene`. The poster underneath stays in place for loading and failure;
 * CTAs live outside the stage and are never affected.
 */
export function HeroSlot({ scene: Scene = LazyHeroScene }: HeroSlotProps) {
  return (
    <HeroSceneBoundary>
      <Suspense fallback={<HeroLoadingCaption />}>
        <Scene />
      </Suspense>
    </HeroSceneBoundary>
  )
}

/** Landing page (`/`). Public; logged-in players may stay and log out here. */
export function LandingPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const hydrated = useAuthStore((state) => state.hydrated)
  const token = useAuthStore((state) => state.token)
  const username = useAuthStore((state) => state.username)
  // Live reduced-motion preference: toggling it unmounts the hero back to the
  // static poster (UX §2). Safe no-op when matchMedia is missing (jsdom/SSR).
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    prefersReducedMotion()
  )
  useEffect(() => subscribeReducedMotion(setReducedMotion), [])

  const mountHero = shouldMountHero({
    webgl2: hasWebGL2(),
    reducedMotion,
    saveData: prefersReducedData(),
  })

  // The persisted session is read synchronously, so `checking` is only the
  // brief window before hydration; it never blocks the Play CTA.
  const session: SessionState = !hydrated
    ? "checking"
    : token !== null
      ? "logged-in"
      : "logged-out"
  const displayName = username?.trim() || "alchemist"

  const handleLogout = () => {
    // Manual logout: clears the session, query cache and server-clock offset.
    // `logout()` never notifies `onUnauthorized`, so no expiry redirect fires.
    useAuthStore.getState().logout()
    queryClient.clear()
    resetClock()
    toast({ title: "Logged out.", type: "info" })
  }

  return (
    <div
      data-slot="landing-page"
      className="relative isolate flex min-h-svh flex-col bg-cf-stage font-body text-cf-parchment"
    >
      <div
        aria-hidden="true"
        data-slot="landing-backdrop"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_72%_38%,rgba(107,68,38,0.38)_0%,rgba(27,22,18,0)_58%)]"
      />

      <header className="relative z-20 flex items-center justify-between gap-3 px-4 py-3 sm:px-8 lg:px-12 lg:py-4">
        <div className="flex min-w-0 items-center gap-1 sm:gap-5">
          <Link
            to="/"
            aria-label="Chem Factory home"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-1"
          >
            <FlaskConical
              aria-hidden="true"
              strokeWidth={2.5}
              className="size-7 text-cf-brass sm:size-8"
            />
          </Link>
          <nav
            aria-label="Primary"
            className="flex items-center gap-0.5 sm:gap-2"
          >
            <Link to="/" className={cn(HEADER_LINK, "hidden sm:inline-flex")}>
              Home
            </Link>
            <Link to={PLAY_HREF} className={HEADER_PLAY}>
              Play
            </Link>
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {session === "logged-in" ? (
            <PendingButton
              variant="ghost"
              onClick={handleLogout}
              className={HEADER_LOGOUT}
            >
              Log out
            </PendingButton>
          ) : session === "logged-out" ? (
            <Link to={LOGIN_HREF} className={HEADER_LINK}>
              Log in
            </Link>
          ) : null}
        </div>
      </header>

      <main
        id="main"
        className="relative z-10 grid min-w-0 flex-1 grid-cols-1 lg:grid-cols-[42fr_58fr]"
      >
        <section
          aria-labelledby="landing-title"
          className="flex min-w-0 flex-col items-center justify-center px-5 pt-6 pb-8 text-center sm:px-10 lg:items-start lg:px-12 lg:py-10 lg:text-left xl:pl-16"
        >
          {session === "logged-in" ? (
            <PixelPanel
              tone="wood"
              data-testid="welcome-plaque"
              className="mb-5 w-fit max-w-full"
              bodyClassName="px-3 py-2"
            >
              <p className="font-pixel text-sm font-bold break-words text-cf-parchment sm:text-base">
                Welcome back,{" "}
                <span className="text-cf-brass">{displayName}</span>
              </p>
            </PixelPanel>
          ) : null}

          <p className="font-pixel text-xs font-bold tracking-[0.22em] text-cf-brass uppercase sm:text-sm">
            A cozy alchemy workshop
          </p>
          <h1
            id="landing-title"
            className="mt-4 font-display text-[clamp(1.75rem,8vw,2.5rem)] leading-[1.2] font-semibold tracking-[0.01em] text-cf-brass uppercase drop-shadow-[0_2px_12px_rgba(10,6,3,0.5)] lg:mt-5 lg:text-[clamp(2.5rem,4.4vw,4rem)] lg:leading-[1.15]"
          >
            Chem Factory
          </h1>
          <p className="mt-4 max-w-[46ch] font-body text-base leading-relaxed text-cf-parchment/90 sm:text-lg">
            Mix curious ingredients. Name what you discover. Trade with fellow
            alchemists.
          </p>

          <div className="mt-7 flex w-full flex-col items-stretch gap-3 sm:max-w-md lg:mt-9 lg:max-w-none lg:items-start">
            <Link
              to={PLAY_HREF}
              aria-label="Play Chem Factory"
              className={PRIMARY_CTA}
            >
              Play
            </Link>

            {session === "logged-in" ? (
              <PendingButton
                variant="ghost"
                onClick={handleLogout}
                className={HERO_LOGOUT}
              >
                Log out
              </PendingButton>
            ) : session === "logged-out" ? (
              <>
                <Link to={LOGIN_HREF} className={SECONDARY_LINK}>
                  Log in
                </Link>
                <p className="font-body text-sm leading-relaxed text-cf-parchment/80">
                  New here? You&rsquo;ll create an account on the way in.
                </p>
                <Link to={REGISTER_HREF} className={TERTIARY_LINK}>
                  Create account
                </Link>
              </>
            ) : (
              // Checking: reserve the secondary slot so nothing shifts when the
              // session hydrates; the button stays hidden.
              <div
                aria-hidden="true"
                data-slot="secondary-reserve"
                className="invisible min-h-12 w-full lg:w-40"
              />
            )}
          </div>
        </section>

        <HeroStage
          className="aspect-[16/10] w-full border-t border-cf-oak/30 lg:aspect-auto lg:h-full lg:min-h-[26rem] lg:border-t-0"
          heroSlot={mountHero ? <HeroSlot /> : undefined}
        />
      </main>
    </div>
  )
}

export default LandingPage
