/**
 * Ingredient picker dialog (cozy UX §4.1 step 3, §6.1, §7; design 04 §12.4;
 * FE-4b).
 *
 * Controlled Base UI `Dialog` (focus trap, Esc/backdrop close, focus restore
 * to the invoking well) hosting a parchment `PixelPanel`:
 * - Title "Add ingredient A/B", search field filtered by name
 *   (case-insensitive, auto-focused).
 * - Materials come from the caller (`useMixDraft` → `materials`: inventory
 *   slots aggregated per material, favorites first then name) with a 48 px
 *   `ContainerPreview` (embeds the logo tile), name, owned quantity, a
 *   "Same as Ingredient B" chip + 2 × amount helper when the row matches the
 *   other well, and a 44 px `StarToggle`.
 * - Favorites go through `useToggleFavorite` (PUT/DELETE, optimistic patch
 *   of the inventory cache so the list reorders at once, rollback on error);
 *   the toggle is disabled while its request is pending and failures show
 *   an inline alert.
 * - Empty shelves: "No ingredients yet. Visit the market to stock your
 *   shelves." + **Visit the market** (`onOpenMarket`). No search matches:
 *   a no-results line + **Clear search**.
 * - Picking a material calls `onPick(id)` and closes the dialog. Rows with
 *   0 owned are disabled ("None left on your shelves").
 */

import * as React from "react"
import { cn } from "cn"
import {
  FlaskConicalIcon,
  InfoIcon,
  SearchIcon,
  ShoppingBasketIcon,
  StoreIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { StarToggle } from "@/components/game/StarToggle"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { formatNumber } from "@/lib/format"
import { useToggleFavorite } from "@/queries/mutations/social"
import type { MixMaterial, WellKey } from "./useMixDraft"

export interface IngredientPickerProps {
  /** Controlled open state (Base UI mounts the dialog body only while open). */
  open: boolean
  /** Called on Esc, backdrop, ✕, pick, "Visit the market" or after a pick. */
  onOpenChange: (open: boolean) => void
  /** Well being filled — drives the title and same-ingredient helper. */
  activeWell: WellKey
  /** Aggregated inventory materials, favorites first then name. */
  materials: readonly MixMaterial[]
  /** Material currently in the well being edited (row chip "In Ingredient A"). */
  currentMaterialId?: number | null
  /** Material in the other well ("Same as Ingredient B" + 2× helper). */
  otherMaterialId?: number | null
  /** Current batch amount used for the same-ingredient 2× requirement. */
  amount?: number
  /** Rows are still loading and none are cached yet. */
  loading?: boolean
  /** Called with the picked material id (then the dialog closes). */
  onPick: (materialId: number) => void
  /** "Visit the market" action of the empty state. */
  onOpenMarket?: () => void
  /** Extra classes for the inner PixelPanel. */
  className?: string
}

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Controlled Ingredient picker. Render it inside `MixerCard` (or any hub
 * overlay under `QueryClientProvider`); it portals the dialog to the body.
 */
export function IngredientPicker(props: IngredientPickerProps) {
  const { open, onOpenChange, className } = props
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-slot="ingredient-picker"
        className="block max-h-[88dvh] w-[min(94vw,36rem)] max-w-[min(94vw,36rem)] gap-0 overflow-y-auto rounded-2xl bg-transparent p-0 ring-0 outline-none sm:max-w-[min(94vw,36rem)]"
      >
        <IngredientPickerBody {...props} className={className} />
      </DialogContent>
    </Dialog>
  )
}

/**
 * Popup content. Mounted by Base UI only while open, so the search text,
 * pending-favorite set and favorite error reset every time it closes.
 */
