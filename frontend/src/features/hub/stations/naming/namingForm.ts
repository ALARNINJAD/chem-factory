/**
 * Naming form state, validation, request building and error copy (design 04
 * §2 C5/C10/C13, §11.1–§11.2, §12.2; cozy UX §4.2; FE-4d).
 *
 * Pure TypeScript: no React / DOM imports. The form keeps raw text for price
 * and brew time so invalid input can be shown inline instead of silently
 * clamped (`1..max_price` coins, default cap `1,000,000`, `1..3,600` seconds,
 * whole numbers only). Economy v2: an unnamed mix may carry `suggested_price`
 * / `max_price` naming bounds; the price starts at the suggestion (or 25 when
 * absent) and naming rejects price 0. The name is stored and sent exactly as
 * typed (untrimmed, backend stores it as typed); a blank or whitespace-only
 * name is rejected. The logo draft keeps `null` for erased cells and
 * serializes to 10×10 lowercase `#rrggbb` with `#241a14` for erased cells
 * (`serializeLogoDraft`). Naming always sends `type`, `logo` and `favorite`
 * explicitly (C13; type default `liquid`).
 */

import { isApiError, isNetworkError } from "@/api/errors"
import type { MaterialType, Mix, NewMaterialRequest } from "@/api/types"
import { formatNumber } from "@/lib/format"
import { defaultPattern, serializeLogoDraft } from "@/lib/logo"
import type { LogoDraft } from "@/lib/logo"

/** Maximum name length in Unicode code points (backend: `RuneCountInString > 50`). */
export const NAME_MAX_RUNES = 50
/** The name counter appears once the name reaches this many code points. */
export const NAME_COUNTER_FROM = 40
/** Prices are whole coins from 1 (0 is not a valid price for a new material). */
export const PRICE_MIN = 1
export const PRICE_MAX = 1_000_000
export const PRICE_DEFAULT = "25"
export const MIX_TIME_MIN = 1
export const MIX_TIME_MAX = 3600
export const MIX_TIME_DEFAULT = "30"
/** Default container type when naming (C13 / §11.1; backend empty default is solid, we always send this). */
export const TYPE_DEFAULT: MaterialType = "liquid"

/**
 * Optional naming price bounds from an unnamed mix response
 * (`Mix.suggested_price` / `Mix.max_price`). Missing/invalid values fall back
 * to the defaults: suggestion 25, cap 1,000,000.
 */
export interface NamingPriceBounds {
  suggestedPrice?: number
  maxPrice?: number
}

/** The three selectable material types in display order (Solid | Gas | Liquid). */
export const MATERIAL_TYPE_OPTIONS: readonly {
  value: MaterialType
  label: string
}[] = [
  { value: "solid", label: "Solid" },
  { value: "gas", label: "Gas" },
  { value: "liquid", label: "Liquid" },
]

/** Naming flow mode: `pick` = "Save & pick up" (+ "Save name only"); `nameOnly` = "Save name" only. */
export type NamingMode = "pick" | "nameOnly"

/** Raw controlled form state. `price` and `mixTime` stay text until submit. */
export interface NamingForm {
  name: string
  price: string
  mixTime: string
  type: MaterialType
  favorite: boolean
  cells: LogoDraft
}

/** Fields that can carry an inline error. `type`/`logo` only come from server 400s. */
export type NamingField = "name" | "price" | "mixTime" | "type" | "logo"

/** Inline field errors keyed by field. */
export type NamingFieldErrors = Partial<Record<NamingField, string>>

/** Fields with a focusable control, in focus order. */
export type FocusableNamingField = "name" | "price" | "mixTime"

/** Result of {@link validateNaming}. */
export interface NamingValidation {
  valid: boolean
  errors: NamingFieldErrors
  /** First invalid field to focus (name → price → mixTime), or `null` when valid. */
  firstInvalid: FocusableNamingField | null
}

