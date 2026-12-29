/**
 * Workshop banner DOM plaque (design 04 §10.1, §2 C21, HVR §5; FE-4k).
 *
 * The wall-banner's cloth stays clean in 3D; this parchment plaque is the
 * button and single source of truth for player progress. The parent positions
 * it over the projected banner anchor (absolute wrapper / hotspot plate) —
 * the plaque itself is a normal in-flow `<button>` that fills its wrapper.
 *
 * Shows: middle-ellipsized username (16 code points via `truncateMiddle`, full
 * name in `title` + accessible label), `LEVEL {n}` chip, Brass Gold XP bar on
 * a Deep Wood track (`xp / (level * 1000)`, clamped) and numeric
 * `{xp} / {nextXp} XP`. Never shows coins (the chest owns money, C22).
 *
 * Data: pass `profile` to render without a QueryClient (tests, previews);
 * omit it to read the live `useProfile()` query (keeps the last value during
 * refetch with a subtle "Updating…" mark). `profile={null}` renders the
 * placeholder plaque. `compact` renders the horizontal 2D/Workbench row.
 */

import * as React from "react"
import { cn } from "cn"

import type { Profile } from "@/api/types"
import {
  formatNumber,
  nextXpForLevel,
  truncateMiddle,
  xpProgress,
} from "@/lib/format"
import { useProfile } from "@/queries/queries"
import { useGameStore } from "@/stores/game.store"

/** Username budget on the plaque, in Unicode code points (C21, HVR §5). */
export const BANNER_NAME_MAX_CODE_POINTS = 16
/** Shown when no profile is available (query failed without cached data). */
export const BANNER_PLACEHOLDER_NAME = "—"

export interface BannerPlaqueProps {
  /**
   * Profile override. Omit (`undefined`) to use the live `useProfile()` query;
   * pass `null` to render the placeholder plaque without fetching.
   */
  profile?: Profile | null
  /** Horizontal row for the 2D Workbench / compact layouts. */
  compact?: boolean
  /** Shows the subtle "Updating…" mark while keeping the last values. */
  updating?: boolean
  /** Shows the `OFFLINE` chip; last known values stay visible. */
  offline?: boolean
  /** Shows the `Level {n}!` badge (defaults to the game store's `levelUp`). */
  levelUpLevel?: number | null
  /** Called on click/Enter/Space. Default: opens `layer = {kind:'player'}`. */
  onOpen?: () => void
  className?: string
  style?: React.CSSProperties
}

interface BannerStats {
  level: number
  xp: number
  nextXp: number
  progress: number
  clampedXp: number
}

function statsFor(profile: Profile | null): BannerStats | null {
  if (profile === null) return null
  const level =
    Number.isFinite(profile.level) && profile.level >= 1
      ? Math.floor(profile.level)
      : 1
  const nextXp = nextXpForLevel(level)
  const xp = Number.isFinite(profile.xp) ? Math.max(0, profile.xp) : 0
  return {
    level,
    xp,
    nextXp,
    progress: xpProgress(level, xp),
    clampedXp: Math.min(xp, nextXp),
  }
}

/** Accessible name of the plaque button (also reused by hotspot labels). */
export function bannerPlaqueLabel(profile: Profile | null): string {
  const stats = statsFor(profile)
  if (profile === null || stats === null) {
    return "Workshop banner — profile unavailable. Open player menu."
  }
  return `Workshop banner — ${profile.username}, Level ${stats.level}, ${formatNumber(stats.xp)} of ${formatNumber(stats.nextXp)} XP. Open player menu.`
}

function XpBar({
  stats,
  valueText,
}: {
  stats: BannerStats | null
  valueText: string
}) {
  const percent = stats === null ? 0 : stats.progress * 100
  return (
    <span
      role="progressbar"
      aria-label="XP progress"
      aria-valuemin={0}
      aria-valuemax={stats?.nextXp ?? 1000}
      aria-valuenow={stats?.clampedXp ?? 0}
      aria-valuetext={valueText}
      data-slot="banner-xp-bar"
      className="relative block h-3.5 w-full min-w-0 overflow-hidden rounded-full border border-cf-parchment/15 bg-cf-deepwood/90"
    >
      <span
        data-slot="banner-xp-fill"
        className="absolute inset-y-0 left-0 block rounded-full bg-cf-brass transition-[width] duration-[var(--cf-dur-slow)] ease-[var(--cf-ease-out)] motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      >
        <span
          aria-hidden="true"
          data-slot="banner-xp-highlight"
          className="absolute inset-x-0 top-0 block h-0.5 bg-cf-coin"
        />
      </span>
    </span>
  )
}

function LevelChip({ level }: { level: number | null }) {
  return (
    <span
      data-slot="banner-level"
      className="inline-flex shrink-0 items-center rounded-full border border-cf-parchment/20 bg-cf-deepwood px-2 py-1 font-display text-xs leading-none font-semibold tracking-wide text-cf-brass uppercase"
    >
      LEVEL {level ?? "—"}
    </span>
  )
}

function StatusMarks({
  updating,
  offline,
  levelUpLevel,
}: {
  updating: boolean
  offline: boolean
  levelUpLevel: number | null
}) {
  if (!updating && !offline && levelUpLevel === null) return null
  return (
    <span className="flex w-full flex-wrap items-center justify-end gap-1.5">
      {levelUpLevel !== null ? (
        <span
          data-slot="banner-level-up"
          className="inline-flex animate-cf-pop items-center rounded-full border border-cf-walnut/20 bg-cf-brass px-2 py-0.5 font-display text-xs leading-none font-semibold text-cf-walnut motion-reduce:animate-none"
        >
          Level {levelUpLevel}!
        </span>
      ) : null}
      {offline ? (
        <span
          data-slot="banner-offline"
          className="inline-flex items-center rounded-full border border-cf-parchment/20 bg-cf-deepwood px-2 py-0.5 font-display text-xs leading-none font-semibold text-cf-parchment uppercase"
        >
          OFFLINE
        </span>
      ) : null}
      {updating ? (
        <span
          data-slot="banner-updating"
          className="inline-flex items-center gap-1.5 font-pixel text-xs leading-none font-semibold text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="size-1.5 animate-pulse rounded-full bg-cf-oak"
          />
          Updating…
        </span>
      ) : null}
    </span>
  )
}

