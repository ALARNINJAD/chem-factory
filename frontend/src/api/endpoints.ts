/**
 * Typed endpoint functions — one per route of the gameplay API (design `04`
 * §5.3; backend `03` §4 route table). Every function is a thin wrapper around
 * `api()` from `./http`: it fixes the method, path, body shape and auth flags
 * and returns the parsed response. Nothing else (retries, caching, toasts,
 * clock sampling, query invalidation) lives here — those belong to the query
 * and mutation layers (`queries/`, FE-1c / FE-1d).
 *
 * Auth:
 * - `register` and `login` are public and pass `auth: false` plus
 *   `skipAuthRedirect: true`, so a 401 never expires an existing session or
 *   triggers the global "session expired" redirect.
 * - Every other route relies on the default (`auth: true`): the bearer token
 *   is attached when present and a 401 fires the configured `onUnauthorized`.
 *
 * Body:
 * - Bodyless calls send no `body` key at all (no `Content-Type` header).
 * - Request bodies are rebuilt from the documented fields only, so callers
 *   cannot leak extra properties onto the wire.
 * - `startMix` omits `mixer_id` when it is `undefined` (backend auto-picks an
 *   idle mixer). An explicit `0` is kept as-is. Ingredient order is *not*
 *   normalized here — the caller sends `first_ingredient_id <=
 *   second_ingredient_id` (§5.3).
 *
 * Null-collection normalization (§5.1 / §5.3):
 * The backend sends `null` (never `[]`) when a collection is empty for four
 * fields: `InventoryExport.inventory_list`, `MarketExport.market_list`,
 * `MixesResponse.mixes` and `RobotEventsResponse.events`. The four list
 * endpoints below replace `null` with `[]` at this boundary so components and
 * queries never branch on null. Every other nullable field (`next_shelf_cost`,
 * `market_expansion_cost`, `material_logo`, `mixer_id`, `active_mix`,
 * `acknowledged_at`, …) is passed through untouched.
 *
 * Naming:
 * The design §5.3 names are exported both as flat named functions
 * (`register`, `getInventory`, …) and as grouped objects (`authApi.register`,
 * `inventoryApi.export`, …) that reference the very same functions. Pick
 * whichever reads better at the call site; there is no behavioural difference.
 * Path ids are encoded with `encodeURIComponent` before interpolation, so an
 * unexpected value can never inject extra path segments or a query string.
 *
 * Clock note: `getMixers` deliberately does not sample the server clock.
 * `observeMixerClocks` is called by the mixers query hook on every success
 * (§5.5), and `observeReadyAt` by the mix query/clock-sync hooks.
 */

import { api } from "./http"
import type { ApiRequestOptions } from "./http"
import type {
  AckRobotEventResponse,
  BuyMixerResponse,
  BuyRequest,
  BuyResponse,
  BuyShelfResponse,
  ExpandMarketResponse,
  FavoriteResponse,
  InventoryExport,
  InventoryListItem,
  LoginRequest,
  LoginResponse,
  MarketExport,
  MarketListing,
  Mix,
  MixersResponse,
  MixesResponse,
  MixIdRequest,
  MixRequest,
  NewMaterialRequest,
  PickResponse,
  Profile,
  RegisterRequest,
  RegisterResponse,
  RobotEvent,
  RobotEventsQuery,
  RobotEventsResponse,
  SetForSellRequest,
  SetForSellResponse,
  UpgradeMixerResponse,
  UpgradeSlotResponse,
} from "./types"

// ---------------------------------------------------------------------------
// Normalized result types
// ---------------------------------------------------------------------------

/** `getInventory` result: `inventory_list` is always an array (never `null`). */
export type NormalizedInventoryExport = Omit<
  InventoryExport,
  "inventory_list"
> & {
  inventory_list: InventoryListItem[]
}

/** `getMarket` result: `market_list` is always an array (never `null`). */
export type NormalizedMarketExport = Omit<MarketExport, "market_list"> & {
  market_list: MarketListing[]
}

/** `getMixes` result: `mixes` is always an array (never `null`). */
export type NormalizedMixesResponse = Omit<MixesResponse, "mixes"> & {
  mixes: Mix[]
}

/** `getRobotEvents` result: `events` is always an array (never `null`). */
export type NormalizedRobotEventsResponse = Omit<
  RobotEventsResponse,
  "events"
