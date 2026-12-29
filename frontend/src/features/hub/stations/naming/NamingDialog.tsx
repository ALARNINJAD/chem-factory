/**
 * Naming dialog + 10×10 logo editor host for a discovered mix (design 04 §2
 * C5/C10/C13, §11, §12, FE-4d/FE-4e; cozy UX §4.2).
 *
 * Controlled and reusable from the Mixer card, HubShell/LayerStack and the 2D
 * Workbench: `{ open, onOpenChange, mix }`. Mount it once under a
 * `QueryClientProvider`; it wires `useNameMix` + `usePickMix`, invalidations,
 * the discoveries cache and toasts itself, and renders no Three.js.
 *
 * Flows (§11.2):
 * - `mode: "pick"` (default): **Save & pick up** validates → `nameMix` →
 *   `pickMix({ id: returned.id })`. Pick success → toast + close + `onSuccess`.
 *   Pick failure after the name was saved (e.g. 409 `inventory full`) → the
 *   dialog becomes the **Named!** card (`{name} is saved…`, **Open market**,
 *   **Unlock shelf** when `onUnlockShelf` is provided, **Try pick up again**,
 *   **Done for now**); the name is never lost. **Save name only** → `nameMix`
 *   only, toast + close.
 * - `mode: "nameOnly"`: **Save name** → `nameMix` only (no pick attempt); toast
 *   "Named ‘{name}’." + "Pick it up when you have room." + close.
 * - Mixes that are already named (`!is_new` or non-empty `material_name`), and
 *   409 `mix already named` responses, show an **Already named** state with a
 *   pick-only action (`usePickMix`); renaming is not supported.
 * - Server errors are mapped to friendly inline copy and keep every field,
 *   logo cell and toggle: 409 name taken → under Name + focus Name; 400 field
 *   errors → under that field; network/5xx → inline banner; 404/403 → toast +
 *   close + refetch; 409 already named → refetch + pick-only state.
 * - Dirty guard: closing with changes asks "Discard this name?" (**Keep
 *   editing** / **Discard**); an untouched form closes immediately. Pending
 *   requests lock every control and ignore Esc/close.
 *
 * Callbacks: `onNamed(mix)` fires as soon as the name is saved (also when the
 * following pick fails); `onSuccess({ mix, picked, flow })` fires when the
 * flow completes successfully, after the dialog has asked to close. Recovery
 * actions (`onOpenMarket`, `onUnlockShelf`) close the dialog first, then run.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  BoxIcon,
  DropletIcon,
  FlaskConicalIcon,
  InfoIcon,
  MinusIcon,
  PlusIcon,
  SparklesIcon,
  WindIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"

import { AlertBanner } from "@/components/game/AlertBanner"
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useToast } from "@/components/ui/use-toast"
import { recordMixDiscovery } from "@/lib/discoveries"
import { serializeLogoDraft } from "@/lib/logo"
import type { MaterialType, Mix } from "@/api/types"
import { qk } from "@/queries/keys"
import { invalidateResources } from "@/queries/mutations/invalidation"
import { useNameMix, usePickMix } from "@/queries/mutations/mixer"
import {
  mixerSlotFromStation,
  resolveNameInvoker,
} from "@/features/hub/stations/mixer/ReadyResult"
import { emitPickArc } from "@/features/hub/world/pickArcBus"
import { LogoEditor } from "./LogoEditor"
import {
  MATERIAL_TYPE_OPTIONS,
  NAMING_COPY,
  NAME_MAX_RUNES,
  MIX_TIME_DEFAULT,
  PRICE_MIN,
  MIX_TIME_MIN,
  MIX_TIME_MAX,
  buildNewMaterialRequest,
  createInitialNamingForm,
  isMixNamed,
  isNamingDirty,
  mapNamingError,
  mapPickFailure,
  parseWholeNumber,
  priceHelperText,
  resolvePriceMax,
  resolveSuggestedPrice,
  runeLength,
  showNameCounter,
  validateNaming,
} from "./namingForm"
import type {
  FocusableNamingField,
  NamingErrorInfo,
  NamingField,
  NamingFieldErrors,
  NamingForm,
  NamingMode,
  NamingPriceBounds,
  PickFailureInfo,
} from "./namingForm"

/** How a naming flow finished successfully. */
export interface NamingSuccess {
  /** The named mix (server response of `nameMix`, or the named mix passed in). */
  mix: Mix
  /** `true` when the mix was picked up into the shelves during this flow. */
  picked: boolean
  /** `"pick"` = Save & pick up / Save name only; `"nameOnly"` = Save name; `"already-named"` = pick-only. */
  flow: "pick" | "nameOnly" | "already-named"
}