function BannerPlaqueView({
  profile,
  compact = false,
  updating = false,
  offline = false,
  levelUpLevel = null,
  onOpen,
  className,
  style,
}: BannerPlaqueProps) {
  const stats = statsFor(profile ?? null)
  const fullName = profile?.username ?? ""
  const shownName =
    stats === null
      ? BANNER_PLACEHOLDER_NAME
      : truncateMiddle(fullName, BANNER_NAME_MAX_CODE_POINTS)
  const xpText =
    stats === null
      ? "— / — XP"
      : `${formatNumber(stats.xp)} / ${formatNumber(stats.nextXp)} XP`
  const xpValueText = stats === null ? "XP unavailable" : xpText
  const badgeLevel =
    levelUpLevel != null && levelUpLevel > 0 ? levelUpLevel : null

  function handleClick() {
    if (onOpen) {
      onOpen()
      return
    }
    useGameStore.getState().openLayer({ kind: "player", invoker: "banner" })
  }

  return (
    <button
      type="button"
      data-slot="banner-plaque"
      data-compact={compact ? "true" : undefined}
      data-updating={updating ? "true" : undefined}
      data-offline={offline ? "true" : undefined}
      data-placeholder={stats === null ? "true" : undefined}
      aria-label={bannerPlaqueLabel(profile ?? null)}
      title={fullName || "Workshop banner"}
      onClick={handleClick}
      style={style}
      className={cn(
        "group relative inline-flex min-h-11 min-w-11 cursor-pointer appearance-none rounded-xl border-0 bg-transparent p-0 text-left outline-none select-none",
        compact ? "w-full" : "w-60 max-w-full",
        className
      )}
    >
      <span
        aria-hidden="true"
        data-slot="banner-plaque-shadow"
        className="pointer-events-none absolute inset-0 translate-x-1 translate-y-1 bg-cf-shadow pixel-notch"
      />
      <span
        aria-hidden="true"
        data-slot="banner-plaque-frame"
        className="pointer-events-none absolute inset-0 bg-cf-frame/25 pixel-notch"
      />
      <span
        aria-hidden="true"
        data-slot="banner-plaque-surface"
        className="pointer-events-none absolute inset-0.5 bg-cf-parchment pixel-notch-inner"
      />

      {compact ? (
        <span className="relative z-10 flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
          <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
            <span
              data-slot="banner-username"
              className="min-w-0 overflow-hidden font-pixel text-base leading-tight font-bold text-ellipsis whitespace-nowrap text-foreground"
            >
              {shownName}
            </span>
            <LevelChip level={stats?.level ?? null} />
          </span>
          <span className="flex min-w-[11rem] flex-1 basis-52 items-center gap-2">
            <span className="flex min-w-0 flex-1">
              <XpBar stats={stats} valueText={xpValueText} />
            </span>
            <span
              data-slot="banner-xp-text"
              className="shrink-0 font-pixel text-sm leading-none font-bold tabular-nums text-foreground"
            >
              {xpText}
            </span>
          </span>
          <StatusMarks
            updating={updating}
            offline={offline}
            levelUpLevel={badgeLevel}
          />
        </span>
      ) : (
        <span className="relative z-10 flex w-full flex-col gap-1.5 px-3 py-2.5">
          <span className="flex w-full items-center justify-between gap-2">
            <span
              data-slot="banner-username"
              className="min-w-0 overflow-hidden font-pixel text-lg leading-tight font-bold text-ellipsis whitespace-nowrap text-foreground"
            >
              {shownName}
            </span>
            <LevelChip level={stats?.level ?? null} />
          </span>
          <span className="flex w-full flex-col gap-1">
            <XpBar stats={stats} valueText={xpValueText} />
            <span
              data-slot="banner-xp-text"
              className="font-pixel text-sm leading-none font-bold tabular-nums text-foreground"
            >
              {xpText}
            </span>
          </span>
          <StatusMarks
            updating={updating}
            offline={offline}
            levelUpLevel={badgeLevel}
          />
        </span>
      )}
    </button>
  )
}

/** Live-plaque wrapper: reads `useProfile()` and keeps the last value on refetch. */
function ConnectedBannerPlaque(props: Omit<BannerPlaqueProps, "profile">) {
  const query = useProfile()
  const levelUp = useGameStore((state) => state.levelUp)
  const fetching = query.isPending || query.isFetching
  return (
    <BannerPlaqueView
      {...props}
      profile={query.data ?? null}
      updating={props.updating ?? fetching}
      levelUpLevel={props.levelUpLevel ?? levelUp?.level ?? null}
    />
  )
}

/**
 * Workshop banner plaque button. Omit `profile` to use the live profile query
 * (requires `QueryClientProvider` + a session); pass `profile` to render a
 * standalone plaque without hooks.
 */
export function BannerPlaque({ profile, ...props }: BannerPlaqueProps) {
  if (profile !== undefined) {
    return <BannerPlaqueView profile={profile} {...props} />
  }
  return <ConnectedBannerPlaque {...props} />
}

export default BannerPlaque
