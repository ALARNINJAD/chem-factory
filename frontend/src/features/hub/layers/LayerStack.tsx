/**
 * LayerStack — hosts the single active overlay layer on top of the 3D hub
 * (design 04 §8.4, §9, §11–§12; UX §4; FE-5a, hosted in FE-2h's hub shell).
 *
 * Layers are never routes: `gameStore.layer` selects what renders here.
 * - Desktop: a docked card bottom-center above the stage (max 36 dvh, internal
 *   scroll; Inventory/Market wider), no full-screen backdrop so the stage and
 *   plates stay visible (the hotspot group is `inert` while a layer is open).
 * - Compact / mobile / landscape: a bottom-sheet-like full-width panel with
 *   its own scroll region.
 * - `chest`: the docked `ChestPlaque` bottom-left over a dimmed stage scrim
 *   (clicking the scrim or Esc closes, coins belong to the scene).
 * - `name`: the centered `NamingDialog` modal (Base UI trap + dirty check).
 * - `player`: a compact docked card (summary + PlayerMenu: Help, Sound, 2D
 *   view, Log out).
 *
 * Focus: every non-naming card focuses itself on open, traps Tab inside it and
 * closes on Esc through `useHotkeys` (layer → `closeLayer()` → `pendingFocus`
 * = invoker → focus returns to the plate). Dialogs (Upgrade, Naming, Help) sit
 * above via their own Base UI portals and handle Esc first.
 */