/** All user-facing copy for the naming dialog (cozy UX §4.2, §8; design 04 §11.2, §12.2). */
export const NAMING_COPY = {
  title: "Name your discovery",
  subtitle: "You made something new! Give it a name and a face.",
  nameLabel: "Name",
  namePlaceholder: "e.g., Glowmoss Tonic",
  priceLabel: "Price (coins)",
  mixTimeLabel: "Brew time (seconds)",
  mixTimeHelp: "How long future batches take. This brew is already ready.",
  typeLabel: "Type",
  favoriteLabel: "Favorite",
  favoriteHelp: "Pin to the top of your shelves and discoveries.",
  saveAndPick: "Save & pick up",
  saveNameOnly: "Save name only",
  saveName: "Save name",
  saving: "Saving…",
  pickingUp: "Picking up…",
  close: "Close",
  cancel: "Cancel",
  discardTitle: "Discard this name?",
  discardBody: "Your changes to this discovery will be lost.",
  keepEditing: "Keep editing",
  discard: "Discard",
  namedTitle: "Named!",
  doneForNow: "Done for now",
  tryPickAgain: "Try pick up again",
  openMarket: "Open market",
  unlockShelf: "Unlock shelf",
  alreadyNamedTitle: "Already named",
  alreadyNamedBody: "This brew already has a name.",
  errors: {
    nameRequired: "Give your discovery a name first.",
    nameTooLong: "Names can be at most 50 characters.",
    price: "Price must be between 1 and 1,000,000 coins.",
    mixTime: "Brew time must be 1 to 3,600 seconds.",
    type: "Choose Solid, Gas, or Liquid.",
    logo: "The logo couldn’t be saved. Try painting it again.",
    nameTaken: "Another alchemist already used that name. Try a different one.",
    alreadyNamed: "This brew already has a name.",
    gone: "This brew isn’t on the stove anymore.",
    offline: "The workshop is offline. Your name is still here — try again.",
    session: "Your session expired. Sign in again to continue.",
    invalidBody: "Some details need another look. Check the form and try again.",
    generic: "The workshop lamp flickered. Nothing was lost — try again.",
    pickInventoryFullTitle: "Your shelves are full",
    pickInventoryFull: "Your shelves are full — pick it up when you have room.",
    pickOffline: "The workshop is offline — try pick up again when you reconnect.",
    pickGeneric: "We couldn’t pick it up just now — try again.",
  },
} as const

/** Unicode code-point count (matches the backend's rune count). */
export function runeLength(value: string): number {
  return [...value].length
}

/** True once the name counter should be visible (40+ code points). */
export function showNameCounter(name: string): boolean {
  return runeLength(name) >= NAME_COUNTER_FROM
}

/** Parses a whole non-negative number from raw text; `null` for empty/fractional/signed/garbage. */
export function parseWholeNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) ? value : null
}

export function nameError(name: string): string | null {
  if (name.trim() === "") return NAMING_COPY.errors.nameRequired
  if (runeLength(name) > NAME_MAX_RUNES) return NAMING_COPY.errors.nameTooLong
  return null
}

/**
 * Positive whole price bound, or `null` when the value is missing/invalid
 * (0, negative, fractional, non-finite, not a number).
 */
function validPriceBound(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= PRICE_MIN
    ? value
    : null
}

/** Upper price bound for naming (`maxPrice` when valid, else 1,000,000). */
export function resolvePriceMax(maxPrice?: number | null): number {
  return validPriceBound(maxPrice) ?? PRICE_MAX
}

/**
 * Starting price for an unnamed mix: `suggestedPrice` when it is a positive
 * whole number, else 25; never above the recipe's max price and never below 1.
 */
export function resolveSuggestedPrice(bounds: NamingPriceBounds = {}): number {
  const max = resolvePriceMax(bounds.maxPrice)
  const suggested = validPriceBound(bounds.suggestedPrice)
  return Math.min(suggested ?? Number(PRICE_DEFAULT), max)
}

/** Inline price error copy for a given cap: "Price must be between 1 and {max} coins." */
export function priceErrorMessage(maxPrice?: number | null): string {
  return `Price must be between 1 and ${formatNumber(resolvePriceMax(maxPrice))} coins.`
}

/** Whole number in `1..maxPrice` (default cap 1,000,000); 0 is invalid. */
export function priceError(
  raw: string,
  maxPrice: number = PRICE_MAX
): string | null {
  const max = resolvePriceMax(maxPrice)
  const value = parseWholeNumber(raw)
  if (value === null || value < PRICE_MIN || value > max) {
    return priceErrorMessage(max)
  }
  return null
}

/**
 * Helper line under the price field: the suggested default and the recipe's
 * cap. Without a suggestion only the cap is shown.
 */