export interface NamingDialogProps {
  /** Controlled open state (only open when `mix` is non-null). */
  open: boolean
  /** Called with `false` when the dialog should close (Esc, backdrop, ✕, Discard, Done for now, success). Ignored while pending. */
  onOpenChange: (open: boolean) => void
  /** Unnamed ready mix to name, or an already-named mix (pick-only state). `null` renders nothing. */
  mix: Mix | null
  /** Entry mode. `"pick"` (default) shows "Save & pick up" + "Save name only"; `"nameOnly"` shows only "Save name". */
  mode?: NamingMode
  /** Fired as soon as the name is saved (even if the following pick fails). */
  onNamed?: (mix: Mix) => void
  /** Recovery: open the market (Sell tab) from the Named! / full-shelf states; the dialog closes first. */
  onOpenMarket?: () => void
  /** Recovery: unlock the next shelf. Only rendered when provided (caller checks `next_shelf_cost !== null`); the dialog closes first. */
  onUnlockShelf?: () => void
  /** Fired when the flow finishes successfully, after the dialog asked to close (e.g. to move focus). */
  onSuccess?: (result: NamingSuccess) => void
  /** Extra classes for the `PixelPanel` frame. */
  className?: string
}

type Phase = "form" | "named" | "already-named"
type PendingKind = "name" | "pick" | null

interface BannerState {
  title: string
  detail?: string
}

interface NamingBodyHandle {
  /** Esc/backdrop/close request: ignores while pending, asks before discarding edits. */
  requestClose: () => void
}

/** Queries refreshed after an uncertain or stale naming/pick outcome (§12.2–§12.3). */
const REFETCH_KEYS = [qk.mixes, qk.mixers, qk.inventory, qk.profile] as const

const INPUT_CLASS =
  "h-11 rounded-lg border-2 border-cf-oak/35 bg-card px-3 font-body text-base text-cf-walnut shadow-sm placeholder:text-muted-foreground/70 focus-visible:border-cf-oak focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion aria-invalid:border-cf-alert aria-invalid:bg-cf-alert/10 aria-invalid:ring-2 aria-invalid:ring-cf-alert/25 md:text-base"

const STEP_BUTTON_CLASS =
  "size-11 min-h-11 min-w-11 shrink-0 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment text-cf-walnut shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

const FIELD_LABEL_CLASS = "font-pixel text-base font-bold text-cf-walnut"

const TYPE_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 flex-1 items-center justify-center gap-1.5 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment px-2 font-body text-sm font-bold text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion disabled:cursor-not-allowed disabled:opacity-50 aria-checked:border-cf-amber/70 aria-checked:bg-cf-brass/40"

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

const TYPE_ICONS: Record<MaterialType, React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>> = {
  solid: BoxIcon,
  gas: WindIcon,
  liquid: DropletIcon,
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "")
}

/** Server-named mix name, falling back to what the player typed. */
function displayName(saved: Mix | null, typed: string): string {
  const name = saved?.material_name
  return name !== undefined && name.trim() !== "" ? name : typed
}

/**
 * Naming dialog. Mount once (HubShell / LayerStack / 2D Workbench) and drive
 * it with `{ open, onOpenChange, mix }`.
 */