import { useCallback, useEffect, useMemo, useRef } from "react"
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react"
import {
  FlaskConicalIcon,
  TrendingUpIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"

import type {
  InventoryExport,
  MixesResponse,
  Profile,
} from "@/api/types"
import { PixelPanel } from "@/components/game/PixelPanel"
import { UpgradeRow } from "@/components/game/UpgradeRow"
import { formatNumber, nextXpForLevel, xpProgress } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import { useGameStore, type Layer, type StationId } from "@/stores/game.store"
import { ChestPlaque } from "@/features/hub/stations/chest/ChestPlaque"
import { DiscoveriesCard } from "@/features/hub/stations/discoveries/DiscoveriesCard"
import { InventoryCard } from "@/features/hub/stations/inventory/InventoryCard"
import { MarketCard } from "@/features/hub/stations/market/MarketCard"
import { LegacyMixStrip } from "@/features/hub/stations/mixer/LegacyMixStrip"
import { MixJobStatus } from "@/features/hub/stations/mixer/MixJobStatus"
import { MixerCard } from "@/features/hub/stations/mixer/MixerCard"
import { NamingDialog } from "@/features/hub/stations/naming/NamingDialog"
import { NoticePanel } from "@/features/hub/stations/player/NoticePanel"
import { PlayerMenu } from "@/features/hub/stations/player/PlayerMenu"
import type { MixersResponse } from "@/api/types"
import {
  upgradeBlockedCopy,
  upgradeCopy,
  useUpgradeOffer,
} from "@/features/hub/stations/upgrades/upgradeSpecs"
import { mixerForSlot } from "../plates/hotspotModel"

/** Layout mode (matches the 3D camera viewport modes). */
export type LayerViewport = "desktop" | "compact" | "mobile" | "landscape"

export interface LayerStackProps {
  layer: Layer
  viewport?: LayerViewport
  profile: Profile | null
  inventory: InventoryExport | null | undefined
  mixers: MixersResponse | null | undefined
  mixes: MixesResponse | null | undefined
  /** Pending pickup notices (Player menu shortcut). */
  notices?: number
  /** Closes the active layer (`closeLayer()` → `pendingFocus` = invoker). */
  onClose: () => void
  /** Opens the single UpgradeDialog for a target. */
  onOpenUpgrade: (target: UpgradeTarget) => void
  /** Recovery "Open chest" from a card: closes dialogs and opens the chest layer. */
  onOpenChest: () => void
  /** Opens the How-to-play help sheet (Player card → Player menu). */
  onOpenHelp?: () => void
  /** Robot cue: may this notice be acknowledged right now? */
  canDismiss?: (id: number) => boolean
  /** Robot cue: ack succeeded (including 404). */
  onDismissed?: (id: number) => void
  /** Switch the hub to 2D (Player card → Player menu "Switch to 2D view"). */
  onSwitch2D?: () => void
}

/** Left-most station invoker to restore focus to after a nested navigation. */
export function stationInvokerFor(current: Layer, fallback: StationId): StationId {
  if (current.kind === "none" || current.kind === "notices") return fallback
  return current.invoker
}

/** Accessible name of the active layer card. */
export function layerAriaLabel(layer: Layer): string {
  switch (layer.kind) {
    case "mixer":
      return `Mixer ${layer.slot}`
    case "inventory":
      return `Shelf ${layer.section}`
    case "market":
      return "Market stall"
    case "discoveries":
      return "Discoveries"
    case "chest":
      return "Chest"
    case "player":
      return "Player"
    case "notices":
      return "Pickup notices"
    case "name":
      return "Name your discovery"
    default:
      return "Workshop"
  }
}

/** Frame width / max-height classes per layer kind + viewport. */
export function layerFrameClass(
  kind: Layer["kind"],
  viewport: LayerViewport
): string {
  if (viewport === "mobile") return "w-full max-h-[74dvh]"
  if (viewport === "landscape") return "w-full max-h-[86dvh]"
  if (viewport === "compact") return "w-[min(92vw,820px)] max-h-[46dvh]"
  if (kind === "market" || kind === "inventory") {
    return "w-[min(860px,60vw)] max-h-[36dvh]"
  }
  if (kind === "player") return "w-[min(460px,42vw)] max-h-[36dvh]"
  if (kind === "discoveries" || kind === "notices") {
    return "w-[min(640px,52vw)] max-h-[36dvh]"
  }
  return "w-[min(760px,58vw)] max-h-[36dvh]"
}

/** Stable identity of the open layer for focus + announcement effects. */
export function layerFocusKey(layer: Layer): string {
  switch (layer.kind) {
    case "none":
      return "none"
    case "mixer":
      return `mixer:${layer.slot}`
    case "inventory":
      return `inventory:${layer.section}`
    case "market":
      return `market:${layer.tab}:${layer.materialId ?? ""}`
    case "name":
      return `name:${layer.mixId}:${layer.mode}`
    default:
      return layer.kind
  }
}

/** Focusable descendants of a card (Tab trap order). */
export function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex]'
    )
  )
  return nodes.filter((node) => {
    if (node.hasAttribute("disabled")) return false
    if (node.getAttribute("aria-hidden") === "true") return false
    if (node.closest("[hidden]") !== null) return false
    if (node.tabIndex < 0) return false
    return true
  })
}

const CLOSE_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/20 bg-cf-deepwood/40 px-2.5 text-cf-parchment transition-colors hover:bg-cf-walnut/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"

function CloseIconButton({
  label,
  onClose,
  className,
}: {
  label: string
  onClose: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClose}
      className={cn(CLOSE_BUTTON_CLASS, className)}
    >
      <XIcon aria-hidden="true" className="size-5" />
    </button>
  )
}