export function priceHelperText(bounds: NamingPriceBounds = {}): string {
  const max = resolvePriceMax(bounds.maxPrice)
  const suggested = validPriceBound(bounds.suggestedPrice)
  if (suggested === null) {
    return `Up to ${formatNumber(max)} coins for this recipe.`
  }
  const start = Math.min(suggested, max)
  return `Suggested ${formatNumber(start)} coins · up to ${formatNumber(max)} coins for this recipe.`
}

export function mixTimeError(raw: string): string | null {
  const value = parseWholeNumber(raw)
  if (value === null || value < MIX_TIME_MIN || value > MIX_TIME_MAX) {
    return NAMING_COPY.errors.mixTime
  }
  return null
}

export function isMaterialType(value: unknown): value is MaterialType {
  return value === "solid" || value === "gas" || value === "liquid"
}

/**
 * Client-side validation of the whole form; logo is always valid once
 * serialized. `bounds.maxPrice` caps the price (default 1,000,000).
 */
export function validateNaming(
  form: NamingForm,
  bounds: NamingPriceBounds = {}
): NamingValidation {
  const errors: NamingFieldErrors = {}
  const name = nameError(form.name)
  if (name !== null) errors.name = name
  const price = priceError(form.price, bounds.maxPrice)
  if (price !== null) errors.price = price
  const mixTime = mixTimeError(form.mixTime)
  if (mixTime !== null) errors.mixTime = mixTime
  if (!isMaterialType(form.type)) errors.type = NAMING_COPY.errors.type
  const firstInvalid: FocusableNamingField | null =
    errors.name !== undefined
      ? "name"
      : errors.price !== undefined
        ? "price"
        : errors.mixTime !== undefined
          ? "mixTime"
          : null
  return { valid: Object.keys(errors).length === 0, errors, firstInvalid }
}

/**
 * Initial form values: UX defaults + seeded mirror-symmetric logo
 * (`defaultPattern("mix-" + mixId)`). The price starts at `bounds.suggestedPrice`
 * when positive (clamped to `bounds.maxPrice`), otherwise 25 (clamped).
 */
export function createInitialNamingForm(
  mixId: number | string,
  bounds: NamingPriceBounds = {}
): NamingForm {
  return {
    name: "",
    price: String(resolveSuggestedPrice(bounds)),
    mixTime: MIX_TIME_DEFAULT,
    type: TYPE_DEFAULT,
    favorite: false,
    cells: defaultPattern(`mix-${mixId}`),
  }
}

/** True when any field, toggle or single logo cell differs from the initial form. */
export function isNamingDirty(form: NamingForm, initial: NamingForm): boolean {
  if (
    form.name !== initial.name ||
    form.price !== initial.price ||
    form.mixTime !== initial.mixTime ||
    form.type !== initial.type ||
    form.favorite !== initial.favorite
  ) {
    return true
  }
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 10; col++) {
      if ((form.cells[row]?.[col] ?? null) !== (initial.cells[row]?.[col] ?? null)) {
        return true
      }
    }
  }
  return false
}

/**
 * Builds the `PATCH /api/mixer/new` body, or `null` when the form is invalid.
 * The name is sent exactly as typed; price/mix_time are integers; type, logo
 * (10×10 lowercase hex, erased cells → `#241a14`) and favorite are always sent.
 */
export function buildNewMaterialRequest(
  form: NamingForm,
  mixId: number,
  bounds: NamingPriceBounds = {}
): NewMaterialRequest | null {
  if (!validateNaming(form, bounds).valid) return null
  const price = parseWholeNumber(form.price)
  const mixTime = parseWholeNumber(form.mixTime)
  if (price === null || mixTime === null) return null
  return {
    id: mixId,
    name: form.name,
    price,
    mix_time: mixTime,
    type: form.type,
    logo: serializeLogoDraft(form.cells),
    favorite: form.favorite,
  }
}

/** True when the mix already has a name (naming is not possible; only pick). */
export function isMixNamed(
  mix: Pick<Mix, "is_new" | "material_name">
): boolean {
  return !mix.is_new || mix.material_name.trim() !== ""
}

export type NamingErrorKind =
  | "name-taken"
  | "already-named"
  | "gone"
  | "field"
  | "invalid-body"
  | "offline"
  | "session"
  | "server"