> & {
  events: RobotEvent[]
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Options shared by the two public auth calls (never attach/expire a token). */
const PUBLIC_AUTH_OPTIONS = {
  auth: false,
  skipAuthRedirect: true,
} as const satisfies Pick<ApiRequestOptions, "auth" | "skipAuthRedirect">

/** Encodes one path parameter so it stays a single URL segment. */
function pathSegment(value: number): string {
  return encodeURIComponent(String(value))
}

// ---------------------------------------------------------------------------
// Auth & profile
// ---------------------------------------------------------------------------

/** `POST /auth/register` — public, no token, 401 never triggers the redirect. */
export function register(body: RegisterRequest): Promise<RegisterResponse> {
  return api<RegisterResponse>("/auth/register", {
    method: "POST",
    body: { username: body.username, password: body.password },
    ...PUBLIC_AUTH_OPTIONS,
  })
}

/** `POST /auth/login` — public, no token, 401 never triggers the redirect. */
export function login(body: LoginRequest): Promise<LoginResponse> {
  return api<LoginResponse>("/auth/login", {
    method: "POST",
    body: { username: body.username, password: body.password },
    ...PUBLIC_AUTH_OPTIONS,
  })
}

/** `GET /user/profile` — requires auth. */
export function getProfile(): Promise<Profile> {
  return api<Profile>("/user/profile")
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

/** `GET /inventory/export` — `inventory_list: null` is normalized to `[]`. */
export async function getInventory(): Promise<NormalizedInventoryExport> {
  const data = await api<InventoryExport>("/inventory/export")
  return { ...data, inventory_list: data.inventory_list ?? [] }
}

/** `POST /inventory/shelves` — no body. */
export function buyShelf(): Promise<BuyShelfResponse> {
  return api<BuyShelfResponse>("/inventory/shelves", { method: "POST" })
}

/** `POST /inventory/slots/:slotIndex/upgrade` — no body. */
export function upgradeSlot(slotIndex: number): Promise<UpgradeSlotResponse> {
  return api<UpgradeSlotResponse>(
    `/inventory/slots/${pathSegment(slotIndex)}/upgrade`,
    { method: "POST" }
  )
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

/** `GET /market/export` — `market_list: null` is normalized to `[]`. */
export async function getMarket(): Promise<NormalizedMarketExport> {
  const data = await api<MarketExport>("/market/export")
  return { ...data, market_list: data.market_list ?? [] }
}

/** `POST /market/buy` — body `{market_id, amount}`. */
export function buyMarket(body: BuyRequest): Promise<BuyResponse> {
  return api<BuyResponse>("/market/buy", {
    method: "POST",
    body: { market_id: body.market_id, amount: body.amount },
  })
}

/** `POST /market/set-for-sell` — body `{material_id, amount}`. */
export function setForSell(
  body: SetForSellRequest
): Promise<SetForSellResponse> {
  return api<SetForSellResponse>("/market/set-for-sell", {
    method: "POST",
    body: { material_id: body.material_id, amount: body.amount },
  })
}

/** `POST /market/expand` — no body. */
export function expandMarket(): Promise<ExpandMarketResponse> {
  return api<ExpandMarketResponse>("/market/expand", { method: "POST" })
}

// ---------------------------------------------------------------------------
// Mixers (slots and upgrades)
// ---------------------------------------------------------------------------

/** `GET /mixers` — always four slot entries. */
export function getMixers(): Promise<MixersResponse> {
  return api<MixersResponse>("/mixers")
}

/** `POST /mixers/slots` — no body. */
export function buyMixerSlot(): Promise<BuyMixerResponse> {
  return api<BuyMixerResponse>("/mixers/slots", { method: "POST" })
}

/** `POST /mixers/:mixerId/upgrade` — no body; `mixerId` is the mixer id. */
export function upgradeMixer(mixerId: number): Promise<UpgradeMixerResponse> {
  return api<UpgradeMixerResponse>(`/mixers/${pathSegment(mixerId)}/upgrade`, {
    method: "POST",
  })
}

// ---------------------------------------------------------------------------
// Mixes & naming
// ---------------------------------------------------------------------------

/** `GET /mixer` — `mixes: null` is normalized to `[]`. */
export async function getMixes(): Promise<NormalizedMixesResponse> {
  const data = await api<MixesResponse>("/mixer")
  return { ...data, mixes: data.mixes ?? [] }
}

/**
 * `POST /mixer` — starts a mix. `mixer_id` is omitted when `undefined` (the
 * backend auto-picks an idle mixer); an explicit value (including `0`) is sent.
 */
export function startMix(body: MixRequest): Promise<Mix> {
  const payload: MixRequest = {
    first_ingredient_id: body.first_ingredient_id,
    second_ingredient_id: body.second_ingredient_id,
    amount: body.amount,
  }
  if (body.mixer_id !== undefined) payload.mixer_id = body.mixer_id
  return api<Mix>("/mixer", { method: "POST", body: payload })
}

/** `POST /mixer/check` — body `{id}` (mix id). */
export function checkMix(body: MixIdRequest): Promise<Mix> {
  return api<Mix>("/mixer/check", {
    method: "POST",
    body: { id: body.id },
  })
}

/** `PATCH /mixer` — picks up a finished mix. Body `{id}` (mix id). */
export function pickMix(body: MixIdRequest): Promise<PickResponse> {
  return api<PickResponse>("/mixer", {
    method: "PATCH",
    body: { id: body.id },
  })
}

/**
 * `PATCH /mixer/new` — names an unnamed mix. Only defined optional fields
 * (`type`, `logo`, `favorite`) are sent; the UI always supplies all three.
 */
export function nameMix(body: NewMaterialRequest): Promise<Mix> {
  const payload: NewMaterialRequest = {
    id: body.id,
    name: body.name,
    price: body.price,
    mix_time: body.mix_time,
  }
  if (body.type !== undefined) payload.type = body.type
  if (body.logo !== undefined) payload.logo = body.logo
  if (body.favorite !== undefined) payload.favorite = body.favorite
  return api<Mix>("/mixer/new", { method: "PATCH", body: payload })
}

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------

/** `PUT /materials/:id/favorite` — no body; idempotent on the server. */
export function setFavorite(id: number): Promise<FavoriteResponse> {
  return api<FavoriteResponse>(`/materials/${pathSegment(id)}/favorite`, {
    method: "PUT",
  })
}

/** `DELETE /materials/:id/favorite` — no body; idempotent on the server. */
export function clearFavorite(id: number): Promise<FavoriteResponse> {
  return api<FavoriteResponse>(`/materials/${pathSegment(id)}/favorite`, {
    method: "DELETE",
  })
}

// ---------------------------------------------------------------------------
// Robot events
// ---------------------------------------------------------------------------

/**
 * `GET /robot-events[?include_acknowledged=true]` — `events: null` is
 * normalized to `[]`. The query parameter is sent only when
 * `include_acknowledged` is exactly `true`; otherwise the URL has no query
 * string (the backend's default is to return unacknowledged events only).
 */
export async function getRobotEvents(
  query: RobotEventsQuery = {}
): Promise<NormalizedRobotEventsResponse> {
  const options: ApiRequestOptions =
    query.include_acknowledged === true
      ? { query: { include_acknowledged: true } }
      : {}
  const data = await api<RobotEventsResponse>("/robot-events", options)
  return { ...data, events: data.events ?? [] }
}

/** `PATCH /robot-events/:id/ack` — no body; idempotent on the server. */
export function ackRobotEvent(id: number): Promise<AckRobotEventResponse> {
  return api<AckRobotEventResponse>(`/robot-events/${pathSegment(id)}/ack`, {
    method: "PATCH",
  })
}

// ---------------------------------------------------------------------------
// Grouped namespaces (aliases of the functions above)
// ---------------------------------------------------------------------------

/** Auth & profile calls. `authApi.login` is public; `profileApi.get` needs auth. */
export const authApi = {
  register,
  login,
} as const

export const profileApi = {
  get: getProfile,
} as const

/** Inventory: export list, unlock a shelf, upgrade one slot's capacity. */
export const inventoryApi = {
  export: getInventory,
  buyShelf,
  upgradeSlot,
} as const

/** Market: export listings, buy, list for sale, expand the stall. */
export const marketApi = {
  export: getMarket,
  buy: buyMarket,
  setForSell,
  expand: expandMarket,
} as const

/** Mixer slots: list all four, buy the next slot, upgrade a mixer tier. */
export const mixersApi = {
  list: getMixers,
  buySlot: buyMixerSlot,
  upgrade: upgradeMixer,
} as const

/** Mixes: list, start, check, pick up, name. */
export const mixerApi = {
  list: getMixes,
  start: startMix,
  check: checkMix,
  pick: pickMix,
  name: nameMix,
} as const

/** Material favorites: add (PUT) and remove (DELETE). */
export const materialsApi = {
  addFavorite: setFavorite,
  removeFavorite: clearFavorite,
} as const

/** Robot events: list (optionally including acked) and acknowledge. */
export const robotEventsApi = {
  list: getRobotEvents,
  ack: ackRobotEvent,
} as const