function PlayerSummary({ profile }: { profile: Profile | null }) {
  const rawLevel = profile?.level ?? 1
  const level = Number.isFinite(rawLevel) && rawLevel >= 1 ? Math.floor(rawLevel) : 1
  const rawXp = profile?.xp ?? 0
  const xp = Number.isFinite(rawXp) ? Math.max(0, rawXp) : 0
  const nextXp = nextXpForLevel(level)
  const percent = Math.round(xpProgress(level, xp) * 100)
  const clampedXp = Math.min(xp, nextXp)
  return (
    <div
      data-slot="player-summary"
      className="flex flex-col gap-2 rounded-xl border border-cf-oak/25 bg-cf-frost/60 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          data-slot="player-summary-name"
          className="min-w-0 truncate font-pixel text-lg leading-tight font-bold text-foreground"
          title={profile?.username ?? undefined}
        >
          {profile?.username ?? "Alchemist"}
        </span>
        <span className="inline-flex shrink-0 items-center rounded-full border border-cf-walnut/20 bg-cf-brass px-2 py-0.5 font-display text-xs leading-none font-semibold text-cf-walnut">
          Level {level}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="XP progress"
        aria-valuemin={0}
        aria-valuemax={nextXp}
        aria-valuenow={clampedXp}
        aria-valuetext={`${formatNumber(xp)} of ${formatNumber(nextXp)} XP`}
        className="relative h-3.5 w-full overflow-hidden rounded-full border border-cf-parchment/15 bg-cf-deepwood/90"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 block rounded-full bg-cf-brass"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="font-body text-sm leading-snug font-semibold text-muted-foreground">
        {formatNumber(xp)} / {formatNumber(nextXp)} XP ·{" "}
        {formatNumber(Math.max(0, nextXp - xp))} XP to level {level + 1}
      </p>
    </div>
  )
}

/**
 * Renders the active layer (or nothing at hub). Mount once in `HubShell`.
 * Must render under `QueryClientProvider` and a Router (PlayerMenu, cards).
 */
