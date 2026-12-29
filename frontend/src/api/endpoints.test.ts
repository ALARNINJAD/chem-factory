import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ackRobotEvent,
  authApi,
  buyMarket,
  buyMixerSlot,
  buyShelf,
  checkMix,
  clearFavorite,
  expandMarket,
  getInventory,
  getMarket,
  getMixers,
  getMixes,
  getProfile,
  getRobotEvents,
  inventoryApi,
  login,
  marketApi,
  materialsApi,
  mixerApi,
  mixersApi,
  nameMix,
  pickMix,
  profileApi,
  register,
  robotEventsApi,
  setFavorite,
  setForSell,
  startMix,
  upgradeMixer,
  upgradeSlot,
} from "./endpoints"
import { isApiError, isNetworkError } from "./errors"
import { api, configureHttp, resetHttpConfig } from "./http"
import type { ApiRequestOptions } from "./http"
import type {
  FavoriteResponse,
  InventoryExport,
  InventoryListItem,
  LogoGrid,
  MarketExport,
  MarketListing,
  MaterialMeta,
  Mix,
  MixerState,
  MixersResponse,
  MixesResponse,
  NewMaterialRequest,
  PickResponse,
  Profile,
  RobotEvent,
  RobotEventsResponse,
  SlotItem,
} from "./types"

// Wrap the real `api()` in a spy so every test exercises the full request
// path (URL building, headers, JSON parsing, error mapping through stubbed
// fetch) while still asserting the exact arguments each endpoint passes.
vi.mock("./http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./http")>()
  return { ...actual, api: vi.fn(actual.api) }
})

const apiMock = vi.mocked(api)

