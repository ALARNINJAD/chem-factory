/**
 * Player menu popover (design 04 §10.1, §6.1, §13.3; UX §2/§3.1/§5; FE-4k).
 *
 * Base UI `Menu` (keyboard arrows, typeahead, Esc, focus restore, roving
 * highlight) anchored to a 44 px wood "Player" trigger. Works in the 3D hub
 * top cluster and in the 2D Workbench banner row.
 *
 * Contents: player header (full username — never truncated here —, LEVEL and
 * XP to next level; never coins), optional Pickup notices item, Help (calls
 * `onOpenHelp`, or opens the built-in `HelpSheet` when no handler is given),
 * Switch to 2D view / Try 3D (calls `onToggleMode`, else updates the game
 * store mode and replaces the URL; Try 3D is disabled without WebGL2), Sound
 * On/Off (`toggleSound`, menu stays open to show the new state) and Log out.
 *
 * Logout sequence: `useAuthStore.getState().logout()` → `queryClient.clear()`
 * → `resetClock()` → `resetGameStore()` → `navigate('/', { replace: true })`.
 * Manual `logout()` never raises `onUnauthorized`, so no expiry redirect fires.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { useNavigate, useSearchParams } from "react-router-dom"
import { cn } from "cn"
import {
  BellRingIcon,
  CircleHelpIcon,
  CuboidIcon,
  LogOutIcon,
  MonitorIcon,
  UserRoundIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"

import { PixelPanel } from "@/components/game/PixelPanel"
import { resetClock } from "@/lib/clock"
import { formatNumber, nextXpForLevel } from "@/lib/format"
import { useProfile } from "@/queries/queries"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import type { GameMode } from "@/stores/game.store"
import { hasWebGL2 } from "@/lib/webgl"
import { HelpSheet } from "./HelpSheet"

export interface PlayerMenuProps {
  /** Called when Help is chosen. When omitted, the built-in HelpSheet opens. */
  onOpenHelp?: () => void
  /**
   * Called when Pickup notices is chosen. When omitted, opens
   * `layer = {kind:'notices', invoker:'notices'}` via the game store.
   */
  onOpenNotices?: () => void
  /**
   * Overrides the 2D/3D switch. When omitted the handler updates the store
   * mode and navigates to `/play?mode=2d` or `/play` (replace).
   */
  onToggleMode?: () => void
  /** Pending pickup notice count for the optional notices item. */
  pendingNotices?: number
  /** Mode override (defaults to `?mode=2d` in the URL). */
  mode?: GameMode
  /** Extra classes for the root wrapper. */
  className?: string
  /** Extra classes for the 44 px trigger button. */
  triggerClassName?: string
}

const ITEM_CLASS =
  "flex min-h-11 cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 font-body text-base leading-snug font-bold text-foreground outline-none select-none data-[highlighted]:bg-cf-brass/45 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:shrink-0"

const TRIGGER_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-cf-walnut/40 bg-cf-deepwood px-3 py-2 font-pixel text-sm leading-none font-bold text-cf-parchment shadow-md shadow-black/15 transition-all duration-150 hover:bg-cf-oak active:scale-[0.98] data-[popup-open]:bg-cf-oak"

interface MenuStats {
  level: number
  xp: number
  nextXp: number
}

function statsFor(profile: { level: number; xp: number }): MenuStats {
  const level =
    Number.isFinite(profile.level) && profile.level >= 1
      ? Math.floor(profile.level)
      : 1
  const xp = Number.isFinite(profile.xp) ? Math.max(0, profile.xp) : 0
  return { level, xp, nextXp: nextXpForLevel(level) }
}

/**
 * Player menu trigger + popover. Must render under `QueryClientProvider` and
 * a Router (it reads the profile query, clears the query cache on logout and
 * changes `?mode=2d`).
 */