export function LayerStack({
  layer,
  viewport = "desktop",
  profile,
  inventory,
  mixers,
  mixes,
  notices = 0,
  onClose,
  onOpenUpgrade,
  onOpenChest,
  onOpenHelp,
  canDismiss,
  onDismissed,
  onSwitch2D,
}: LayerStackProps) {
  const dialogRef = useRef<HTMLDivElement>(null)

  // Tier-upgrade offer for the open Mixer layer (server-derived, maxed-safe).
  const tierTarget = useMemo<UpgradeTarget | null>(() => {
    if (layer.kind !== "mixer") return null
    const mixer = mixerForSlot(mixers, layer.slot)
    if (!mixer || !mixer.owned || mixer.mixer_id == null) return null
    return { kind: "mixerTier", mixerId: mixer.mixer_id, slot: layer.slot }
  }, [layer, mixers])
  const tierOffer = useUpgradeOffer(tierTarget)

  const nextShelfCost = inventory?.next_shelf_cost ?? null
  const canUnlockShelf = nextShelfCost != null
  const focusKey = layerFocusKey(layer)
  const isNaming = layer.kind === "name"

  // Focus the opened card (Naming keeps its own Base UI dialog focus).
  useEffect(() => {
    if (layer.kind === "none" || isNaming) return
    const frame = dialogRef.current
    if (!frame) return
    frame.focus({ preventScroll: true })
  }, [focusKey, layer.kind, isNaming])

  const openLayer = useCallback((next: Layer) => {
    useGameStore.getState().openLayer(next)
  }, [])

  const handleFrameKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Tab") return
      const frame = dialogRef.current
      if (!frame) return
      const focusables = getFocusableElements(frame)
      if (focusables.length === 0) {
        event.preventDefault()
        frame.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement as HTMLElement | null
      const inside = active !== null && frame.contains(active)
      if (event.shiftKey) {
        if (!inside || active === frame || active === first) {
          event.preventDefault()
          last.focus()
        }
        return
      }
      if (!inside || active === last) {
        event.preventDefault()
        first.focus()
      } else if (active === frame) {
        event.preventDefault()
        first.focus()
      }
    },
    []
  )

  const unlockShelf = useCallback(() => {
    if (canUnlockShelf) onOpenUpgrade({ kind: "shelf" })
  }, [canUnlockShelf, onOpenUpgrade])

  const openMarketSell = useCallback(
    (materialId?: number) => {
      openLayer({
        kind: "market",
        tab: "sell",
        ...(materialId !== undefined ? { materialId } : {}),
        invoker: stationInvokerFor(layer, "market"),
      })
    },
    [layer, openLayer]
  )
  const openMarketBuy = useCallback(() => {
    openLayer({
      kind: "market",
      tab: "buy",
      invoker: stationInvokerFor(layer, "market"),
    })
  }, [layer, openLayer])
  const openInventory = useCallback(() => {
    openLayer({
      kind: "inventory",
      section: 1,
      invoker: stationInvokerFor(layer, "shelf-1"),
    })
  }, [layer, openLayer])

  if (layer.kind === "none") return null

  /* ---------------------------------------------------------------------- */
  /* Naming modal (Base UI Dialog handles focus trap + dirty-check Esc)      */
  /* ---------------------------------------------------------------------- */
  if (layer.kind === "name") {
    const mix = (mixes?.mixes ?? []).find((row) => row.id === layer.mixId) ?? null
    if (mix === null) {
      // Stale/unresolved mix: never leave a dead modal layer open.
      return (
        <div
          data-slot="layer-region"
          data-layer="name-missing"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center px-2 pb-3"
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Brew unavailable"
            tabIndex={-1}
            data-slot="layer-stack"
            data-layer="name"
            onKeyDown={handleFrameKeyDown}
            className="pointer-events-auto w-[min(420px,90vw)] outline-none"
          >
            <PixelPanel
              title="Brew unavailable"
              titleAs="h2"
              titleIcon={<FlaskConicalIcon aria-hidden="true" />}
              titleRight={
                <CloseIconButton label="Close" onClose={onClose} />
              }
            >
              <p className="font-body text-base leading-relaxed text-foreground">
                This brew isn&apos;t on the stove anymore.
              </p>
            </PixelPanel>
          </div>
        </div>
      )
    }
    return (
      <NamingDialog
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        mix={mix}
        mode={layer.mode}
        onOpenMarket={openMarketSell}
        onUnlockShelf={canUnlockShelf ? unlockShelf : undefined}
        onSuccess={() => {}}
      />
    )
  }

  /* ---------------------------------------------------------------------- */
  /* Chest: docked plaque bottom-left over a dimmed stage scrim              */
  /* ---------------------------------------------------------------------- */
  if (layer.kind === "chest") {
    return (
      <>
        <div
          aria-hidden="true"
          data-slot="chest-scrim"
          onClick={onClose}
          className="absolute inset-0 z-30 cursor-default bg-cf-shadow/40"
        />
        <div
          data-slot="layer-region"
          data-layer="chest"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-start p-3 sm:p-4"
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={layerAriaLabel(layer)}
            tabIndex={-1}
            data-slot="layer-stack"
            data-layer="chest"
            onKeyDown={handleFrameKeyDown}
            className="pointer-events-auto max-w-full outline-none"
          >
            <ChestPlaque
              balance={profile?.balance ?? 0}
              open
              onClose={onClose}
              announce={false}
            />
          </div>
        </div>
      </>
    )
  }

  /* ---------------------------------------------------------------------- */
  /* Generic card / sheet layers                                            */
  /* ---------------------------------------------------------------------- */
  let content: ReactNode
  switch (layer.kind) {
    case "mixer": {
      content = (
        <MixerCard
          key={`mixer-${layer.slot}`}
          onClose={onClose}
          onOpenMarket={openMarketSell}
          onBuyMixer={(slot) => onOpenUpgrade({ kind: "mixerSlot", slot })}
          renderJob={(mixer, activeMix) => {
            const resolved =
              (mixes?.mixes ?? []).find((row) => row.id === activeMix.mix_id) ??
              null
            return (
              <MixJobStatus
                mixer={mixer}
                mix={resolved}
                onOpenMarket={openMarketSell}
                onUnlockShelf={canUnlockShelf ? unlockShelf : undefined}
              />
            )
          }}
          renderLegacy={(legacyMixes) => (
            <LegacyMixStrip
              mixes={legacyMixes}
              onOpenMarket={openMarketSell}
              onUnlockShelf={canUnlockShelf ? unlockShelf : undefined}
            />
          )}
          renderUpgrade={(mixer) => {
            const offer = tierOffer
            if (!offer || mixer.mixer_id == null) return null
            const copy = upgradeCopy(offer)
            const maxed = offer.status === "maxed"
            const blocked = upgradeBlockedCopy(offer)
            return (
              <UpgradeRow
                data-slot="mixer-tier-upgrade"
                title={
                  maxed
                    ? copy.title
                    : `Upgrade to ${offer.nextTierName ?? "the next tier"}`
                }
                description={copy.body}
                icon={<TrendingUpIcon aria-hidden="true" />}
                cost={offer.cost}
                balance={offer.balance}
                affordable={offer.affordable}
                maxed={maxed}
                maxedLabel={copy.maxedLabel}
                actionLabel={
                  offer.cost != null
                    ? `Upgrade for ${formatNumber(offer.cost)}`
                    : copy.actionLabel
                }
                disabled={offer.status !== "available"}
                disabledReason={blocked ?? undefined}
                onAction={() =>
                  onOpenUpgrade({
                    kind: "mixerTier",
                    mixerId: mixer.mixer_id as number,
                    slot: mixer.slot,
                  })
                }
              />
            )
          }}
        />
      )
      break
    }
    case "inventory": {
      content = (
        <InventoryCard
          key={`inventory-${layer.section}`}
          initialSection={layer.section}
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
          onOpenChest={onOpenChest}
          onOpenMarket={openMarketBuy}
        />
      )
      break
    }
    case "market": {
      content = (
        <MarketCard
          key={`market-${layer.tab}`}
          open
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
          onOpenChest={onOpenChest}
          onOpenInventory={openInventory}
        />
      )
      break
    }
    case "discoveries": {
      content = (
        <div className="relative" data-slot="discoveries-layer">
          <DiscoveriesCard
            onOpenMixers={() =>
              openLayer({
                kind: "mixer",
                slot: 1,
                invoker: stationInvokerFor(layer, "discoveries"),
              })
            }
          />
          <CloseIconButton
            label="Close discoveries"
            onClose={onClose}
            className="absolute top-2 right-2 z-10"
          />
        </div>
      )
      break
    }
    case "notices": {
      content = (
        <NoticePanel
          onClose={onClose}
          canDismiss={canDismiss}
          onDismissed={onDismissed}
        />
      )
      break
    }
    case "player": {
      content = (
        <PixelPanel
          title="Player"
          titleAs="h2"
          titleIcon={<UserRoundIcon aria-hidden="true" />}
          titleRight={<CloseIconButton label="Close player" onClose={onClose} />}
        >
          <div className="flex flex-col gap-3">
            <PlayerSummary profile={profile} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 font-body text-sm leading-snug font-semibold text-muted-foreground">
                Help, sound, 2D view and log out live in the player menu.
              </p>
              <PlayerMenu
                mode="3d"
                pendingNotices={notices}
                onOpenHelp={onOpenHelp}
                onToggleMode={onSwitch2D}
              />
            </div>
          </div>
        </PixelPanel>
      )
      break
    }
    default:
      content = null
  }

  if (content === null) return null

  const sheet = viewport === "mobile" || viewport === "landscape"
  const label = layerAriaLabel(layer)

  return (
    <div
      data-slot="layer-region"
      data-layer={layer.kind}
      data-viewport={viewport}
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center",
        sheet
          ? "px-0 pb-[env(safe-area-inset-bottom)]"
          : "px-2 pb-3 sm:px-3 sm:pb-4"
      )}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-slot="layer-stack"
        data-layer={layer.kind}
        onKeyDown={handleFrameKeyDown}
        className={cn(
          "pointer-events-auto flex flex-col overflow-y-auto overscroll-contain outline-none",
          sheet && "rounded-t-lg",
          layerFrameClass(layer.kind, viewport)
        )}
      >
        {content}
      </div>
    </div>
  )
}

export default LayerStack