const TOKEN = "test-jwt-token"
const BASE_URL = "http://api.test"

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function stubJson(body: unknown, status = 200) {
  const impl: FetchImpl = () => Promise.resolve(jsonResponse(body, status))
  const fetchMock = vi.fn(impl)
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function stubFailure(error: unknown) {
  const impl: FetchImpl = () => Promise.reject(error)
  const fetchMock = vi.fn(impl)
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>
}

function lastApiCall(): {
  path: string
  options: ApiRequestOptions | undefined
} {
  const call = apiMock.mock.calls.at(-1)
  if (!call) throw new Error("expected api() to have been called")
  return { path: call[0], options: call[1] }
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error("expected the request to fail")
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const META: MaterialMeta = {
  material_type: "solid",
  material_logo: [["#7c5cff", "#33c3a6"]],
  favorite: false,
  sold_count: 3,
  material_price: 40,
}

const LOGO: LogoGrid = [
  ["#241a14", "#7c5cff"],
  ["#33c3a6", "#241a14"],
]

const SLOT: SlotItem = {
  ...META,
  slot_index: 1,
  capacity: 10,
  material_id: 5,
  material_name: "paper",
  amount: 1,
  date_time: "2026-12-21T14:18:38Z",
  is_legacy_overfull: false,
}

const INVENTORY_ITEM: InventoryListItem = {
  ...META,
  id: 41,
  user_id: 2,
  material_id: 5,
  material_name: "paper",
  amount: 1,
  date_time: "2026-12-21T14:18:38Z",
}

const INVENTORY: InventoryExport = {
  slots: [SLOT],
  slots_total: 10,
  slots_used: 1,
  shelves_owned: 0,
  next_shelf_cost: 300,
  slot_upgrade_cost: 150,
  balance: 370,
  inventory_list: null,
}

const LISTING: MarketListing = {
  ...META,
  id: 3,
  user_id: 2,
  material_id: 7,
  username: "alarninjad",
  material_name: "weed",
  amount: 3,
  price: 155,
  date_time: "2026-12-21T14:16:51Z",
}

const MARKET: MarketExport = {
  market_slots_used: 2,
  market_slots_total: 20,
  market_expansion_cost: null,
  market_list: null,
}

const PROFILE: Profile = {
  id: 2,
  username: "ada",
  balance: 370,
  xp: 120,
  level: 3,
}

const MIX: Mix = {
  ...META,
  id: 12,
  user_id: 2,
  first_ingredient_id: 1,
  second_ingredient_id: 6,
  username: "alarninjad",
  material_name: "weed",
  first_ingredient_name: "water",
  second_ingredient_name: "planted_weed",
  amount: 2,
  date_time: "2026-12-25T10:00:00Z",
  remaining_seconds: 18,
  is_new: false,
  mixer_id: null,
  duration_seconds: 24,
  ready_at: "2026-12-25T10:00:24Z",
  material_id: 7,
  message: "materials are mixing",
}

const OWNED_MIXER: MixerState = {
  slot: 1,
  owned: true,
  mixer_id: 1,
  tier: 0,
  tier_key: "woody",
  tier_name: "Woody",
  speed_factor: 1,
  next_tier: { key: "rocky", name: "Rocky" },
  upgrade_cost: 200,
  purchase_cost: null,
  active_mix: {
    mix_id: 12,
    status: "ready",
    ready_at: "2026-12-25T10:00:24Z",
    remaining_seconds: 0,
  },
}

function lockedMixer(slot: 2 | 3 | 4, purchaseCost: number): MixerState {
  return {
    slot,
    owned: false,
    mixer_id: null,
    tier: null,
    tier_key: null,
    tier_name: null,
    speed_factor: null,
    next_tier: null,
    upgrade_cost: null,
    purchase_cost: purchaseCost,
    active_mix: null,
  }
}

const MIXERS: MixersResponse = {
  mixers: [
    OWNED_MIXER,
    lockedMixer(2, 800),
    lockedMixer(3, 1600),
    lockedMixer(4, 3200),
  ],
}

const ROBOT_EVENT: RobotEvent = {
  id: 9,
  material_id: 7,
  material_name: "weed",
  material_type: "solid",
  material_logo: null,
  favorite: true,
  sold_count: 2,
  material_price: 155,
  amount: 2,
  price: 155,
  market_id: 14,
  created_at: "2026-12-25T11:00:00Z",
  acknowledged_at: null,
}

const FULL_NEW_MATERIAL: NewMaterialRequest = {
  id: 12,
  name: "weed",
  price: 155,
  mix_time: 24,
  type: "solid",
  logo: LOGO,
  favorite: true,
}

beforeEach(() => {
  vi.stubEnv("VITE_API_BASE_URL", "")
  apiMock.mockClear()
  configureHttp({ getToken: () => TOKEN })
})

afterEach(() => {
  resetHttpConfig()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

// ---------------------------------------------------------------------------
// All 22 routes: method, path, body, query, auth flags
// ---------------------------------------------------------------------------

interface RouteCase {
  name: string
  invoke: () => Promise<unknown>
  method: string
  path: string
  url: string
  body?: unknown
  isPublic?: boolean
}

const routeCases: RouteCase[] = [
  {
    name: "register",
    invoke: () => register({ username: "ada", password: "pw" }),
    method: "POST",
    path: "/auth/register",
    url: "/api/auth/register",
    body: { username: "ada", password: "pw" },
    isPublic: true,
  },
  {
    name: "login",
    invoke: () => login({ username: "ada", password: "pw" }),
    method: "POST",
    path: "/auth/login",
    url: "/api/auth/login",
    body: { username: "ada", password: "pw" },
    isPublic: true,
  },
  {
    name: "getProfile",
    invoke: () => getProfile(),
    method: "GET",
    path: "/user/profile",
    url: "/api/user/profile",
  },
  {
    name: "getInventory",
    invoke: () => getInventory(),
    method: "GET",
    path: "/inventory/export",
    url: "/api/inventory/export",
  },
  {
    name: "buyShelf",
    invoke: () => buyShelf(),
    method: "POST",
    path: "/inventory/shelves",
    url: "/api/inventory/shelves",
  },
  {
    name: "upgradeSlot",
    invoke: () => upgradeSlot(3),
    method: "POST",
    path: "/inventory/slots/3/upgrade",
    url: "/api/inventory/slots/3/upgrade",
  },
  {
    name: "getMarket",
    invoke: () => getMarket(),
    method: "GET",
    path: "/market/export",
    url: "/api/market/export",
  },
  {
    name: "buyMarket",
    invoke: () => buyMarket({ market_id: 14, amount: 2 }),
    method: "POST",
    path: "/market/buy",
    url: "/api/market/buy",
    body: { market_id: 14, amount: 2 },
  },
  {
    name: "setForSell",
    invoke: () => setForSell({ material_id: 7, amount: 3 }),
    method: "POST",
    path: "/market/set-for-sell",
    url: "/api/market/set-for-sell",
    body: { material_id: 7, amount: 3 },
  },
  {
    name: "expandMarket",
    invoke: () => expandMarket(),
    method: "POST",
    path: "/market/expand",
    url: "/api/market/expand",
  },
  {
    name: "getMixers",
    invoke: () => getMixers(),
    method: "GET",
    path: "/mixers",
    url: "/api/mixers",
  },
  {
    name: "buyMixerSlot",
    invoke: () => buyMixerSlot(),
    method: "POST",
    path: "/mixers/slots",
    url: "/api/mixers/slots",
  },
  {
    name: "upgradeMixer",
    invoke: () => upgradeMixer(5),
    method: "POST",
    path: "/mixers/5/upgrade",
    url: "/api/mixers/5/upgrade",
  },
  {
    name: "getMixes",
    invoke: () => getMixes(),
    method: "GET",
    path: "/mixer",
    url: "/api/mixer",
  },
  {
    name: "startMix",
    invoke: () =>
      startMix({
        first_ingredient_id: 1,
        second_ingredient_id: 6,
        amount: 2,
        mixer_id: 3,
      }),
    method: "POST",
    path: "/mixer",
    url: "/api/mixer",
    body: {
      first_ingredient_id: 1,
      second_ingredient_id: 6,
      amount: 2,
      mixer_id: 3,
    },
  },
  {
    name: "checkMix",
    invoke: () => checkMix({ id: 12 }),
    method: "POST",
    path: "/mixer/check",
    url: "/api/mixer/check",
    body: { id: 12 },
  },
  {
    name: "pickMix",
    invoke: () => pickMix({ id: 12 }),
    method: "PATCH",
    path: "/mixer",
    url: "/api/mixer",
    body: { id: 12 },
  },
  {
    name: "nameMix",
    invoke: () => nameMix(FULL_NEW_MATERIAL),
    method: "PATCH",
    path: "/mixer/new",
    url: "/api/mixer/new",
    body: FULL_NEW_MATERIAL,
  },
  {
    name: "setFavorite",
    invoke: () => setFavorite(7),
    method: "PUT",
    path: "/materials/7/favorite",
    url: "/api/materials/7/favorite",
  },
  {
    name: "clearFavorite",
    invoke: () => clearFavorite(7),
    method: "DELETE",
    path: "/materials/7/favorite",
    url: "/api/materials/7/favorite",
  },
  {
    name: "getRobotEvents",
    invoke: () => getRobotEvents(),
    method: "GET",
    path: "/robot-events",
    url: "/api/robot-events",
  },
  {
    name: "ackRobotEvent",
    invoke: () => ackRobotEvent(9),
    method: "PATCH",
    path: "/robot-events/9/ack",
    url: "/api/robot-events/9/ack",
  },
]

describe("endpoints — all 22 routes", () => {
  it("covers every route in design §5.3 exactly once", () => {
    expect(routeCases).toHaveLength(22)
    expect(new Set(routeCases.map((route) => route.name)).size).toBe(22)
  })

  it.each(routeCases)(
    "$name sends $method $path with the documented body and auth",
    async (route) => {
      const fetchMock = stubJson({})

      await route.invoke()

      expect(apiMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const { path, options } = lastApiCall()
      expect(path).toBe(route.path)

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(route.url)
      expect(init?.method).toBe(route.method)

      const headers = headersOf(init)
      expect(headers.Accept).toBe("application/json")

      if (route.body === undefined) {
        expect(options?.body).toBeUndefined()
        expect(options === undefined || !("body" in options)).toBe(true)
        expect(init?.body).toBeUndefined()
        expect(headers["Content-Type"]).toBeUndefined()
      } else {
        expect(options?.body).toEqual(route.body)
        expect(init?.body).toBe(JSON.stringify(route.body))
        expect(headers["Content-Type"]).toBe("application/json")
      }

      if (route.isPublic) {
        expect(options?.auth).toBe(false)
        expect(options?.skipAuthRedirect).toBe(true)
        expect(headers.Authorization).toBeUndefined()
      } else {
        expect(options?.auth).toBeUndefined()
        expect(options?.skipAuthRedirect).toBeUndefined()
        expect(headers.Authorization).toBe(`Bearer ${TOKEN}`)
      }
    }
  )
})

// ---------------------------------------------------------------------------
// Auth & profile
// ---------------------------------------------------------------------------

describe("endpoints — auth & profile", () => {
  it("register returns the 201 message body", async () => {
    stubJson({ message: "registration successful" }, 201)

    await expect(
      register({ username: "ada", password: "pw" })
    ).resolves.toEqual({
      message: "registration successful",
    })
  })

  it("login returns user_id, token and message", async () => {
    stubJson({ user_id: 2, token: "jwt-abc", message: "login successful" })

    await expect(login({ username: "ada", password: "pw" })).resolves.toEqual({
      user_id: 2,
      token: "jwt-abc",
      message: "login successful",
    })
  })

  it("register and login send only username and password, dropping extras", async () => {
    const fetchMock = stubJson({ message: "ok" })
    const dirty = { username: "ada", password: "pw", admin: true }

    await register(dirty)
    await login(dirty)

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"username":"ada","password":"pw"}'
    )
    expect(fetchMock.mock.calls[1][1]?.body).toBe(
      '{"username":"ada","password":"pw"}'
    )
  })

  it("getProfile returns the profile payload unchanged", async () => {
    stubJson(PROFILE)

    await expect(getProfile()).resolves.toEqual(PROFILE)
  })
})

// ---------------------------------------------------------------------------
// Null-collection normalization (design §5.1 / §5.3)
// ---------------------------------------------------------------------------

describe("endpoints — null collection normalization", () => {
  it("getInventory normalizes inventory_list: null to [] and keeps every other field", async () => {
    const payload: InventoryExport = { ...INVENTORY, next_shelf_cost: null }
    stubJson(payload)

    const result = await getInventory()

    expect(result.inventory_list).toEqual([])
    expect(result).toEqual({
      slots: [SLOT],
      slots_total: 10,
      slots_used: 1,
      shelves_owned: 0,
      next_shelf_cost: null,
      slot_upgrade_cost: 150,
      balance: 370,
      inventory_list: [],
    })
    // The response object is not mutated.
    expect(payload.inventory_list).toBeNull()
  })

  it("getInventory keeps a populated inventory_list (and its items) as sent", async () => {
    stubJson({ ...INVENTORY, inventory_list: [INVENTORY_ITEM] })

    const result = await getInventory()

    expect(result.inventory_list).toEqual([INVENTORY_ITEM])
    expect(result.slots).toEqual([SLOT])
    expect(result.next_shelf_cost).toBe(300)
  })

  it("getMarket normalizes market_list: null to [] and keeps market_expansion_cost: null", async () => {
    const payload: MarketExport = { ...MARKET }
    stubJson(payload)

    const result = await getMarket()

    expect(result.market_list).toEqual([])
    expect(result).toEqual({
      market_slots_used: 2,
      market_slots_total: 20,
      market_expansion_cost: null,
      market_list: [],
    })
    expect(payload.market_list).toBeNull()
  })

  it("getMarket keeps populated listings with their nullable meta intact", async () => {
    const unloved: MarketListing = {
      ...LISTING,
      id: 4,
      favorite: true,
      material_logo: null,
      material_type: "gas",
    }
    stubJson({ ...MARKET, market_list: [LISTING, unloved] })

    const result = await getMarket()

    expect(result.market_list).toEqual([LISTING, unloved])
    expect(result.market_list[1].material_logo).toBeNull()
    expect(result.market_expansion_cost).toBeNull()
  })

  it("getMixes normalizes mixes: null to [] and leaves the payload untouched", async () => {
    const payload: MixesResponse = { mixes: null }
    stubJson(payload)

    const result = await getMixes()

    expect(result).toEqual({ mixes: [] })
    expect(payload.mixes).toBeNull()
  })

  it("getMixes keeps populated mixes including nullable mixer_id, meta and naming price bounds", async () => {
    const unnamed: Mix = {
      ...MIX,
      id: 13,
      is_new: true,
      material_name: "",
      material_id: 0,
      material_type: "",
      material_logo: null,
      favorite: false,
      sold_count: 0,
      material_price: 0,
      suggested_price: 100,
      max_price: 120,
    }
    stubJson({ mixes: [MIX, unnamed] })

    const result = await getMixes()

    expect(result.mixes).toEqual([MIX, unnamed])
    expect(result.mixes[0].mixer_id).toBeNull()
    expect(result.mixes[0].message).toBe("materials are mixing")
    expect(result.mixes[0].material_price).toBe(40)
    expect(result.mixes[0].suggested_price).toBeUndefined()
    expect(result.mixes[0].max_price).toBeUndefined()
    expect(result.mixes[1].material_logo).toBeNull()
    expect(result.mixes[1].material_price).toBe(0)
    expect(result.mixes[1].suggested_price).toBe(100)
    expect(result.mixes[1].max_price).toBe(120)
  })

  it("getMixes keeps an already-empty array as []", async () => {
    stubJson({ mixes: [] })

    await expect(getMixes()).resolves.toEqual({ mixes: [] })
  })

  it("getRobotEvents normalizes events: null to [] and keeps acknowledged_at: null", async () => {
    const payload: RobotEventsResponse = { events: null }
    stubJson(payload)

    const result = await getRobotEvents()

    expect(result).toEqual({ events: [] })
    expect(payload.events).toBeNull()
  })

  it("getRobotEvents keeps populated events with nullable fields untouched", async () => {
    const acked: RobotEvent = {
      ...ROBOT_EVENT,
      id: 10,
      acknowledged_at: "2026-12-25T11:00:05Z",
    }
    stubJson({ events: [ROBOT_EVENT, acked] })

    const result = await getRobotEvents()

    expect(result.events).toEqual([ROBOT_EVENT, acked])
    expect(result.events[0].acknowledged_at).toBeNull()
    expect(result.events[0].material_logo).toBeNull()
    expect(result.events[1].acknowledged_at).toBe("2026-12-25T11:00:05Z")
  })

  it("non-collection endpoints keep nullable fields exactly as sent", async () => {
    const shelfBody = {
      message: "shelf purchased successfully",
      slots_added: 10,
      slots_total: 30,
      shelves_owned: 2,
      cost: 600,
      balance: 70,
      next_shelf_cost: null as number | null,
    }
    stubJson(shelfBody)
    await expect(buyShelf()).resolves.toEqual(shelfBody)

    const upgradeBody = {
      message: "mixer upgraded successfully",
      mixer: { ...OWNED_MIXER, tier: 7, next_tier: null, upgrade_cost: null },
      cost: 400,
      balance: 120,
    }
    stubJson(upgradeBody)
    await expect(upgradeMixer(1)).resolves.toEqual(upgradeBody)

    stubJson(MIXERS)
    await expect(getMixers()).resolves.toEqual(MIXERS)

    stubJson({ ...MIX, mixer_id: null, material_logo: null })
    const named = await nameMix(FULL_NEW_MATERIAL)
    expect(named.mixer_id).toBeNull()
    expect(named.material_logo).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// startMix body handling
// ---------------------------------------------------------------------------

describe("endpoints — startMix body", () => {
  const base = { first_ingredient_id: 1, second_ingredient_id: 6, amount: 2 }

  it("omits mixer_id entirely when undefined (backend auto-picks)", async () => {
    const fetchMock = stubJson(MIX)

    await expect(startMix({ ...base })).resolves.toEqual(MIX)

    const { options } = lastApiCall()
    expect(options?.body).toEqual(base)
    expect(options?.body).not.toHaveProperty("mixer_id")
    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"first_ingredient_id":1,"second_ingredient_id":6,"amount":2}'
    )
  })

  it("omits mixer_id when it is explicitly undefined", async () => {
    const fetchMock = stubJson(MIX)

    await startMix({ ...base, mixer_id: undefined })

    expect(fetchMock.mock.calls[0][1]?.body).not.toContain("mixer_id")
  })

  it("sends mixer_id when it is 0 (explicit auto-pick value)", async () => {
    const fetchMock = stubJson(MIX)

    await startMix({ ...base, mixer_id: 0 })

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"first_ingredient_id":1,"second_ingredient_id":6,"amount":2,"mixer_id":0}'
    )
  })

  it("sends a positive mixer_id and preserves ingredient order as given", async () => {
    const fetchMock = stubJson(MIX)

    await startMix({
      first_ingredient_id: 9,
      second_ingredient_id: 2,
      amount: 5,
      mixer_id: 3,
    })

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"first_ingredient_id":9,"second_ingredient_id":2,"amount":5,"mixer_id":3}'
    )
  })

  it("drops unknown extra properties from the body", async () => {
    const fetchMock = stubJson(MIX)
    const dirty = { ...base, price: 999, username: "mallory" }

    await startMix(dirty as typeof base)

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"first_ingredient_id":1,"second_ingredient_id":6,"amount":2}'
    )
  })
})