/** Normalized naming failure (design 04 §11.2, §12.2). */
export interface NamingErrorInfo {
  kind: NamingErrorKind
  /** Friendly headline (banner title, or the field message for field-only errors). */
  title: string
  detail?: string
  /** Inline field to mark invalid and focus. */
  field?: NamingField
  fieldError?: string
  /** Refetch mixes, mixers, inventory and profile before retrying. */
  refetch: boolean
  /** Close the dialog (brew gone / already named handled as a phase change). */
  close: boolean
}

const FIELD_BY_CODE: Readonly<Record<string, { field: NamingField; message: string }>> = {
  "invalid material name": { field: "name", message: NAMING_COPY.errors.nameRequired },
  "invalid material price": { field: "price", message: NAMING_COPY.errors.price },
  "invalid material mix time": { field: "mixTime", message: NAMING_COPY.errors.mixTime },
  "invalid material type": { field: "type", message: NAMING_COPY.errors.type },
  "invalid material logo": { field: "logo", message: NAMING_COPY.errors.logo },
}

/** Maps a `useNameMix` failure to inline copy + recovery flags. Never exposes raw codes. */
export function mapNamingError(error: unknown): NamingErrorInfo {
  if (isNetworkError(error)) {
    return { kind: "offline", title: NAMING_COPY.errors.offline, refetch: false, close: false }
  }
  if (!isApiError(error)) {
    return { kind: "server", title: NAMING_COPY.errors.generic, refetch: true, close: false }
  }
  const { status, code } = error
  if (status === 409 && code === "material name already taken") {
    return {
      kind: "name-taken",
      title: NAMING_COPY.errors.nameTaken,
      field: "name",
      fieldError: NAMING_COPY.errors.nameTaken,
      refetch: false,
      close: false,
    }
  }
  if (status === 409 && code === "mix already named") {
    return { kind: "already-named", title: NAMING_COPY.errors.alreadyNamed, refetch: true, close: false }
  }
  if (status === 404 || status === 403) {
    return { kind: "gone", title: NAMING_COPY.errors.gone, refetch: true, close: true }
  }
  if (status === 401) {
    return { kind: "session", title: NAMING_COPY.errors.session, refetch: false, close: false }
  }
  if (status === 400) {
    const mapped = FIELD_BY_CODE[code]
    if (mapped !== undefined) {
      return {
        kind: "field",
        title: mapped.message,
        field: mapped.field,
        fieldError: mapped.message,
        refetch: false,
        close: false,
      }
    }
    return { kind: "invalid-body", title: NAMING_COPY.errors.invalidBody, refetch: false, close: false }
  }
  return { kind: "server", title: NAMING_COPY.errors.generic, refetch: true, close: false }
}

export type PickFailureKind = "inventory-full" | "offline" | "generic" | "gone"

/** Normalized pick failure shown on the Named! card or the already-named pick card. */
export interface PickFailureInfo {
  kind: PickFailureKind
  title: string
  message: string
  refetch: boolean
}

/**
 * Maps a `usePickMix` failure. `alreadyNamed: false` = the name was just saved
 * in this dialog ("{name} is saved. …"); `true` = the brew was already named.
 * `error === null` describes a 200 response with `is_picked: false`.
 */
export function mapPickFailure(
  error: unknown,
  name: string,
  alreadyNamed = false
): PickFailureInfo {
  const inventoryFull =
    isApiError(error) && error.status === 409 && error.code === "inventory full"
  const e = NAMING_COPY.errors
  if (alreadyNamed) {
    if (inventoryFull) {
      return {
        kind: "inventory-full",
        title: e.pickInventoryFullTitle,
        message: "Your shelves are full — sell something or unlock a shelf.",
        refetch: true,
      }
    }
    if (isNetworkError(error)) {
      return { kind: "offline", title: e.offline, message: "", refetch: true }
    }
    if (isApiError(error) && error.status === 404) {
      return { kind: "gone", title: e.gone, message: "", refetch: true }
    }
    return { kind: "generic", title: e.generic, message: "", refetch: true }
  }
  if (inventoryFull) {
    return {
      kind: "inventory-full",
      title: e.pickInventoryFullTitle,
      message: `${name} is saved. ${e.pickInventoryFull}`,
      refetch: true,
    }
  }
  if (isNetworkError(error)) {
    return {
      kind: "offline",
      title: "Not picked up yet",
      message: `${name} is saved. ${e.pickOffline}`,
      refetch: true,
    }
  }
  return {
    kind: "generic",
    title: "Not picked up yet",
    message: `${name} is saved. ${e.pickGeneric}`,
    refetch: true,
  }
}
