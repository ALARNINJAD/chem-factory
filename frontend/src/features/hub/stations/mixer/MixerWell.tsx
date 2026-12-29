/**
 * Ingredient well for one mixer draft slot (cozy UX §4.1 steps 2–4; FE-4a).
 *
 * Two wells (Ingredient A + Ingredient B) sit side by side in the Mixer
 * card. Each is a labelled region (`Ingredient A` / `Ingredient B`):
 * - Empty: a 44 px+ dashed "Drop or pick an ingredient" button that opens
 *   the Ingredient picker.
 * - Filled: the material's `ContainerPreview` (which embeds its `LogoBadge`
 *   tile) + name + total owned quantity, a 44 px Remove button, and — when
 *   the current batch needs more than the shelves hold — an icon + text
 *   warning ("Only 3 owned — this batch needs 4.").
 *
 * Purely presentational: the card passes the selected material, the quantity
 * this batch consumes from the well, and the pick/clear callbacks.
 */

import * as React from "react"
import { cn } from "cn"
import { PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import type { LogoGrid, MaterialType } from "@/api/types"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { formatNumber } from "@/lib/format"
import type { WellKey } from "./useMixDraft"

/** Minimal material shape a well needs (a `MixMaterial` satisfies it). */
export interface MixerWellMaterial {
  id: number
  name: string
  type?: MaterialType | ""
  logo?: LogoGrid | null
  /** Total owned quantity summed across every matching inventory slot. */
  amount: number
  /** `true` for the placeholder of a drafted ingredient no longer on the shelves. */
  missing?: boolean
}

export interface MixerWellProps {
  /** Which well this is (`a` = Ingredient A, `b` = Ingredient B). */
  well: WellKey
  /** Selected material, or `null`/omitted for the empty state. */
  material?: MixerWellMaterial | null
  /**
   * Units of this material the current batch consumes from this well
   * (`amount`, or `2 × amount` when the same ingredient fills both wells).
   * Omit to hide the line.
   */
  needed?: number
  /** Opens the Ingredient picker for this well (empty state + filled "Change"). */
  onPick?: () => void
  /** Clears this well (44 px Remove). */
  onClear?: () => void
  /** Disables every control while the draft is submitting. */
  disabled?: boolean
  className?: string
}

const REMOVE_BUTTON_CLASSES =
  "size-11 min-h-11 min-w-11 shrink-0 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment text-cf-walnut shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * One ingredient well (Ingredient A or B) with empty / filled states.
 * Works in the 3D docked card, the mobile sheet and the 2D workbench alike.
 */
export function MixerWell({
  well,
  material = null,
  needed,
  onPick,
  onClear,
  disabled = false,
  className,
}: MixerWellProps) {
  const letter = well === "a" ? "A" : "B"
  const headingId = React.useId()
  const filled = material != null
  const short =
    material != null && needed != null && needed > material.amount

  return (
    <section
      aria-labelledby={headingId}
      data-slot="mixer-well"
      data-well={well}
      data-filled={filled ? "true" : "false"}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass font-pixel text-xs leading-none font-bold text-foreground shadow-sm"
        >
          {letter}
        </span>
        <h3
          id={headingId}
          className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase"
        >
          Ingredient {letter}
        </h3>
      </div>

      {material ? (
        <div
          data-slot="mixer-well-card"
          data-missing={material.missing ? "true" : undefined}
          className={cn(
            "flex flex-1 flex-col gap-2 rounded-xl border-2 p-2 shadow-sm",
            short
              ? "border-cf-alert/60 bg-cf-alert/10"
              : "border-cf-oak/25 bg-cf-frost/70"
          )}
        >
          <div className="flex items-start gap-2">
            <button
              type="button"
              onClick={onPick}
              disabled={disabled || !onPick}
              aria-label={`Change ingredient ${letter}: ${material.name}`}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-left transition-colors hover:bg-cf-brass/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion disabled:pointer-events-none disabled:opacity-60"
            >
              <ContainerPreview
                type={material.type}
                logo={material.logo}
                materialId={material.id}
                size="sm"
                decorative
              />
              <span className="min-w-0 flex-1">
                <span
                  data-part="name"
                  className="block font-pixel text-sm leading-snug font-semibold break-words text-foreground"
                >
                  {material.name}
                </span>
                <span
                  data-part="owned"
                  className="mt-0.5 block font-body text-xs leading-snug font-bold text-muted-foreground"
                >
                  Owned:{" "}
                  <span className="text-foreground">
                    {formatNumber(material.amount)}
                  </span>
                </span>
              </span>
            </button>
            <PendingButton
              type="button"
              variant="outline"
              size="icon"
              onClick={onClear}
              disabled={disabled || !onClear}
              aria-label={`Remove ingredient ${letter}`}
              title={`Remove ingredient ${letter}`}
              icon={<XIcon aria-hidden="true" />}
              className={REMOVE_BUTTON_CLASSES}
            />
          </div>
          {needed != null ? (
            <p
              data-slot="mixer-well-need"
              className={cn(
                "flex items-start gap-1.5 font-body text-xs leading-snug font-bold",
                short ? "text-cf-alert" : "text-muted-foreground"
              )}
            >
              {short ? (
                <TriangleAlertIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0"
                />
              ) : null}
              <span>
                {short
                  ? `Only ${formatNumber(material.amount)} owned — this batch needs ${formatNumber(needed)}.`
                  : `This batch uses ${formatNumber(needed)}.`}
              </span>
            </p>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          onClick={onPick}
          disabled={disabled || !onPick}
          data-slot="mixer-well-empty"
          className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-3 py-3 text-center transition-colors hover:bg-cf-frost/70 focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion disabled:pointer-events-none disabled:opacity-60"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-10 items-center justify-center rounded-full border border-cf-oak/40 bg-cf-parchment text-cf-oak"
          >
            <PlusIcon aria-hidden="true" className="size-5" />
          </span>
          <span className="flex flex-col items-center gap-0.5">
            <span className="font-body text-sm leading-snug font-bold text-foreground">
              Drop or pick an ingredient
            </span>
            <span className="font-body text-xs leading-snug font-semibold text-muted-foreground">
              Add ingredient {letter}
            </span>
          </span>
        </button>
      )}
    </section>
  )
}

export default MixerWell