// ---------------------------------------------------------------------------
// check / pick / name
// ---------------------------------------------------------------------------

describe("endpoints — checkMix, pickMix and nameMix", () => {
  it("checkMix posts only {id} and returns the refreshed mix", async () => {
    const fetchMock = stubJson(MIX)

    await expect(
      checkMix({ id: 12, extra: "x" } as { id: number })
    ).resolves.toEqual(MIX)

    const { options } = lastApiCall()
    expect(options?.method).toBe("POST")
    expect(options?.body).toEqual({ id: 12 })
    expect(fetchMock.mock.calls[0][1]?.body).toBe('{"id":12}')
  })

  it("pickMix patches {id} and returns the pick result", async () => {
    const pick: PickResponse = {
      is_picked: true,
      is_new: false,
      remaining_seconds: 0,
      message: "picked up",
    }
    const fetchMock = stubJson(pick)

    await expect(pickMix({ id: 12 })).resolves.toEqual(pick)

    const { options } = lastApiCall()
    expect(options?.method).toBe("PATCH")
    expect(options?.body).toEqual({ id: 12 })
    expect(fetchMock.mock.calls[0][1]?.body).toBe('{"id":12}')
  })

  it("nameMix PATCHes /mixer/new with all fields and returns the named mix", async () => {
    const named: Mix = {
      ...MIX,
      is_new: false,
      material_name: "weed",
      material_id: 12,
    }
    const fetchMock = stubJson(named)

    await expect(nameMix(FULL_NEW_MATERIAL)).resolves.toEqual(named)

    const { path, options } = lastApiCall()
    expect(path).toBe("/mixer/new")
    expect(options?.method).toBe("PATCH")
    expect(options?.body).toEqual(FULL_NEW_MATERIAL)
    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      JSON.stringify(FULL_NEW_MATERIAL)
    )
  })

  it("nameMix sends favorite: false and type explicitly (falsy values are kept)", async () => {
    const fetchMock = stubJson(MIX)

    await nameMix({
      id: 12,
      name: "water",
      price: 10,
      mix_time: 30,
      type: "liquid",
      logo: LOGO,
      favorite: false,
    })

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(body.favorite).toBe(false)
    expect(body.type).toBe("liquid")
  })

  it("nameMix omits optional fields that are undefined", async () => {
    const fetchMock = stubJson(MIX)

    await nameMix({ id: 12, name: "water", price: 10, mix_time: 30 })

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"id":12,"name":"water","price":10,"mix_time":30}'
    )
  })
})

