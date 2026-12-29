/**
 * World-anchored close-up overlays (dark-fantasy 3D hub).
 *
 * Reusable building blocks for the mixer / market close-ups (added later):
 * - `useWorldAnchors(points)` → one projection loop per close-up;
 * - `<WorldSpot anchors anchorId placement offset estimate>` → pins a DOM box
 *   to a projected world point, writes its own transform (no React renders
 *   per frame) and clamps it inside the viewport;
 * - `<WorldTag>` pill button, `<WorldPopover>` anchored bubble,
 *   `<WorldBackChip>` fixed "← Back · station" chip, `useWorldEscape(onClose)`,
 *   `useWorldAnnounce(message)`;
 * - `clampToViewport`, `spotTopLeft`, `truncateLabel` pure geometry.
 */
export {
  WorldCloseUps,
  type WorldCloseUpProps,
} from "./WorldCloseUps"

export {
  WorldInventoryCloseUp,
  INVENTORY_OVERFULL_NOTE,
  type WorldInventoryCloseUpProps,
} from "./WorldInventoryCloseUp"
export {
  WorldMixerCloseUp,
  type WorldMixerCloseUpProps,
} from "./WorldMixerCloseUp"
export {
  WorldMarketCloseUp,
  type WorldMarketCloseUpProps,
} from "./WorldMarketCloseUp"
export { mixerWellsFor } from "./mixerWells"
export {
  WorldChestCloseUp,
  CHEST_ACTIVE_LINE,
  CHEST_EMPTY_LINE,
  type WorldChestCloseUpProps,
} from "./WorldChestCloseUp"
export {
  WorldDiscoveriesCloseUp,
  DISCOVERY_TAG_LABEL_MAX,
  type WorldDiscoveriesCloseUpProps,
} from "./WorldDiscoveriesCloseUp"
export {
  WorldBannerCloseUp,
  LOGOUT_REDIRECT,
  bannerStats,
  type BannerStats,
  type WorldBannerCloseUpProps,
} from "./WorldBannerCloseUp"

export { WorldSpot, WORLD_SPOT_OFFSCREEN_TRANSFORM, type WorldSpotProps } from "./WorldSpot"
export {
  WorldTag,
  type WorldTagProps,
  type WorldTagSize,
  type WorldTagTone,
} from "./WorldTag"
export {
  WorldPopover,
  type WorldPopoverProps,
  type WorldPopoverSide,
} from "./WorldPopover"
export { WorldBackChip, type WorldBackChipProps } from "./WorldBackChip"

export {
  useWorldAnchors,
  type UseWorldAnchorsOptions,
  type WorldPoints,
} from "./useWorldAnchors"
export {
  useWorldEscape,
  shouldCloseWorldOnEscape,
  isInsideModalPopup,
  MODAL_POPUP_SELECTOR,
} from "./useWorldEscape"
export { useWorldAnnounce } from "./useWorldAnnounce"

export {
  clampToViewport,
  spotTopLeft,
  truncateLabel,
  WORLD_SPOT_MARGIN,
  type ClampedPosition,
  type SpotSize,
  type ViewportSize,
  type WorldSpotPlacement,
} from "./geometry"
export {
  materialPrice,
  slotAmountCaption,
  slotTagAriaLabel,
  shelfUnlockAriaLabel,
  shelfLockedAriaLabel,
  discoveryTypeLabel,
  discoverySoldCopy,
  discoveryTagAriaLabel,
} from "./labels"
export {
  SLOT_TAG_LIFT_Y,
  SLOT_POPOVER_LIFT_Y,
  DISCOVERY_NOTE_Z,
  DISCOVERY_NOTE_Z_STEP,
  DISCOVERY_TAG_GAP_Y,
  CHEST_POPOVER_OFFSET,
  BANNER_POPOVER_DROP_Y,
  BANNER_POPOVER_FORWARD_Z,
  slotTagAnchor,
  slotPopoverAnchor,
  shelfSectionAnchor,
  chestPopoverAnchor,
  discoveryNoteCenter,
  discoveryNoteTagAnchor,
  discoveryBoardAnchor,
  bannerPopoverAnchor,
} from "./worldAnchors"
export {
  SHELF_CENTER_POINT,
  slotTagPointId,
  slotPopoverPointId,
  makeEmptySlot,
  buildShelfSlots,
  buildShelfPoints,
  type ShelfSlotView,
} from "./inventoryModel"
export {
  WORLD_PANEL,
  WORLD_PRIMARY_BUTTON,
  WORLD_SUBTLE_BUTTON,
  WORLD_FOCUS_RING,
  WORLD_ICON_BUTTON,
  WORLD_BACK_CHIP,
  WORLD_KBD,
  WORLD_TAG_BASE,
  WORLD_TAG_TONES,
  WORLD_TAG_SIZES,
  WORLD_POPOVER,
  WORLD_POPOVER_STEM,
  WORLD_OVERLINE,
  WORLD_ALERT_TEXT,
} from "./styles"