function IngredientPickerBody({
  onOpenChange,
  activeWell,
  materials,
  currentMaterialId = null,
  otherMaterialId = null,
  amount = 1,
  loading = false,
  onPick,
  onOpenMarket,
  className,
}: IngredientPickerProps) {
  const [query, setQuery] = React.useState("")
  const [pendingFavoriteIds, setPendingFavoriteIds] = React.useState<
    ReadonlySet<number>
  >(() => new Set())
  const [favoriteError, setFavoriteError] = React.useState(false)
  const toggleFavorite = useToggleFavorite()

  const letter = activeWell === "a" ? "A" : "B"
  const otherLetter = activeWell === "a" ? "B" : "A"
  const trimmedQuery = query.trim()
  const needle = trimmedQuery.toLowerCase()

  const filtered = React.useMemo(
    () =>
      needle === ""
        ? materials
        : materials.filter((material) =>
            material.name.toLowerCase().includes(needle)
          ),
    [materials, needle]
  )

  const sameAsOther = (material: MixMaterial): boolean =>
    otherMaterialId != null && material.id === otherMaterialId

  const optionLabel = (material: MixMaterial): string => {
    const parts = [
      `Pick ${material.name}`,
      `${formatNumber(material.amount)} owned`,
    ]
    if (material.id === currentMaterialId) {
      parts.push(`currently in Ingredient ${letter}`)
    }
    if (sameAsOther(material)) {
      parts.push(`same as Ingredient ${otherLetter}`)
      if (amount > 0 && material.amount < 2 * amount) {
        parts.push(`needs ${2 * amount} for this batch`)
      }
    }
    if (material.amount <= 0) parts.push("none left")
    return parts.join(", ")
  }

  function handlePick(material: MixMaterial) {
    if (material.amount <= 0) return
    onPick(material.id)
    onOpenChange(false)
  }

  function handleOpenMarket() {
    onOpenChange(false)
    onOpenMarket?.()
  }

  function markPending(materialId: number, pending: boolean) {
    setPendingFavoriteIds((previous) => {
      const next = new Set(previous)
      if (pending) next.add(materialId)
      else next.delete(materialId)
      return next
    })
  }

  function handleFavorite(material: MixMaterial, next: boolean) {
    if (pendingFavoriteIds.has(material.id)) return
    setFavoriteError(false)
    markPending(material.id, true)
    toggleFavorite.mutate(
      { material_id: material.id, favorite: next },
      {
        onError: () => setFavoriteError(true),
        onSettled: () => markPending(material.id, false),
      }
    )
  }

  return (
    <PixelPanel
      data-slot="ingredient-picker-panel"
      data-active-well={activeWell}
      className={cn("w-full", className)}
      bodyClassName="p-0"
    >
      <div className="flex items-stretch justify-between gap-1 border-b border-cf-walnut/60 bg-linear-to-b from-cf-oak to-cf-deepwood text-cf-parchment">
        <DialogTitle className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2.5 font-display text-xs leading-[1.6] font-normal tracking-wide break-words text-cf-parchment uppercase">
          <FlaskConicalIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0">Add ingredient {letter}</span>
        </DialogTitle>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label="Close ingredient picker"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-cf-parchment/15 px-3 text-cf-parchment transition-colors hover:bg-cf-walnut/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-3 p-4">
        <DialogDescription className="font-body text-sm leading-relaxed text-muted-foreground">
          Pick an ingredient for Ingredient {letter}. Favorites are pinned
          first.
        </DialogDescription>

        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-cf-oak"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search ingredients"
            aria-label="Search ingredients"
            autoComplete="off"
            autoFocus
            className="h-11 rounded-lg border-2 border-cf-oak/35 bg-card pr-3 pl-9 font-body text-base text-foreground shadow-sm placeholder:text-muted-foreground/70 focus-visible:border-cf-oak focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
          />
        </div>

        {otherMaterialId != null ? (
          <p
            data-slot="same-ingredient-helper"
            className="flex items-start gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2 font-body text-sm leading-snug font-semibold text-foreground"
          >
            <InfoIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-cf-oak"
            />
            <span>Using the same ingredient twice? This uses 2× the amount.</span>
          </p>
        ) : null}

        {loading && materials.length === 0 ? (
          <p
            role="status"
            data-slot="ingredient-picker-loading"
            className="rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center font-body text-sm font-semibold text-muted-foreground"
          >
            Opening your shelves…
          </p>
        ) : materials.length === 0 ? (
          <div
            data-slot="ingredient-picker-empty"
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-12 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
            >
              <ShoppingBasketIcon aria-hidden="true" className="size-6" />
            </span>
            <p className="max-w-sm font-pixel text-base leading-snug font-semibold text-foreground">
              No ingredients yet. Visit the market to stock your shelves.
            </p>
            {onOpenMarket ? (
              <PendingButton
                type="button"
                onClick={handleOpenMarket}
                icon={<StoreIcon aria-hidden="true" />}
              >
                Visit the market
              </PendingButton>
            ) : null}
          </div>
        ) : filtered.length === 0 ? (
          <div
            data-slot="ingredient-picker-no-results"
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-5 text-center"
          >
            <p className="font-body text-sm font-bold text-foreground">
              No ingredients match “{trimmedQuery}”.
            </p>
            <PendingButton
              type="button"
              variant="outline"
              onClick={() => setQuery("")}
              className={OUTLINE_BUTTON_CLASSES}
            >
              Clear search
            </PendingButton>
          </div>
        ) : (
          <ul
            aria-label="Ingredients on your shelves"
            data-slot="ingredient-options"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {filtered.map((material) => {
              const isOther = sameAsOther(material)
              const noneLeft = material.amount <= 0
              const shortSame = isOther && amount > 0 && material.amount < 2 * amount
              return (
                <li
                  key={material.id}
                  data-slot="ingredient-option"
                  data-material-id={material.id}
                  data-favorite={material.favorite ? "true" : "false"}
                  className="flex items-stretch gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => handlePick(material)}
                    disabled={noneLeft}
                    aria-label={optionLabel(material)}
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-xl border border-cf-frame/15 bg-card px-2.5 py-1.5 text-left shadow-sm transition-[scale,box-shadow,background-color,filter] hover:bg-cf-frost active:scale-[0.98] focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion disabled:pointer-events-none disabled:opacity-60"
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
                        data-part="meta"
                        className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-body text-xs leading-snug font-bold text-muted-foreground"
                      >
                        <span>{formatNumber(material.amount)} owned</span>
                        {material.id === currentMaterialId ? (
                          <span className="rounded-md border border-cf-oak/30 bg-cf-brass/50 px-1.5 text-foreground">
                            In Ingredient {letter}
                          </span>
                        ) : null}
                        {isOther ? (
                          <span className="rounded-md border border-cf-oak/30 bg-cf-frost px-1.5 text-foreground">
                            Same as Ingredient {otherLetter}
                          </span>
                        ) : null}
                      </span>
                      {noneLeft ? (
                        <span className="mt-1 block font-body text-xs leading-snug font-bold text-cf-alert">
                          None left on your shelves
                        </span>
                      ) : shortSame ? (
                        <span
                          data-slot="ingredient-same-shortfall"
                          className="mt-1 flex items-start gap-1 font-body text-xs leading-snug font-bold text-cf-alert"
                        >
                          <TriangleAlertIcon
                            aria-hidden="true"
                            className="mt-0.5 size-3.5 shrink-0"
                          />
                          <span>
                            Needs {formatNumber(2 * amount)} for a
                            same-ingredient batch — you have{" "}
                            {formatNumber(material.amount)}.
                          </span>
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <StarToggle
                    pressed={material.favorite}
                    pending={pendingFavoriteIds.has(material.id)}
                    onPressedChange={(next) => handleFavorite(material, next)}
                    aria-label={
                      material.favorite
                        ? `Remove ${material.name} from favorites`
                        : `Add ${material.name} to favorites`
                    }
                    className="self-center"
                  />
                </li>
              )
            })}
          </ul>
        )}

        {favoriteError ? (
          <p
            role="alert"
            data-slot="ingredient-picker-favorite-error"
            className="rounded-xl border border-cf-alert/50 bg-cf-alert/10 px-3 py-2 text-center font-body text-sm font-bold text-cf-alert"
          >
            Couldn&apos;t update that favorite. Try again.
          </p>
        ) : null}

        {materials.length > 0 ? (
          <p className="text-center font-body text-xs leading-snug font-semibold text-muted-foreground">
            Favorites first, then by name · {materials.length} on your shelves
          </p>
        ) : null}
      </div>
    </PixelPanel>
  )
}

export default IngredientPicker