// ---------------------------------------------------------------------------
// Robot events query handling
// ---------------------------------------------------------------------------

describe("endpoints — getRobotEvents query", () => {
  it("sends no query string by default", async () => {
    const fetchMock = stubJson({ events: [] })

    await getRobotEvents()

    expect(fetchMock.mock.calls[0][0]).toBe("/api/robot-events")
    expect(lastApiCall().options).toEqual({})
  })

  it("sends no query string for an empty query object", async () => {
    const fetchMock = stubJson({ events: [] })

    await getRobotEvents({})

    expect(fetchMock.mock.calls[0][0]).toBe("/api/robot-events")
    expect(lastApiCall().options).toEqual({})
  })

  it.each([false, undefined])(
    "omits include_acknowledged when it is %s",
    async (value) => {
      const fetchMock = stubJson({ events: [] })

      await getRobotEvents({ include_acknowledged: value })

      expect(fetchMock.mock.calls[0][0]).toBe("/api/robot-events")
      expect(lastApiCall().options).toEqual({})
    }
  )

  it("appends ?include_acknowledged=true only when true", async () => {
    const fetchMock = stubJson({ events: [ROBOT_EVENT] })

    await getRobotEvents({ include_acknowledged: true })

    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/robot-events?include_acknowledged=true"
    )
    expect(lastApiCall().options).toEqual({
      query: { include_acknowledged: true },
    })
    expect(lastApiCall().options?.body).toBeUndefined()
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET")
  })

  it("respects VITE_API_BASE_URL together with the query", async () => {
    vi.stubEnv("VITE_API_BASE_URL", `${BASE_URL}/`)
    const fetchMock = stubJson({ events: [] })

    await getRobotEvents({ include_acknowledged: true })

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE_URL}/api/robot-events?include_acknowledged=true`
    )
  })
})

// ---------------------------------------------------------------------------
// Path parameter encoding
// ---------------------------------------------------------------------------

describe("endpoints — path ids and encoding", () => {
  it("interpolates numeric ids into their path segments", async () => {
    const fetchMock = stubJson({})

    await upgradeSlot(1)
    await upgradeSlot(30)
    await upgradeMixer(42)
    await setFavorite(7)
    await clearFavorite(7)
    await ackRobotEvent(9)

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/inventory/slots/1/upgrade",
      "/api/inventory/slots/30/upgrade",
      "/api/mixers/42/upgrade",
      "/api/materials/7/favorite",
      "/api/materials/7/favorite",
      "/api/robot-events/9/ack",
    ])
  })

  const tricky = " 7/8?x=1#frag " as unknown as number
  const encoded = "%207%2F8%3Fx%3D1%23frag%20"

  const encodingCases: Array<[string, () => Promise<unknown>, string]> = [
    [
      "upgradeSlot",
      () => upgradeSlot(tricky),
      `/api/inventory/slots/${encoded}/upgrade`,
    ],
    [
      "upgradeMixer",
      () => upgradeMixer(tricky),
      `/api/mixers/${encoded}/upgrade`,
    ],
    [
      "setFavorite",
      () => setFavorite(tricky),
      `/api/materials/${encoded}/favorite`,
    ],
    [
      "clearFavorite",
      () => clearFavorite(tricky),
      `/api/materials/${encoded}/favorite`,
    ],
    [
      "ackRobotEvent",
      () => ackRobotEvent(tricky),
      `/api/robot-events/${encoded}/ack`,
    ],
  ]

  it.each(encodingCases)(
    "%s encodes the id so it cannot inject segments or a query string",
    async (_name, invoke, expectedUrl) => {
      const fetchMock = stubJson({})

      await invoke()

      const [url] = fetchMock.mock.calls[0]
      expect(url).toBe(expectedUrl)
      expect(url).not.toContain("?")
      expect(url).not.toContain("#")
    }
  )

  it("does not guard against out-of-range numeric ids (the server validates)", async () => {
    const fetchMock = stubJson({})

    await upgradeSlot(0)
    await ackRobotEvent(-1)

    expect(fetchMock.mock.calls[0][0]).toBe("/api/inventory/slots/0/upgrade")
    expect(fetchMock.mock.calls[1][0]).toBe("/api/robot-events/-1/ack")
  })
})

// ---------------------------------------------------------------------------
// Favorites, market and health of return values
// ---------------------------------------------------------------------------

describe("endpoints — favorites", () => {
  it("setFavorite PUTs with no body and returns favorite: true", async () => {
    const response: FavoriteResponse = {
      material_id: 7,
      favorite: true,
      message: "favorite added successfully",
    }
    const fetchMock = stubJson(response)

    await expect(setFavorite(7)).resolves.toEqual(response)

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.method).toBe("PUT")
    expect(init?.body).toBeUndefined()
    expect(headersOf(init)["Content-Type"]).toBeUndefined()
  })

  it("clearFavorite DELETEs with no body and returns favorite: false", async () => {
    const response: FavoriteResponse = {
      material_id: 7,
      favorite: false,
      message: "favorite removed successfully",
    }
    const fetchMock = stubJson(response)

    await expect(clearFavorite(7)).resolves.toEqual(response)

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.method).toBe("DELETE")
    expect(init?.body).toBeUndefined()
    expect(headersOf(init)["Content-Type"]).toBeUndefined()
  })
})

describe("endpoints — request body exactness", () => {
  it("buyMarket sends only market_id and amount", async () => {
    const fetchMock = stubJson({
      message: "purchase completed successfully",
      material_id: 7,
      amount: 2,
      sold_count: 14,
      favorite: true,
    })

    await buyMarket({ market_id: 14, amount: 2, user_id: 9 } as {
      market_id: number
      amount: number
    })

    expect(fetchMock.mock.calls[0][1]?.body).toBe('{"market_id":14,"amount":2}')
  })

  it("setForSell sends only material_id and amount and returns the message", async () => {
    const fetchMock = stubJson({ message: "item listed for sale successfully" })

    await expect(
      setForSell({ material_id: 7, amount: 3, price: 1 } as {
        material_id: number
        amount: number
      })
    ).resolves.toEqual({ message: "item listed for sale successfully" })

    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      '{"material_id":7,"amount":3}'
    )
  })

  it("respects VITE_API_BASE_URL on every call", async () => {
    vi.stubEnv("VITE_API_BASE_URL", `${BASE_URL}/`)
    const fetchMock = stubJson(PROFILE)

    await getProfile()
    await register({ username: "ada", password: "pw" })

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE_URL}/api/user/profile`)
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE_URL}/api/auth/register`)
  })
})

// ---------------------------------------------------------------------------
// Error propagation and 401 handling
// ---------------------------------------------------------------------------

describe("endpoints — errors propagate from api()", () => {
  it("login 401 rejects with ApiError and never fires onUnauthorized", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ onUnauthorized })
    stubJson(
      { error: "invalid credentials", message: "invalid credentials" },
      401
    )

    const error = await captureError(
      login({ username: "ada", password: "bad" })
    )

    expect(isApiError(error)).toBe(true)
    expect(error).toMatchObject({
      status: 401,
      code: "invalid credentials",
      serverMessage: "invalid credentials",
    })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it("register 403 (name taken) rejects with ApiError and never fires onUnauthorized", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ onUnauthorized })
    stubJson(
      { error: "username already exists", message: "username already exists" },
      403
    )

    const error = await captureError(
      register({ username: "ada", password: "pw" })
    )

    expect(isApiError(error)).toBe(true)
    expect(error).toMatchObject({
      status: 403,
      code: "username already exists",
    })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it("public calls never attach an Authorization header even with a token", async () => {
    const fetchMock = stubJson({ message: "ok" })

    await register({ username: "ada", password: "pw" })
    await login({ username: "ada", password: "pw" })

    for (const call of fetchMock.mock.calls) {
      expect(headersOf(call[1]).Authorization).toBeUndefined()
    }
  })

  it("protected 401 fires onUnauthorized once and rejects with ApiError", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ onUnauthorized })
    stubJson(
      { error: "unauthorized", message: "missing or invalid token" },
      401
    )

    const error = await captureError(getInventory())

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(isApiError(error)).toBe(true)
    expect(error).toMatchObject({ status: 401, code: "unauthorized" })
  })

  it("propagates 409 domain errors from mutations (e.g. insufficient balance)", async () => {
    stubJson(
      {
        error: "insufficient balance",
        message: "not enough coins",
        balance: 10,
      },
      409
    )

    const error = await captureError(buyMarket({ market_id: 14, amount: 2 }))

    expect(isApiError(error)).toBe(true)
    expect(error).toMatchObject({
      status: 409,
      code: "insufficient balance",
      serverMessage: "not enough coins",
      details: { balance: 10 },
    })
  })

  it("propagates 409 mixer busy from startMix and upgradeMixer", async () => {
    stubJson(
      { error: "mixer busy", message: "this mixer is already mixing" },
      409
    )

    const startError = await captureError(
      startMix({
        first_ingredient_id: 1,
        second_ingredient_id: 6,
        amount: 2,
        mixer_id: 3,
      })
    )
    const upgradeError = await captureError(upgradeMixer(3))

    expect(isApiError(startError) && startError.code).toBe("mixer busy")
    expect(isApiError(upgradeError) && upgradeError.code).toBe("mixer busy")
    expect(isApiError(startError) && startError.status).toBe(409)
  })

  it("normalizing list endpoints reject on error instead of returning empty arrays", async () => {
    stubJson({ error: "internal error", message: "internal server error" }, 500)

    const calls = [getMixes(), getInventory(), getMarket(), getRobotEvents()]
    for (const call of calls) {
      const error = await captureError(call)
      expect(isApiError(error)).toBe(true)
      expect(isApiError(error) && error.status).toBe(500)
    }
  })

  it("uses a fallback code/message when the response body is not an envelope", async () => {
    stubJson("not-json-envelope", 502)

    const error = await captureError(expandMarket())

    expect(isApiError(error)).toBe(true)
    expect(error).toMatchObject({
      status: 502,
      code: "unexpected error",
    })
  })

  it("wraps fetch failures in NetworkError for single and normalizing endpoints", async () => {
    stubFailure(new TypeError("Failed to fetch"))

    const profileError = await captureError(getProfile())
    const marketError = await captureError(getMarket())

    expect(isNetworkError(profileError)).toBe(true)
    expect(isNetworkError(marketError)).toBe(true)
    expect(isNetworkError(profileError) && profileError.kind).toBe("network")
    expect(isNetworkError(profileError) && profileError.status).toBe(0)
  })

  it("reads the token fresh on every request through http.ts", async () => {
    let token: string | null = "first"
    configureHttp({ getToken: () => token })
    const fetchMock = stubJson(PROFILE)

    await getProfile()
    token = "second"
    await getProfile()

    expect(headersOf(fetchMock.mock.calls[0][1]).Authorization).toBe(
      "Bearer first"
    )
    expect(headersOf(fetchMock.mock.calls[1][1]).Authorization).toBe(
      "Bearer second"
    )
  })
})

// ---------------------------------------------------------------------------
// Grouped namespaces
// ---------------------------------------------------------------------------

describe("endpoints — grouped namespaces", () => {
  it("expose the exact same function references as the flat exports", () => {
    expect(authApi).toEqual({ register, login })
    expect(profileApi).toEqual({ get: getProfile })
    expect(inventoryApi).toEqual({
      export: getInventory,
      buyShelf,
      upgradeSlot,
    })
    expect(marketApi).toEqual({
      export: getMarket,
      buy: buyMarket,
      setForSell,
      expand: expandMarket,
    })
    expect(mixersApi).toEqual({
      list: getMixers,
      buySlot: buyMixerSlot,
      upgrade: upgradeMixer,
    })
    expect(mixerApi).toEqual({
      list: getMixes,
      start: startMix,
      check: checkMix,
      pick: pickMix,
      name: nameMix,
    })
    expect(materialsApi).toEqual({
      addFavorite: setFavorite,
      removeFavorite: clearFavorite,
    })
    expect(robotEventsApi).toEqual({
      list: getRobotEvents,
      ack: ackRobotEvent,
    })
  })

  it("can be called through the grouped objects", async () => {
    const fetchMock = stubJson({
      market_slots_used: 0,
      market_slots_total: 10,
      market_expansion_cost: 500,
      market_list: null,
    })

    await expect(marketApi.export()).resolves.toEqual({
      market_slots_used: 0,
      market_slots_total: 10,
      market_expansion_cost: 500,
      market_list: [],
    })
    expect(fetchMock.mock.calls[0][0]).toBe("/api/market/export")

    stubJson({ events: null })
    await expect(
      robotEventsApi.list({ include_acknowledged: true })
    ).resolves.toEqual({
      events: [],
    })
    expect(lastApiCall().path).toBe("/robot-events")

    stubJson({
      material_id: 7,
      favorite: true,
      message: "favorite added successfully",
    })
    await materialsApi.addFavorite(7)
    expect(lastApiCall().path).toBe("/materials/7/favorite")
    expect(lastApiCall().options?.method).toBe("PUT")
  })
})