function NamingDialog({
  open,
  onOpenChange,
  mix,
  mode = "pick",
  onNamed,
  onOpenMarket,
  onUnlockShelf,
  onSuccess,
  className,
}: NamingDialogProps) {
  const bodyRef = React.useRef<NamingBodyHandle>(null)

  function handleRootOpenChange(next: boolean) {
    if (next) {
      onOpenChange(true)
      return
    }
    if (bodyRef.current !== null) bodyRef.current.requestClose()
    else onOpenChange(false)
  }

  return (
    <Dialog open={open && mix != null} onOpenChange={handleRootOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-slot="naming-dialog"
        className="block max-h-[90dvh] w-[min(92vw,53.5rem)] max-w-[min(92vw,53.5rem)] gap-0 overflow-y-auto rounded-2xl bg-transparent p-0 ring-0 outline-none sm:max-w-[min(92vw,53.5rem)]"
      >
        {mix != null ? (
          <NamingDialogBody
            key={`${mix.id}:${mode}`}
            ref={bodyRef}
            mix={mix}
            mode={mode}
            onOpenChange={onOpenChange}
            onNamed={onNamed}
            onOpenMarket={onOpenMarket}
            onUnlockShelf={onUnlockShelf}
            onSuccess={onSuccess}
            className={className}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

interface NamingDialogBodyProps {
  mix: Mix
  mode: NamingMode
  onOpenChange: (open: boolean) => void
  onNamed?: (mix: Mix) => void
  onOpenMarket?: () => void
  onUnlockShelf?: () => void
  onSuccess?: (result: NamingSuccess) => void
  className?: string
}

interface WholeNumberFieldProps {
  id: string
  value: string
  onChange: (next: string) => void
  min: number
  max: number
  fallback: number
  /** Accessible noun for the step buttons (e.g. "price" → "Decrease price"). */
  noun: string
  disabled: boolean
  invalid: boolean
  describedBy?: string
  inputRef: React.RefObject<HTMLInputElement | null>
}

/** Text input (`inputMode="numeric"`) with 44 px −/+ step buttons; raw text stays editable. */
function WholeNumberField({
  id,
  value,
  onChange,
  min,
  max,
  fallback,
  noun,
  disabled,
  invalid,
  describedBy,
  inputRef,
}: WholeNumberFieldProps) {
  const parsed = parseWholeNumber(value)
  const step = (delta: number) => {
    const base = parsed ?? fallback
    onChange(String(Math.min(max, Math.max(min, base + delta))))
  }
  return (
    <div className="flex items-center gap-1.5">
      <PendingButton
        variant="outline"
        size="icon"
        disabled={disabled || (parsed !== null && parsed <= min)}
        aria-label={`Decrease ${noun}`}
        icon={<MinusIcon aria-hidden="true" />}
        className={STEP_BUTTON_CLASS}
        onClick={() => step(-1)}
      />
      <Input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(INPUT_CLASS, "w-24 px-1 text-center font-pixel text-lg font-bold tabular-nums md:text-lg")}
      />
      <PendingButton
        variant="outline"
        size="icon"
        disabled={disabled || (parsed !== null && parsed >= max)}
        aria-label={`Increase ${noun}`}
        icon={<PlusIcon aria-hidden="true" />}
        className={STEP_BUTTON_CLASS}
        onClick={() => step(1)}
      />
    </div>
  )
}

/**
 * Dialog body. Mounted only while open and keyed by mix id + mode, so the
 * form, undo stack, phase and server-error state reset whenever the target
 * changes or the dialog reopens — no state-sync effects.
 */
function NamingDialogBody({
  ref,
  mix,
  mode,
  onOpenChange,
  onNamed,
  onOpenMarket,
  onUnlockShelf,
  onSuccess,
  className,
}: NamingDialogBodyProps & { ref?: React.Ref<NamingBodyHandle> }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const nameMix = useNameMix()
  const pickMix = usePickMix()

  // Economy v2 naming bounds: unnamed mixes carry `suggested_price`/`max_price`
  // (named mixes omit them → defaults: suggestion 25, cap 1,000,000).
  const priceBounds: NamingPriceBounds = {
    suggestedPrice: mix.suggested_price,
    maxPrice: mix.max_price,
  }
  const priceMax = resolvePriceMax(priceBounds.maxPrice)
  const suggestedPrice = resolveSuggestedPrice(priceBounds)

  const [initial] = React.useState<NamingForm>(() =>
    createInitialNamingForm(mix.id, priceBounds)
  )
  const [form, setForm] = React.useState<NamingForm>(initial)
  const [phase, setPhase] = React.useState<Phase>(() =>
    isMixNamed(mix) ? "already-named" : "form"
  )
  const [savedMix, setSavedMix] = React.useState<Mix | null>(null)
  const [pending, setPending] = React.useState<PendingKind>(null)
  const pendingRef = React.useRef<PendingKind>(null)
  const [fieldErrors, setFieldErrors] = React.useState<NamingFieldErrors>({})
  const [banner, setBanner] = React.useState<BannerState | null>(null)
  const [pickFailure, setPickFailure] = React.useState<PickFailureInfo | null>(null)
  const [pickOnlyError, setPickOnlyError] = React.useState<PickFailureInfo | null>(null)
  const [confirmDiscard, setConfirmDiscard] = React.useState(false)

  const nameRef = React.useRef<HTMLInputElement>(null)
  const priceRef = React.useRef<HTMLInputElement>(null)
  const mixTimeRef = React.useRef<HTMLInputElement>(null)
  const typeRefs = React.useRef<Record<MaterialType, HTMLButtonElement | null>>({
    solid: null,
    gas: null,
    liquid: null,
  })
  const confirmReturnFocusRef = React.useRef<HTMLElement | null>(null)

  const idBase = safeId(React.useId())
  const ids = {
    form: `${idBase}-form`,
    name: `${idBase}-name`,
    nameError: `${idBase}-name-error`,
    nameCounter: `${idBase}-name-counter`,
    price: `${idBase}-price`,
    priceHelp: `${idBase}-price-help`,
    priceError: `${idBase}-price-error`,
    mixTime: `${idBase}-mix-time`,
    mixTimeHelp: `${idBase}-mix-time-help`,
    mixTimeError: `${idBase}-mix-time-error`,
    typeLabel: `${idBase}-type-label`,
    typeError: `${idBase}-type-error`,
    favoriteLabel: `${idBase}-favorite-label`,
    favoriteHelp: `${idBase}-favorite-help`,
    description: `${idBase}-description`,
    discardTitle: `${idBase}-discard-title`,
    discardBody: `${idBase}-discard-body`,
  }

  const isPending = pending !== null
  const nameCount = runeLength(form.name)

  function setPendingBoth(next: PendingKind) {
    pendingRef.current = next
    setPending(next)
  }

  function focusField(field: NamingField) {
    if (field === "name") nameRef.current?.focus()
    else if (field === "price") priceRef.current?.focus()
    else if (field === "mixTime") mixTimeRef.current?.focus()
  }

  /**
   * Focus after the pending state has re-enabled the inputs: a disabled input
   * ignores `.focus()`, so server-error handling waits one tick.
   */
  function focusFieldAfterUnlock(field: NamingField) {
    window.setTimeout(() => focusField(field), 0)
  }

  function updateForm(patch: Partial<NamingForm>, field?: FocusableNamingField) {
    setForm((prev) => ({ ...prev, ...patch }))
    setBanner(null)
    if (field !== undefined) {
      setFieldErrors((prev) => {
        if (prev[field] === undefined) return prev
        const next = { ...prev }
        delete next[field]
        return next
      })
    }
  }

  // --- Dirty guard / close ------------------------------------------------

  function openDiscardConfirm() {
    const active = document.activeElement
    confirmReturnFocusRef.current = active instanceof HTMLElement ? active : null
    setConfirmDiscard(true)
  }

  function keepEditing() {
    setConfirmDiscard(false)
    const target = confirmReturnFocusRef.current ?? nameRef.current
    window.setTimeout(() => target?.focus(), 0)
  }

  function requestClose() {
    if (pendingRef.current !== null) return
    if (confirmDiscard) {
      keepEditing()
      return
    }
    if (phase === "form" && isNamingDirty(form, initial)) {
      openDiscardConfirm()
      return
    }
    onOpenChange(false)
  }

  function discardAndClose() {
    setConfirmDiscard(false)
    if (pendingRef.current !== null) return
    onOpenChange(false)
  }

  function leaveTo(action?: () => void) {
    if (pendingRef.current !== null) return
    onOpenChange(false)
    action?.()
  }

  React.useImperativeHandle(ref, () => ({ requestClose }))

  // --- Server error handling ---------------------------------------------

  function applyNamingError(info: NamingErrorInfo) {
    if (info.kind === "already-named") {
      void invalidateResources(queryClient, [qk.mixes, qk.mixers])
      setFieldErrors({})
      setBanner(null)
      setSavedMix(null)
      setPhase("already-named")
      return
    }
    if (info.kind === "gone") {
      void invalidateResources(queryClient, REFETCH_KEYS)
      toast({ title: info.title, type: "error" })
      onOpenChange(false)
      return
    }
    if (info.kind === "field" || info.kind === "name-taken") {
      const field = info.field
      const message = info.fieldError ?? info.title
      if (field === "name" || field === "price" || field === "mixTime") {
        setFieldErrors((prev) => ({ ...prev, [field]: message }))
        focusFieldAfterUnlock(field)
        return
      }
      // invalid type/logo: no focusable control of our own — show the banner.
      setBanner({ title: message })
      return
    }
    setBanner({ title: info.title, detail: info.detail })
    if (info.refetch) void invalidateResources(queryClient, REFETCH_KEYS)
  }

  // --- Submit flows -------------------------------------------------------

  async function submit(intent: "pick" | "name-only") {
    if (pendingRef.current !== null) return
    setBanner(null)
    const validation = validateNaming(form, priceBounds)
    if (!validation.valid) {
      setFieldErrors(validation.errors)
      if (validation.firstInvalid !== null) focusField(validation.firstInvalid)
      return
    }
    const request = buildNewMaterialRequest(form, mix.id, priceBounds)
    if (request === null) return
    setFieldErrors({})
    setPendingBoth("name")

    let named: Mix
    try {
      named = await nameMix.mutateAsync(request)
    } catch (error) {
      setPendingBoth(null)
      applyNamingError(mapNamingError(error))
      return
    }

    // The name is saved: record it locally right away, then notify the caller.
    recordMixDiscovery(named)
    onNamed?.(named)
    const finalName = displayName(named, request.name)

    if (intent === "name-only") {
      setPendingBoth(null)
      if (mode === "nameOnly") {
        toast({
          title: `Named ‘${finalName}’.`,
          description: "Pick it up when you have room.",
          type: "success",
        })
        onOpenChange(false)
        onSuccess?.({ mix: named, picked: false, flow: "nameOnly" })
      } else {
        toast({
          title: `Named ‘${finalName}’!`,
          description: "It’s waiting for you at the mixer — pick it up whenever you like.",
          type: "success",
        })
        onOpenChange(false)
        onSuccess?.({ mix: named, picked: false, flow: "pick" })
      }
      return
    }

    setSavedMix(named)
    setPendingBoth("pick")
    try {
      const picked = await pickMix.mutateAsync({ id: named.id })
      if (!picked.is_picked) {
        setPickFailure(mapPickFailure(null, finalName))
        setPhase("named")
        setPendingBoth(null)
        void invalidateResources(queryClient, REFETCH_KEYS)
        return
      }
      setPendingBoth(null)
      toast({
        title: `Named ‘${finalName}’!`,
        description: `Picked up ${named.amount} × ${finalName}.`,
        type: "success",
      })
      emitPickArc({
        slot: mixerSlotFromStation(resolveNameInvoker()) ?? 1,
        mixId: named.id,
        name: finalName,
        type: named.material_type,
        logo: named.material_logo,
        materialId: named.material_id,
      })
      onOpenChange(false)
      onSuccess?.({ mix: named, picked: true, flow: "pick" })
    } catch (error) {
      const failure = mapPickFailure(error, finalName)
      setPickFailure(failure)
      setPhase("named")
      setPendingBoth(null)
      if (failure.refetch) void invalidateResources(queryClient, REFETCH_KEYS)
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit(mode === "nameOnly" ? "name-only" : "pick")
  }

  // --- Pick-only retry (Named! card & already-named state) ----------------

  async function retryPick() {
    if (pendingRef.current !== null) return
    const namedNow = phase === "named"
    const target = namedNow && savedMix !== null ? savedMix : mix
    const targetName = namedNow
      ? displayName(savedMix, form.name)
      : mix.material_name.trim() !== ""
        ? mix.material_name
        : "your brew"
    setPendingBoth("pick")
    try {
      const picked = await pickMix.mutateAsync({ id: target.id })
      if (!picked.is_picked) {
        const failure = mapPickFailure(null, targetName, !namedNow)
        if (namedNow) setPickFailure(failure)
        else setPickOnlyError(failure)
        setPendingBoth(null)
        void invalidateResources(queryClient, REFETCH_KEYS)
        return
      }
      setPendingBoth(null)
      toast({
        title: `Picked up ${target.amount} × ${targetName}.`,
        type: "success",
      })
      emitPickArc({
        slot: mixerSlotFromStation(resolveNameInvoker()) ?? 1,
        mixId: target.id,
        name: targetName,
        type: target.material_type,
        logo: target.material_logo,
        materialId: target.material_id,
      })
      onOpenChange(false)
      onSuccess?.({
        mix: target,
        picked: true,
        flow: namedNow ? "pick" : "already-named",
      })
    } catch (error) {
      const failure = mapPickFailure(error, targetName, !namedNow)
      if (namedNow) setPickFailure(failure)
      else setPickOnlyError(failure)
      setPendingBoth(null)
      if (failure.refetch) void invalidateResources(queryClient, REFETCH_KEYS)
    }
  }

  // --- Type radio group keyboard -----------------------------------------

  function handleTypeKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (isPending) return
    const currentIndex = MATERIAL_TYPE_OPTIONS.findIndex((o) => o.value === form.type)
    const count = MATERIAL_TYPE_OPTIONS.length
    let nextIndex = -1
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (currentIndex + 1) % count
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (currentIndex + count - 1) % count
    else if (event.key === "Home") nextIndex = 0
    else if (event.key === "End") nextIndex = count - 1
    if (nextIndex < 0) return
    event.preventDefault()
    const nextType = MATERIAL_TYPE_OPTIONS[nextIndex].value
    updateForm({ type: nextType }, undefined)
    typeRefs.current[nextType]?.focus()
  }

  // --- Derived display -----------------------------------------------------

  const headerTitle =
    phase === "named"
      ? NAMING_COPY.namedTitle
      : phase === "already-named"
        ? NAMING_COPY.alreadyNamedTitle
        : NAMING_COPY.title
  const HeaderIcon =
    phase === "named" ? SparklesIcon : phase === "already-named" ? InfoIcon : FlaskConicalIcon
  const typedName = displayName(savedMix, form.name)
  const readyAmount = (savedMix ?? mix).amount
  const alreadyNamed = mix.material_name.trim() !== "" ? mix.material_name : "your brew"

  const nameDescribedBy =
    [
      fieldErrors.name !== undefined ? ids.nameError : undefined,
      showNameCounter(form.name) ? ids.nameCounter : undefined,
    ]
      .filter(Boolean)
      .join(" ") || undefined
  const priceDescribedBy = [
    ids.priceHelp,
    fieldErrors.price !== undefined ? ids.priceError : undefined,
  ]
    .filter(Boolean)
    .join(" ")
  const mixTimeDescribedBy =
    [ids.mixTimeHelp, fieldErrors.mixTime !== undefined ? ids.mixTimeError : undefined]
      .filter(Boolean)
      .join(" ")

  const primaryPendingLabel =
    pending === "pick" ? NAMING_COPY.pickingUp : NAMING_COPY.saving

  return (
    <div className="p-1">
      <PixelPanel
        data-slot="naming-panel"
        data-phase={phase}
        data-mode={mode}
        className={cn("w-full", className)}
        bodyClassName="p-0"
      >
        <div className="sticky top-0 z-20 flex items-stretch justify-between gap-1 border-b border-cf-walnut/60 bg-linear-to-b from-cf-oak to-cf-deepwood text-cf-parchment">
          <DialogTitle className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2.5 font-display text-xs leading-[1.6] font-normal tracking-wide break-words text-cf-parchment uppercase">
            <HeaderIcon data-icon="inline-start" aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0">{headerTitle}</span>
          </DialogTitle>
          <button
            type="button"
            onClick={requestClose}
            disabled={isPending}
            aria-label={NAMING_COPY.close}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-cf-parchment/15 px-3 text-cf-parchment transition-colors hover:bg-cf-walnut/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion disabled:pointer-events-none disabled:opacity-50"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        </div>

        {phase === "form" ? (
          <>
            <form
              id={ids.form}
              noValidate
              onSubmit={handleFormSubmit}
              aria-busy={isPending || undefined}
              inert={confirmDiscard || undefined}
            >
              <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:gap-6">
                <div className="flex min-w-0 flex-col gap-4">
                  <DialogDescription
                    id={ids.description}
                    className="font-body text-sm leading-relaxed text-foreground"
                  >
                    {NAMING_COPY.subtitle}
                  </DialogDescription>

                  <FieldGroup className="gap-4">
                    <Field data-invalid={fieldErrors.name !== undefined || undefined}>
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel htmlFor={ids.name} className={FIELD_LABEL_CLASS}>
                          {NAMING_COPY.nameLabel}
                        </FieldLabel>
                        {showNameCounter(form.name) ? (
                          <p
                            id={ids.nameCounter}
                            data-slot="name-counter"
                            className={cn(
                              "font-pixel text-xs font-bold tabular-nums",
                              nameCount > NAME_MAX_RUNES ? "text-cf-alert" : "text-muted-foreground"
                            )}
                          >
                            {nameCount}/{NAME_MAX_RUNES}
                          </p>
                        ) : null}
                      </div>
                      <Input
                        ref={nameRef}
                        id={ids.name}
                        name="name"
                        value={form.name}
                        onChange={(event) => updateForm({ name: event.target.value }, "name")}
                        placeholder={NAMING_COPY.namePlaceholder}
                        maxLength={NAME_MAX_RUNES}
                        autoComplete="off"
                        autoFocus
                        disabled={isPending}
                        aria-invalid={fieldErrors.name !== undefined || undefined}
                        aria-describedby={nameDescribedBy}
                        className={INPUT_CLASS}
                      />
                      {fieldErrors.name !== undefined ? (
                        <FieldError id={ids.nameError} className="font-body font-bold">
                          {fieldErrors.name}
                        </FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={fieldErrors.price !== undefined || undefined}>
                      <FieldLabel htmlFor={ids.price} className={FIELD_LABEL_CLASS}>
                        {NAMING_COPY.priceLabel}
                      </FieldLabel>
                      <WholeNumberField
                        id={ids.price}
                        value={form.price}
                        onChange={(next) => updateForm({ price: next }, "price")}
                        min={PRICE_MIN}
                        max={priceMax}
                        fallback={suggestedPrice}
                        noun="price"
                        disabled={isPending}
                        invalid={fieldErrors.price !== undefined}
                        describedBy={priceDescribedBy}
                        inputRef={priceRef}
                      />
                      <FieldDescription id={ids.priceHelp} className="font-body text-sm">
                        {priceHelperText(priceBounds)}
                      </FieldDescription>
                      {fieldErrors.price !== undefined ? (
                        <FieldError id={ids.priceError} className="font-body font-bold">
                          {fieldErrors.price}
                        </FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={fieldErrors.mixTime !== undefined || undefined}>
                      <FieldLabel htmlFor={ids.mixTime} className={FIELD_LABEL_CLASS}>
                        {NAMING_COPY.mixTimeLabel}
                      </FieldLabel>
                      <WholeNumberField
                        id={ids.mixTime}
                        value={form.mixTime}
                        onChange={(next) => updateForm({ mixTime: next }, "mixTime")}
                        min={MIX_TIME_MIN}
                        max={MIX_TIME_MAX}
                        fallback={Number(MIX_TIME_DEFAULT)}
                        noun="brew time"
                        disabled={isPending}
                        invalid={fieldErrors.mixTime !== undefined}
                        describedBy={mixTimeDescribedBy}
                        inputRef={mixTimeRef}
                      />
                      <FieldDescription id={ids.mixTimeHelp} className="font-body text-sm">
                        {NAMING_COPY.mixTimeHelp}
                      </FieldDescription>
                      {fieldErrors.mixTime !== undefined ? (
                        <FieldError id={ids.mixTimeError} className="font-body font-bold">
                          {fieldErrors.mixTime}
                        </FieldError>
                      ) : null}
                    </Field>

                    <Field>
                      <span id={ids.typeLabel} className={FIELD_LABEL_CLASS}>
                        {NAMING_COPY.typeLabel}
                      </span>
                      <div
                        role="radiogroup"
                        aria-labelledby={ids.typeLabel}
                        aria-describedby={fieldErrors.type !== undefined ? ids.typeError : undefined}
                        className="flex flex-wrap gap-1.5"
                        onKeyDown={handleTypeKeyDown}
                      >
                        {MATERIAL_TYPE_OPTIONS.map((option) => {
                          const Icon = TYPE_ICONS[option.value]
                          const checked = form.type === option.value
                          return (
                            <button
                              key={option.value}
                              ref={(node) => {
                                typeRefs.current[option.value] = node
                              }}
                              type="button"
                              role="radio"
                              aria-checked={checked}
                              tabIndex={checked ? 0 : -1}
                              disabled={isPending}
                              data-type={option.value}
                              className={TYPE_BUTTON_CLASS}
                              onClick={() => updateForm({ type: option.value })}
                            >
                              <Icon aria-hidden="true" className="size-4 shrink-0" />
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                      {fieldErrors.type !== undefined ? (
                        <FieldError id={ids.typeError} className="font-body font-bold">
                          {fieldErrors.type}
                        </FieldError>
                      ) : null}
                    </Field>

                    <Field orientation="horizontal" className="items-center gap-3">
                      <StarToggle
                        pressed={form.favorite}
                        onPressedChange={(next) => updateForm({ favorite: next })}
                        disabled={isPending}
                      />
                      <FieldContent>
                        <FieldTitle id={ids.favoriteLabel} className="font-pixel text-base font-bold text-cf-walnut">
                          {NAMING_COPY.favoriteLabel}
                        </FieldTitle>
                        <FieldDescription id={ids.favoriteHelp} className="font-body text-sm">
                          {NAMING_COPY.favoriteHelp}
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldGroup>
                </div>

                <div className="flex min-w-0 flex-col gap-3">
                  <LogoEditor
                    value={form.cells}
                    onChange={(cells) => updateForm({ cells })}
                    type={form.type}
                    materialId={`mix-${mix.id}`}
                    disabled={isPending}
                  />
                </div>
              </div>

              {banner !== null ? (
                <div className="px-4 pb-3">
                  <AlertBanner
                    data-slot="naming-error"
                    tone="error"
                    title={banner.title}
                    action={undefined}
                  >
                    {banner.detail}
                  </AlertBanner>
                </div>
              ) : null}

              <div
                data-slot="naming-actions"
                className="sticky bottom-0 z-10 flex flex-col-reverse gap-2 border-t border-cf-deepwood/15 bg-cf-parchment px-4 py-3 sm:flex-row sm:items-center sm:justify-end"
              >
                {mode === "pick" ? (
                  <>
                    <PendingButton
                      variant="outline"
                      disabled={isPending}
                      onClick={() => void submit("name-only")}
                      className={SECONDARY_BUTTON_CLASS}
                    >
                      {NAMING_COPY.saveNameOnly}
                    </PendingButton>
                    <PendingButton
                      type="submit"
                      form={ids.form}
                      pending={isPending}
                      pendingLabel={primaryPendingLabel}
                      className="w-full sm:w-auto"
                    >
                      {NAMING_COPY.saveAndPick}
                    </PendingButton>
                  </>
                ) : (
                  <>
                    <PendingButton
                      variant="outline"
                      disabled={isPending}
                      onClick={requestClose}
                      className={SECONDARY_BUTTON_CLASS}
                    >
                      {NAMING_COPY.cancel}
                    </PendingButton>
                    <PendingButton
                      type="submit"
                      form={ids.form}
                      pending={isPending}
                      pendingLabel={NAMING_COPY.saving}
                      className="w-full sm:w-auto"
                    >
                      {NAMING_COPY.saveName}
                    </PendingButton>
                  </>
                )}
              </div>
            </form>

            {confirmDiscard ? (
              <div
                data-slot="naming-discard-overlay"
                className="absolute inset-0 z-30 flex items-center justify-center bg-cf-shadow/60 p-4"
              >
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby={ids.discardTitle}
                  aria-describedby={ids.discardBody}
                  className="w-full max-w-sm rounded-2xl border border-cf-frame/20 bg-cf-parchment p-4 text-foreground shadow-hard"
                >
                  <h3
                    id={ids.discardTitle}
                    className="font-display text-sm leading-snug font-semibold tracking-wide text-cf-walnut uppercase"
                  >
                    {NAMING_COPY.discardTitle}
                  </h3>
                  <p id={ids.discardBody} className="mt-2 font-body text-sm leading-relaxed">
                    {NAMING_COPY.discardBody}
                  </p>
                  <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <PendingButton
                      autoFocus
                      onClick={keepEditing}
                      className="w-full sm:w-auto"
                    >
                      {NAMING_COPY.keepEditing}
                    </PendingButton>
                    <PendingButton
                      variant="outline"
                      onClick={discardAndClose}
                      className={cn(SECONDARY_BUTTON_CLASS, "w-full sm:w-auto")}
                    >
                      {NAMING_COPY.discard}
                    </PendingButton>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {phase === "named" ? (
          <NamedResultPanel
            name={typedName}
            amount={readyAmount}
            type={form.type}
            logo={serializeLogoDraft(form.cells)}
            failure={pickFailure ?? mapPickFailure(null, typedName)}
            pending={pending === "pick"}
            ids={ids}
            onDone={() => leaveTo()}
            onRetry={() => void retryPick()}
            onOpenMarket={onOpenMarket !== undefined ? () => leaveTo(onOpenMarket) : undefined}
            onUnlockShelf={onUnlockShelf !== undefined ? () => leaveTo(onUnlockShelf) : undefined}
          />
        ) : null}

        {phase === "already-named" ? (
          <AlreadyNamedPanel
            name={alreadyNamed}
            amount={mix.amount}
            type={mix.material_type}
            logo={mix.material_logo}
            materialId={mix.material_id > 0 ? mix.material_id : mix.id}
            failure={pickOnlyError}
            pending={pending === "pick"}
            ids={ids}
            onDone={() => leaveTo()}
            onRetry={() => void retryPick()}
            onOpenMarket={onOpenMarket !== undefined ? () => leaveTo(onOpenMarket) : undefined}
            onUnlockShelf={onUnlockShelf !== undefined ? () => leaveTo(onUnlockShelf) : undefined}
          />
        ) : null}
      </PixelPanel>
    </div>
  )
}

interface PanelIds {
  description: string
  discardTitle: string
  discardBody: string
}

interface NamedResultPanelProps {
  name: string
  amount: number
  type: string | null | undefined
  logo: unknown
  failure: PickFailureInfo
  pending: boolean
  ids: PanelIds
  onDone: () => void
  onRetry: () => void
  onOpenMarket?: () => void
  onUnlockShelf?: () => void
}

/** "Named!" result card: the name is saved but the pick did not complete (§11.2). */
function NamedResultPanel({
  name,
  amount,
  type,
  logo,
  failure,
  pending,
  ids,
  onDone,
  onRetry,
  onOpenMarket,
  onUnlockShelf,
}: NamedResultPanelProps) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <DialogDescription id={ids.description} className="font-body text-sm leading-relaxed text-foreground">
        {`${name} is saved and waiting in the mixer.`}
      </DialogDescription>
      <div className="flex items-center gap-4">
        <ContainerPreview
          type={type}
          logo={logo}
          materialId="naming-result"
          size="lg"
          label={`${name} preview`}
        />
        <div className="min-w-0">
          <p data-slot="named-result-name" className="font-pixel text-lg leading-snug font-bold break-words text-foreground">
            {name}
          </p>
          <p className="font-body text-sm text-muted-foreground">{`× ${amount} ready`}</p>
        </div>
      </div>
      <AlertBanner
        data-slot="naming-named-banner"
        tone={failure.kind === "inventory-full" ? "warning" : "error"}
        title={failure.title}
      >
        {failure.message}
      </AlertBanner>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <PendingButton
          variant="outline"
          disabled={pending}
          onClick={onDone}
          className={SECONDARY_BUTTON_CLASS}
        >
          {NAMING_COPY.doneForNow}
        </PendingButton>
        {onUnlockShelf !== undefined ? (
          <PendingButton
            variant="outline"
            disabled={pending}
            onClick={onUnlockShelf}
            className={SECONDARY_BUTTON_CLASS}
          >
            {NAMING_COPY.unlockShelf}
          </PendingButton>
        ) : null}
        {onOpenMarket !== undefined ? (
          <PendingButton
            variant="outline"
            disabled={pending}
            onClick={onOpenMarket}
            className={SECONDARY_BUTTON_CLASS}
          >
            {NAMING_COPY.openMarket}
          </PendingButton>
        ) : null}
        <PendingButton
          autoFocus
          pending={pending}
          pendingLabel={NAMING_COPY.pickingUp}
          onClick={onRetry}
          className="w-full sm:w-auto"
        >
          {NAMING_COPY.tryPickAgain}
        </PendingButton>
      </div>
    </div>
  )
}

interface AlreadyNamedPanelProps {
  name: string
  amount: number
  type: string | null | undefined
  logo: unknown
  materialId: number | string
  failure: PickFailureInfo | null
  pending: boolean
  ids: PanelIds
  onDone: () => void
  onRetry: () => void
  onOpenMarket?: () => void
  onUnlockShelf?: () => void
}

/** Pick-only state for a mix that already has a name (opened named or 409 `mix already named`). */
function AlreadyNamedPanel({
  name,
  amount,
  type,
  logo,
  materialId,
  failure,
  pending,
  ids,
  onDone,
  onRetry,
  onOpenMarket,
  onUnlockShelf,
}: AlreadyNamedPanelProps) {
  const inventoryFull = failure?.kind === "inventory-full"
  return (
    <div className="flex flex-col gap-4 p-4">
      <DialogDescription id={ids.description} className="font-body text-sm leading-relaxed text-foreground">
        This brew already has a name. Pick it up to add it to your shelves.
      </DialogDescription>
      <div className="flex items-center gap-4">
        <ContainerPreview
          type={type}
          logo={logo}
          materialId={materialId}
          size="lg"
          label={`${name} preview`}
        />
        <div className="min-w-0">
          <p data-slot="already-named-name" className="font-pixel text-lg leading-snug font-bold break-words text-foreground">
            {name}
          </p>
          <p className="font-body text-sm text-muted-foreground">{`× ${amount} ready`}</p>
        </div>
      </div>
      <AlertBanner data-slot="naming-already-named-banner" tone="info" title={NAMING_COPY.alreadyNamedBody} />
      {failure !== null ? (
        <AlertBanner
          data-slot="naming-pick-error"
          tone={inventoryFull ? "warning" : "error"}
          title={failure.title}
        >
          {failure.message}
        </AlertBanner>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <PendingButton
          variant="outline"
          disabled={pending}
          onClick={onDone}
          className={SECONDARY_BUTTON_CLASS}
        >
          {NAMING_COPY.doneForNow}
        </PendingButton>
        {inventoryFull && onUnlockShelf !== undefined ? (
          <PendingButton
            variant="outline"
            disabled={pending}
            onClick={onUnlockShelf}
            className={SECONDARY_BUTTON_CLASS}
          >
            {NAMING_COPY.unlockShelf}
          </PendingButton>
        ) : null}
        {inventoryFull && onOpenMarket !== undefined ? (
          <PendingButton
            variant="outline"
            disabled={pending}
            onClick={onOpenMarket}
            className={SECONDARY_BUTTON_CLASS}
          >
            {NAMING_COPY.openMarket}
          </PendingButton>
        ) : null}
        <PendingButton
          autoFocus
          pending={pending}
          pendingLabel={NAMING_COPY.pickingUp}
          onClick={onRetry}
          className="w-full sm:w-auto"
        >
          {`Pick up ${name}`}
        </PendingButton>
      </div>
    </div>
  )
}

export { NamingDialog }
export default NamingDialog
