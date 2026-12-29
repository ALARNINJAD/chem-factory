/**
 * DragGhost — the fixed-position DOM ghost that follows the cursor while a
 * hub drag is active (design 04 §8.1; UX §5; FE-3b, DOM overlay variant).
 *
 * Purely presentational and `aria-hidden` (the drag start / hover / drop
 * announcements carry the meaning): the container preview (`ContainerPreview`
 * + `LogoBadge`), the material name and the quantity, or the mystery vessel
 * (`ContainerPreview empty` + `?` seal) for an unnamed ready result. Position
 * is written straight to the element's transform by the DragLayer (no React
 * state per pointer move, no trailing animation; under reduced motion it still
 * follows the pointer — it is direct-manipulation feedback, not decoration).
 */
import type { RefObject } from "react"

import { ContainerPreview } from "@/components/game/ContainerPreview"
import { formatNumber } from "@/lib/format"
import type { DragGhostModel } from "./dragModel"

/** Off-screen start transform until the first pointer position is written. */
export const GHOST_INITIAL_TRANSFORM = "translate3d(-9999px, -9999px, 0)"

const GHOST_STYLE = { transform: GHOST_INITIAL_TRANSFORM } as const

export interface DragGhostProps {
  model: DragGhostModel
  /** Ref the DragLayer uses to write `transform` on pointer moves. */
  ghostRef: RefObject<HTMLDivElement | null>
}

/** Cursor-following drag ghost (non-interactive, hidden from assistive tech). */
export function DragGhost({ model, ghostRef }: DragGhostProps) {
  const label = model.unnamed ? "A new material!" : model.name
  return (
    <div
      ref={ghostRef}
      data-slot="drag-ghost"
      data-kind={model.kind}
      data-unnamed={model.unnamed ? "true" : undefined}
      aria-hidden="true"
      style={GHOST_STYLE}
      className="pointer-events-none fixed top-0 left-0 z-[70] flex w-max max-w-[208px] items-center gap-2 rounded-2xl border border-cf-frame/20 bg-cf-parchment px-2.5 py-2 text-cf-walnut shadow-lg shadow-black/25 will-change-transform select-none"
    >
      {model.unnamed ? (
        <span className="relative inline-flex size-12 shrink-0 items-center justify-center rounded-full border-2 border-cf-oak/60 bg-cf-parchment/80">
          <ContainerPreview empty size="sm" decorative />
          <span
            aria-hidden="true"
            data-slot="drag-ghost-seal"
            className="absolute -right-0.5 -bottom-0.5 inline-flex size-5 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass font-pixel text-xs leading-none font-bold text-foreground shadow-sm"
          >
            ?
          </span>
        </span>
      ) : (
        <ContainerPreview
          type={model.type}
          logo={model.logo}
          materialId={model.materialId ?? model.name}
          size="sm"
          decorative
        />
      )}
      <span className="flex min-w-0 flex-col">
        <span className="max-w-[8.5rem] truncate font-pixel text-sm leading-tight font-bold">
          {label}
        </span>
        {model.amount > 0 ? (
          <span
            data-slot="drag-ghost-qty"
            className="font-body text-xs leading-tight font-bold text-cf-oak"
          >
            ×{formatNumber(model.amount)}
          </span>
        ) : null}
      </span>
    </div>
  )
}

export default DragGhost