export function PlayerMenu({
  onOpenHelp,
  onOpenNotices,
  onToggleMode,
  pendingNotices = 0,
  mode,
  className,
  triggerClassName,
}: PlayerMenuProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const profileQuery = useProfile()
  const profile = profileQuery.data ?? null
  const authUsername = useAuthStore((state) => state.username)
  const soundOn = useGameStore((state) => state.soundOn)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [helpOpen, setHelpOpen] = React.useState(false)
  const loggingOutRef = React.useRef(false)
  const modeNoteId = React.useId()

  const urlMode: GameMode = searchParams.get("mode") === "2d" ? "2d" : "3d"
  const currentMode = mode ?? urlMode
  const nextMode: GameMode = currentMode === "3d" ? "2d" : "3d"
  const try3dBlocked =
    nextMode === "3d" && onToggleMode == null && !hasWebGL2()

  const displayName = profile?.username ?? authUsername ?? "Alchemist"
  const stats = profile !== null ? statsFor(profile) : null
  const noticeCount =
    Number.isFinite(pendingNotices) && pendingNotices > 0
      ? Math.floor(pendingNotices)
      : 0
  const showNoticesItem = onOpenNotices != null || noticeCount > 0

  function handleHelp() {
    setMenuOpen(false)
    if (onOpenHelp) onOpenHelp()
    else setHelpOpen(true)
  }

  function handleNotices() {
    if (onOpenNotices) {
      onOpenNotices()
      return
    }
    useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
  }

  function handleToggleMode() {
    if (try3dBlocked) return
    if (onToggleMode) {
      onToggleMode()
      return
    }
    useGameStore.getState().setMode(nextMode)
    navigate(nextMode === "2d" ? "/play?mode=2d" : "/play", { replace: true })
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
    navigate("/", { replace: true })
  }

  const nextModeLabel = nextMode === "2d" ? "Switch to 2D view" : "Try 3D"

  return (
    <div data-slot="player-menu-root" className={cn("inline-flex", className)}>
      <MenuPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuPrimitive.Trigger
          data-slot="player-menu-trigger"
          aria-label="Player menu"
          title="Player menu"
          className={cn(TRIGGER_CLASS, triggerClassName)}
        >
          <UserRoundIcon aria-hidden="true" className="size-5" />
          <span className="font-pixel">Player</span>
        </MenuPrimitive.Trigger>
        <MenuPrimitive.Portal>
          <MenuPrimitive.Positioner
            side="bottom"
            align="end"
            sideOffset={8}
            className="z-[70] outline-none"
          >
            <MenuPrimitive.Popup
              data-slot="player-menu"
              className="w-[min(19rem,calc(100vw-1rem))] outline-none"
            >
              <PixelPanel
                tone="parchment"
                bodyClassName="flex flex-col gap-0.5 p-1.5"
                className="w-full"
              >
                <div
                  data-slot="player-menu-header"
                  className="flex flex-col px-2.5 pt-2 pb-2.5"
                >
                  <span
                    data-slot="player-menu-name"
                    className="font-pixel text-lg leading-tight font-bold break-words text-foreground"
                  >
                    {displayName}
                  </span>
                  {stats !== null ? (
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      <span
                        data-slot="player-menu-level"
                        className="inline-flex items-center rounded-full border border-cf-parchment/20 bg-cf-deepwood px-2 py-1 font-display text-xs leading-none font-semibold tracking-wide text-cf-brass uppercase"
                      >
                        LEVEL {stats.level}
                      </span>
                      <span
                        data-slot="player-menu-xp"
                        className="font-pixel text-sm leading-none font-bold text-muted-foreground"
                      >
                        {formatNumber(stats.xp)} / {formatNumber(stats.nextXp)}{" "}
                        XP to next level
                      </span>
                    </span>
                  ) : profileQuery.isPending ? (
                    <span className="mt-1.5 font-pixel text-sm font-semibold text-muted-foreground">
                      Loading progress…
                    </span>
                  ) : null}
                </div>

                <MenuPrimitive.Separator className="my-1 h-0.5 bg-cf-oak/30" />

                {showNoticesItem ? (
                  <MenuPrimitive.Item
                    data-slot="player-menu-notices"
                    className={ITEM_CLASS}
                    onClick={handleNotices}
                  >
                    <BellRingIcon
                      aria-hidden="true"
                      className="size-5 text-cf-oak"
                    />
                    <span className="min-w-0 flex-1 break-words">
                      {noticeCount > 0
                        ? `Pickup notices · ${noticeCount}`
                        : "Pickup notices"}
                    </span>
                  </MenuPrimitive.Item>
                ) : null}

                <MenuPrimitive.Item
                  data-slot="player-menu-help"
                  className={ITEM_CLASS}
                  onClick={handleHelp}
                >
                  <CircleHelpIcon
                    aria-hidden="true"
                    className="size-5 text-cf-oak"
                  />
                  <span className="min-w-0 flex-1">Help</span>
                </MenuPrimitive.Item>

                <MenuPrimitive.Item
                  data-slot="player-menu-mode"
                  className={ITEM_CLASS}
                  disabled={try3dBlocked}
                  aria-describedby={try3dBlocked ? modeNoteId : undefined}
                  onClick={handleToggleMode}
                >
                  {nextMode === "2d" ? (
                    <MonitorIcon
                      aria-hidden="true"
                      className="size-5 text-cf-oak"
                    />
                  ) : (
                    <CuboidIcon
                      aria-hidden="true"
                      className="size-5 text-cf-oak"
                    />
                  )}
                  <span className="min-w-0 flex-1">{nextModeLabel}</span>
                </MenuPrimitive.Item>
                {try3dBlocked ? (
                  <p
                    id={modeNoteId}
                    data-slot="player-menu-mode-note"
                    className="px-2.5 pb-1.5 font-body text-sm leading-snug font-semibold text-muted-foreground"
                  >
                    3D isn&apos;t available in this browser.
                  </p>
                ) : null}

                <MenuPrimitive.CheckboxItem
                  data-slot="player-menu-sound"
                  checked={soundOn}
                  onCheckedChange={() =>
                    useGameStore.getState().toggleSound()
                  }
                  className={ITEM_CLASS}
                >
                  {soundOn ? (
                    <Volume2Icon
                      aria-hidden="true"
                      className="size-5 text-cf-oak"
                    />
                  ) : (
                    <VolumeXIcon
                      aria-hidden="true"
                      className="size-5 text-cf-oak"
                    />
                  )}
                  <span className="min-w-0 flex-1">Sound</span>
                  <span
                    data-slot="player-menu-sound-state"
                    className="font-pixel text-sm font-bold text-foreground"
                  >
                    {soundOn ? "On" : "Off"}
                  </span>
                </MenuPrimitive.CheckboxItem>

                <MenuPrimitive.Separator className="my-1 h-0.5 bg-cf-oak/30" />

                <MenuPrimitive.Item
                  data-slot="player-menu-logout"
                  className={cn(
                    ITEM_CLASS,
                    "text-cf-alert data-[highlighted]:bg-cf-alert/15"
                  )}
                  onClick={handleLogout}
                >
                  <LogOutIcon
                    aria-hidden="true"
                    className="size-5 text-cf-alert"
                  />
                  <span className="min-w-0 flex-1">Log out</span>
                </MenuPrimitive.Item>
              </PixelPanel>
            </MenuPrimitive.Popup>
          </MenuPrimitive.Positioner>
        </MenuPrimitive.Portal>
      </MenuPrimitive.Root>

      <HelpSheet
        open={helpOpen}
        onOpenChange={setHelpOpen}
        mode={currentMode}
      />
    </div>
  )
}

export default PlayerMenu
