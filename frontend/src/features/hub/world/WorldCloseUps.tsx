/**
 * WorldCloseUps — root of the world-anchored close-up overlays rendered on
 * top of the 3D hub (no bottom sheets: the camera flies to the object and
 * compact tags / popovers stay pinned to the 3D objects).
 *
 * Handled layers:
 * - `inventory` → {@link WorldInventoryCloseUp} (shelves: slot tags + material popover)
 * - `mixer` → {@link WorldMixerCloseUp} (cauldron, wells, lever, ready result)
 * - `market` → {@link WorldMarketCloseUp} (BUY shelf + SELL table)
 * - `chest` → {@link WorldChestCloseUp}
 * - `discoveries` → {@link WorldDiscoveriesCloseUp} (board notes)
 * - `player` → {@link WorldBannerCloseUp} (banner: XP + Help / Sound / 2D / Log out)
 *
 * Everything else (`none`, `name`, `notices`) renders `null`: modal layers
 * (Naming, Upgrade, Help) stay modal and are hosted outside this tree.
 *
 * The root is a `pointer-events-none absolute inset-0 z-40 overflow-hidden`
 * overlay (`data-slot="world-closeups"`, `data-layer={layer.kind}`) and owns
 * Escape via `useWorldEscape(onClose, active)` (modal dialogs / menus get
 * Escape first).
 */
import type { ReactNode } from "react"

import type {
  InventoryExport,
  MarketExport,
  MixesResponse,
  MixersResponse,
  Profile,
} from "@/api/types"
import type { DiscoveryEntry } from "@/lib/discoveries"
import type { UpgradeTarget } from "@/lib/upgrades"
import type { Layer, MixerSlot } from "@/stores/game.store"
import { useWorldEscape } from "./useWorldEscape"
import { WorldBannerCloseUp } from "./WorldBannerCloseUp"
import { WorldChestCloseUp } from "./WorldChestCloseUp"
import { WorldDiscoveriesCloseUp } from "./WorldDiscoveriesCloseUp"
import { WorldInventoryCloseUp } from "./WorldInventoryCloseUp"
import { WorldMarketCloseUp } from "./WorldMarketCloseUp"
import { WorldMixerCloseUp } from "./WorldMixerCloseUp"

export interface WorldCloseUpProps {
  /** Active overlay layer from `useGameStore.layer`. */
  layer: Layer
  profile: Profile | null
  inventory: InventoryExport | null | undefined
  /** `GET /api/mixers` (mixer close-up). */
  mixers?: MixersResponse | null | undefined
  /** `GET /api/mixer` (mixer close-up). */
  mixes?: MixesResponse | null | undefined
  /** `GET /api/market/export` (market close-up). */
  market?: MarketExport | null | undefined
  /** Client-side discoveries cache entries (board notes). */
  discoveryEntries: readonly DiscoveryEntry[]
  /** Closes the active layer (`closeLayer()`). */
  onClose: () => void
  /** Opens the shared UpgradeDialog for a target. */
  onOpenUpgrade: (target: UpgradeTarget) => void
  /**
   * Opens the market close-up on the sell tab for a material
   * (`{kind:'market', tab:'sell', materialId}`) — "Sell at market".
   */
  onOpenMarket?: (materialId?: number) => void
  /** Discoveries empty state "Go to a cauldron" → opens a mixer close-up. */
  onGoMixer?: (slot?: MixerSlot) => void
  onOpenHelp?: () => void
  onSwitch2D?: () => void
  onOpenChest?: () => void
  /** Market close-up BUY / SELL recovery: jump to the shelves close-up. */
  onOpenInventory?: () => void
}

export function WorldCloseUps({
  layer,
  profile,
  inventory,
  mixers,
  mixes,
  market,
  discoveryEntries,
  onClose,
  onOpenUpgrade,
  onOpenMarket,
  onGoMixer,
  onOpenHelp,
  onSwitch2D,
  onOpenChest,
  onOpenInventory,
}: WorldCloseUpProps): ReactNode {
  let content: ReactNode
  switch (layer.kind) {
    case "inventory":
      content = (
        <WorldInventoryCloseUp
          key={`inventory-${layer.section}`}
          inventory={inventory}
          section={layer.section}
          profile={profile}
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
          onOpenMarket={onOpenMarket}
          onOpenChest={onOpenChest}
        />
      )
      break
    case "mixer":
      content = (
        <WorldMixerCloseUp
          key={`mixer-${layer.slot}`}
          slot={layer.slot}
          inventory={inventory}
          mixers={mixers}
          mixes={mixes}
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
          onOpenMarket={onOpenMarket}
          onOpenChest={onOpenChest}
        />
      )
      break
    case "market":
      content = (
        <WorldMarketCloseUp
          key={`market-${layer.tab}-${layer.materialId ?? ""}`}
          tab={layer.tab}
          materialId={layer.materialId}
          market={market}
          inventory={inventory}
          profile={profile}
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
          onOpenChest={onOpenChest}
          onOpenInventory={onOpenInventory}
        />
      )
      break
    case "chest":
      content = (
        <WorldChestCloseUp
          balance={profile?.balance ?? 0}
          onClose={onClose}
          onOpenChest={onOpenChest}
        />
      )
      break
    case "discoveries":
      content = (
        <WorldDiscoveriesCloseUp
          entries={discoveryEntries}
          onClose={onClose}
          onGoMixer={onGoMixer ? () => onGoMixer() : undefined}
        />
      )
      break
    case "player":
      content = (
        <WorldBannerCloseUp
          profile={profile}
          onClose={onClose}
          onOpenHelp={onOpenHelp}
          onSwitch2D={onSwitch2D}
        />
      )
      break
    case "none":
    case "name":
    case "notices":
    default:
      // Modal layers (Naming, Upgrade, Help) live outside the world overlay.
      content = null
      break
  }

  useWorldEscape(onClose, content !== null)

  if (content === null) return null

  return (
    <div
      data-slot="world-closeups"
      data-layer={layer.kind}
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden"
    >
      {content}
    </div>
  )
}
