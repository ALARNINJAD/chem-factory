/**
 * Shared dark-fantasy glass & gold className constants for the world-anchored
 * close-up overlay (tags, popovers, back chip). Every colour goes through the
 * `cf-*` design tokens so the CSS theme owns the palette.
 *
 * Kept as plain strings (no cva) so tags / popovers stay tiny and the 3D
 * close-up modules (inventory, chest, discoveries, banner) and the later
 * mixer / market close-ups all share one look.
 */

/** Dark glass panel: walnut glass, brass hairline, deep stage shadow. */
export const WORLD_PANEL =
  "rounded-2xl border border-cf-brass/35 bg-cf-walnut/90 text-cf-parchment shadow-[0_18px_40px_-16px_rgba(0,0,0,0.8)] backdrop-blur-md"

/** Gold primary action (amber fill, walnut ink). */
export const WORLD_PRIMARY_BUTTON =
  "rounded-xl border border-cf-brass/50 bg-cf-amber font-bold text-cf-walnut shadow-md transition-[filter,transform] duration-150 hover:brightness-105 active:scale-[0.98] motion-reduce:transition-none"

/** Quiet secondary action (dark glass pill). */
export const WORLD_SUBTLE_BUTTON =
  "rounded-full border border-cf-brass/30 bg-cf-walnut/80 text-cf-parchment transition-colors duration-150 hover:bg-cf-walnut active:scale-[0.98] motion-reduce:transition-none"

/** Keyboard focus ring shared by every interactive world element. */
export const WORLD_FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-brass"

/** 44 px square icon button (popover close X). */
export const WORLD_ICON_BUTTON =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-cf-brass/30 bg-cf-walnut/80 text-cf-parchment transition-colors duration-150 hover:bg-cf-walnut active:scale-[0.98] motion-reduce:transition-none"

/** Fixed top-left floating "← Back" / station chip. */
export const WORLD_BACK_CHIP =
  "pointer-events-auto fixed top-3 left-3 z-50 inline-flex min-h-11 max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full border border-cf-brass/40 bg-cf-walnut/90 px-3.5 py-2 text-left text-cf-parchment shadow-[0_18px_40px_-16px_rgba(0,0,0,0.8)] backdrop-blur-md transition-colors duration-150 hover:bg-cf-walnut active:scale-[0.98] motion-reduce:transition-none"

/** Tiny keyboard hint (`Esc`). */
export const WORLD_KBD =
  "ml-1 hidden items-center rounded-md border border-cf-brass/35 bg-cf-deepwood/70 px-1.5 py-0.5 font-body text-[10px] leading-none font-bold tracking-wide text-cf-parchment/80 sm:inline-flex"

/** Pill tag base (WorldTag). */
export const WORLD_TAG_BASE =
  "pointer-events-auto inline-flex max-w-[min(15rem,calc(100vw-24px))] items-center gap-1.5 rounded-full border text-left shadow-[0_10px_26px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md transition-[background-color,border-color,color,filter,transform] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"

/** Tone variants of WorldTag (dark glass + gold; amber = primary/selected). */
export const WORLD_TAG_TONES = {
  default:
    "border-cf-brass/35 bg-cf-walnut/90 text-cf-parchment hover:border-cf-brass/60 hover:bg-cf-walnut",
  primary:
    "border-cf-brass/50 bg-cf-amber font-bold text-cf-walnut shadow-md hover:brightness-105",
  ghost:
    "border-dashed border-cf-brass/25 bg-cf-walnut/55 text-cf-parchment/75 hover:border-cf-brass/45 hover:bg-cf-walnut/80 hover:text-cf-parchment",
  selected:
    "border-cf-amber bg-cf-amber font-bold text-cf-walnut shadow-[0_0_0_2px_rgba(242,179,61,0.35),0_10px_26px_-14px_rgba(0,0,0,0.9)]",
  danger:
    "border-cf-alert/60 bg-cf-walnut/90 text-cf-alert hover:border-cf-alert hover:bg-cf-alert/20",
} as const

/** Size variants of WorldTag (`md` = 44 px touch target, `sm` = 40 px). */
export const WORLD_TAG_SIZES = {
  sm: "min-h-10 px-2.5 py-1",
  md: "min-h-11 px-3 py-1.5",
} as const

/** Compact anchored popover bubble (max 300 px, min 220 px, never wider than the viewport). */
export const WORLD_POPOVER =
  "pointer-events-auto relative w-[min(300px,calc(100vw-24px))] min-w-[min(220px,calc(100vw-24px))] max-w-full rounded-2xl border border-cf-brass/35 bg-cf-walnut/90 text-cf-parchment shadow-[0_18px_40px_-16px_rgba(0,0,0,0.8)] backdrop-blur-md outline-none"

/** Decorative pointer stem (rotated square) per `side` (which side of the bubble the anchor is on). */
export const WORLD_POPOVER_STEM = {
  top: "absolute top-0 left-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-t border-l border-cf-brass/35 bg-cf-walnut",
  bottom:
    "absolute bottom-0 left-1/2 z-10 size-3 -translate-x-1/2 translate-y-1/2 rotate-45 border-r border-b border-cf-brass/35 bg-cf-walnut",
  left: "absolute top-1/2 left-0 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-b border-l border-cf-brass/35 bg-cf-walnut",
  right:
    "absolute top-1/2 right-0 z-10 size-3 translate-x-1/2 -translate-y-1/2 rotate-45 border-t border-r border-cf-brass/35 bg-cf-walnut",
} as const

/** Small uppercase overline used for labels inside popovers. */
export const WORLD_OVERLINE =
  "font-body text-[10px] leading-none font-bold tracking-[0.12em] text-cf-parchment/65 uppercase"

/** Inline error / warning copy inside popovers. */
export const WORLD_ALERT_TEXT =
  "rounded-xl border border-cf-alert/45 bg-cf-alert/10 px-2.5 py-1.5 font-body text-xs leading-snug font-bold text-cf-alert"
