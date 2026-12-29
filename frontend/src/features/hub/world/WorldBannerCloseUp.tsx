/**
 * WorldBannerCloseUp — close-up of the wall banner (player / account).
 *
 * One anchored popover below the hanging cloth (`WALL_BANNER.center` dropped
 * ~1.25 world units): serif player name, `Level {n}` badge, XP progress bar
 * (`nextXpForLevel` / `xpProgress`, same ARIA as `LayerStack.PlayerSummary`)
 * and a row of ≥ 44 px icon + label buttons — **Help**, **Sound on/off**,
 * **2D view** and **Log out**. No dropdown menus.
 *
 * - Help calls `onOpenHelp` when provided; otherwise the built-in `HelpSheet`
 *   opens here (same fallback as `PlayerMenu`).
 * - Sound reads/toggles `useGameStore.soundOn` / `toggleSound()`.
 * - 2D view calls `onSwitch2D` (button disabled when not wired).
 * - Log out runs the exact PlayerMenu sequence (double-click guarded):
 *   `useAuthStore.getState().logout()` → `queryClient.clear()` →
 *   `resetClock()` → `resetGameStore()` → `navigate("/", { replace: true })`.
 */
import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router-dom"
import {
  CircleHelpIcon,
  LogOutIcon,
  MonitorIcon,
  UserRoundIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"

import type { Profile } from "@/api/types"
import { HelpSheet } from "@/features/hub/stations/player/HelpSheet"
import { resetClock } from "@/lib/clock"
import { formatNumber, nextXpForLevel, xpProgress } from "@/lib/format"
import type { Vec3 } from "@/three/anchors"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { useWorldAnnounce } from "./useWorldAnnounce"
import { useWorldAnchors } from "./useWorldAnchors"
import { WorldBackChip } from "./WorldBackChip"
import { WorldPopover } from "./WorldPopover"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"
import { bannerPopoverAnchor } from "./worldAnchors"

/** Landing route after a manual logout (matches `PlayerMenu`). */
export const LOGOUT_REDIRECT = "/"

const BANNER_POINT = "banner"
const BANNER_POINTS: Readonly<Record<string, Vec3>> = {
  [BANNER_POINT]: bannerPopoverAnchor(),
}
const BANNER_POPOVER_ESTIMATE = { width: 300, height: 260 } as const
const DISPLAY_NAME_FALLBACK = "Alchemist"

/** Resolved level / XP numbers shown by the banner popover. */
export interface BannerStats {
  readonly level: number
  readonly xp: number
  readonly nextXp: number
  /** XP bar fill percentage, 0–100. */
  readonly percent: number
  /** XP counted toward the current level (`min(xp, nextXp)`). */
  readonly clampedXp: number
  /** XP still missing for the next level (`max(0, nextXp − xp)`). */
  readonly remaining: number
}

/** Pure level / XP normalisation (same clamping rules as `PlayerSummary`). */
export function bannerStats(
  profile: Pick<Profile, "level" | "xp"> | null
): BannerStats {
  const rawLevel = profile?.level ?? 1
  const level =
    Number.isFinite(rawLevel) && rawLevel >= 1 ? Math.floor(rawLevel) : 1
  const rawXp = profile?.xp ?? 0
  const xp = Number.isFinite(rawXp) ? Math.max(0, rawXp) : 0
  const nextXp = nextXpForLevel(level)
  const rawPercent = xpProgress(level, xp) * 100
  const percent = Number.isFinite(rawPercent)
    ? Math.min(100, Math.max(0, Math.round(rawPercent)))
    : 0
  return {
    level,
    xp,
    nextXp,
    percent,
    clampedXp: Math.min(xp, nextXp),
    remaining: Math.max(0, nextXp - xp),
  }
}

export interface WorldBannerCloseUpProps {
  profile: Profile | null
  onClose: () => void
  /** Opens the host Help sheet; when omitted the built-in `HelpSheet` opens. */
  onOpenHelp?: () => void
  /** Switch the hub to 2D view. */
  onSwitch2D?: () => void
}

export function WorldBannerCloseUp({
  profile,
  onClose,
  onOpenHelp,
  onSwitch2D,
}: WorldBannerCloseUpProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const soundOn = useGameStore((state) => state.soundOn)
  const [helpOpen, setHelpOpen] = useState(false)
  const loggingOutRef = useRef(false)

  const displayName =
    profile?.username?.trim() || DISPLAY_NAME_FALLBACK
  const stats = bannerStats(profile)

  useWorldAnnounce(`Player closeup. ${displayName}, level ${stats.level}.`)

  const anchors = useWorldAnchors(BANNER_POINTS)

  function handleHelp() {
    if (onOpenHelp) onOpenHelp()
    else setHelpOpen(true)
  }

  function handleSound() {
    useGameStore.getState().toggleSound()
  }

  function handleSwitch2D() {
    onSwitch2D?.()
  }

  function handleLogout() {
    if (loggingOutRef.current) return
    loggingOutRef.current = true
    // Manual logout: no `onUnauthorized` notification, so no expiry redirect.
    useAuthStore.getState().logout()
    queryClient.clear()
    resetClock()
    resetGameStore()
    setHelpOpen(false)
    navigate(LOGOUT_REDIRECT, { replace: true })
  }

  const footer = (
    <>
      <WorldTag
        data-part="help"
        tone="default"
        size="sm"
        icon={<CircleHelpIcon aria-hidden="true" className="size-4" />}
        label="Help"
        onClick={handleHelp}
        className="min-h-11 justify-center"
      />
      <WorldTag
        data-part="sound"
        tone="default"
        size="sm"
        pressed={soundOn}
        icon={
          soundOn ? (
            <Volume2Icon aria-hidden="true" className="size-4" />
          ) : (
            <VolumeXIcon aria-hidden="true" className="size-4" />
          )
        }
        label={soundOn ? "Sound on" : "Sound off"}
        onClick={handleSound}
        className="min-h-11 justify-center"
      />
      <WorldTag
        data-part="mode-2d"
        tone="default"
        size="sm"
        icon={<MonitorIcon aria-hidden="true" className="size-4" />}
        label="2D view"
        disabled={onSwitch2D == null}
        title={
          onSwitch2D == null ? "2D view isn't available here." : "Switch to 2D view"
        }
        onClick={handleSwitch2D}
        className="min-h-11 justify-center"
      />
      <WorldTag
        data-part="logout"
        tone="danger"
        size="sm"
        icon={<LogOutIcon aria-hidden="true" className="size-4" />}
        label="Log out"
        onClick={handleLogout}
        className="min-h-11 justify-center"
      />
    </>
  )

  return (
    <div
      data-slot="world-banner-closeup"
      className="pointer-events-none absolute inset-0"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label="Player closeup"
        onBack={onClose}
      />
      <WorldSpot
        anchors={anchors}
        anchorId={BANNER_POINT}
        placement="center-top"
        estimate={BANNER_POPOVER_ESTIMATE}
      >
        <WorldPopover
          title="Player"
          label={`Player: ${displayName}`}
          closeLabel="Close player"
          icon={<UserRoundIcon aria-hidden="true" className="size-4" />}
          side="top"
          focusKey="banner"
          onClose={onClose}
          footer={footer}
        >
          <div className="flex items-start justify-between gap-2">
            <p
              data-part="player-name"
              className="min-w-0 font-display text-xl leading-tight font-bold break-words text-cf-parchment"
            >
              {displayName}
            </p>
            <span
              data-part="player-level"
              className="inline-flex shrink-0 items-center rounded-full border border-cf-brass/50 bg-cf-amber px-2.5 py-1 font-body text-xs leading-none font-bold text-cf-walnut"
            >
              Level {stats.level}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="XP progress"
            aria-valuemin={0}
            aria-valuemax={stats.nextXp}
            aria-valuenow={stats.clampedXp}
            aria-valuetext={`${formatNumber(stats.xp)} of ${formatNumber(stats.nextXp)} XP`}
            className="relative h-3 w-full overflow-hidden rounded-full border border-cf-brass/25 bg-cf-deepwood/90"
          >
            <span
              aria-hidden="true"
              data-part="xp-fill"
              className="absolute inset-y-0 left-0 block rounded-full bg-cf-amber"
              style={{ width: `${stats.percent}%` }}
            />
          </div>
          <p
            data-part="xp-copy"
            className="font-body text-xs leading-snug font-semibold text-cf-parchment/80"
          >
            {formatNumber(stats.xp)} / {formatNumber(stats.nextXp)} XP ·{" "}
            {formatNumber(stats.remaining)} XP to level {stats.level + 1}
          </p>
        </WorldPopover>
      </WorldSpot>
      <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} mode="3d" />
    </div>
  )
}
