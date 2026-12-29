import { describe, expect, expectTypeOf, it } from "vitest"
import type {
  AckRobotEventResponse,
  ActiveMix,
  BuyMarketRequest,
  BuyMixerResponse,
  BuyRequest,
  BuyResponse,
  BuyShelfResponse,
  ErrorEnvelope,
  ExpandMarketResponse,
  FavoriteResponse,
  InventoryAggregate,
  InventoryExport,
  InventoryListItem,
  LoginRequest,
  LoginResponse,
  MarketExport,
  MarketItem,
  MarketListing,
  MaterialMeta,
  MaterialType,
  MessageResponse,
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixIdRequest,
  MixRequest,
  MixResponse,
  MixesResponse,
  NewMaterialRequest,
  PickResponse,
  Profile,
  RegisterRequest,
  RegisterResponse,
  RobotEvent,
  RobotEventItem,
  RobotEventsQuery,
  RobotEventsResponse,
  SetForSellRequest,
  SetForSellResponse,
  SlotItem,
  StartMixRequest,
  UpgradeMixerResponse,
  UpgradeSlotResponse,
} from "./types"

const LOGO: string[][] = Array.from({ length: 10 }, () =>
  Array.from({ length: 10 }, () => "#7c5cff")
)

const META: MaterialMeta = {
  material_type: "solid",
  material_logo: LOGO,
  favorite: false,
  sold_count: 3,
  material_price: 40,
}

const EMPTY_META: MaterialMeta = {
  material_type: "",
  material_logo: null,
  favorite: false,
  sold_count: 0,
  material_price: 0,
}

describe("wire types — contract shape", () => {
  it("models the error envelope, message body and material meta", () => {
    const envelope: ErrorEnvelope = { error: "mix not found" }
    const messageBody: MessageResponse = {}
    expect(envelope.error).toBe("mix not found")
    expect(messageBody.message).toBeUndefined()
    expectTypeOf<ErrorEnvelope["message"]>().toEqualTypeOf<string | undefined>()
    expectTypeOf<MaterialMeta>().toEqualTypeOf<{
      material_type: MaterialType | ""
      material_logo: string[][] | null
      favorite: boolean
      sold_count: number
      material_price: number
    }>()
    expect(META.material_price).toBe(40)
    expect(EMPTY_META.material_price).toBe(0)
    expectTypeOf<MaterialType>().toEqualTypeOf<"solid" | "gas" | "liquid">()
    expectTypeOf<MessageResponse["message"]>().toEqualTypeOf<
      string | undefined
    >()
  })

  it("models auth and profile payloads", () => {
    const registerRequest: RegisterRequest = {
      username: "ada",
      password: "secret",
    }
    const registerResponse: RegisterResponse = {
      message: "registration successful",
    }
    const loginRequest: LoginRequest = {
      username: "ada",
      password: "secret",
    }
    const loginResponse: LoginResponse = {
      user_id: 2,
      token: "jwt",
      message: "login successful",
    }
    const profile: Profile = {
      id: 2,
      username: "ada",
      balance: 500,
      xp: 0,
      level: 1,
    }
    expect(registerRequest.username).toBe(loginRequest.username)
    expect(registerResponse.message).toBe("registration successful")
    expect(loginResponse.user_id).toBe(2)
    expect(profile.balance).toBe(500)
    expectTypeOf<keyof Profile>().toEqualTypeOf<
      "id" | "username" | "balance" | "xp" | "level"
    >()
    expectTypeOf<LoginResponse["user_id"]>().toEqualTypeOf<number>()
  })

  it("models inventory export, slots, shelves and upgrades", () => {
    const filled: SlotItem = {
      ...META,
      slot_index: 1,
      capacity: 10,
      material_id: 5,
      material_name: "paper",
      amount: 1,
      date_time: "2026-12-21T14:18:38.22588+03:30",
      is_legacy_overfull: false,
    }
    const empty: SlotItem = {
      ...EMPTY_META,
      slot_index: 2,
      capacity: 20,
      material_id: null,
      material_name: "",
      amount: 0,
      date_time: "2026-12-21T14:18:00Z",
      is_legacy_overfull: false,
    }
    const aggregate: InventoryListItem = {
      ...META,
      id: 41,
      user_id: 2,
      material_id: 5,
      material_name: "paper",
      amount: 1,
      date_time: "2026-12-21T14:18:38.22588+03:30",
    }
    const inventory: InventoryExport = {
      slots: [filled, empty],
      slots_total: 10,
      slots_used: 1,
      shelves_owned: 0,
      next_shelf_cost: 300,
      slot_upgrade_cost: 150,
      balance: 370,
      inventory_list: [aggregate],
    }
    const shelf: BuyShelfResponse = {
      message: "shelf purchased successfully",
      slots_added: 10,
      slots_total: 30,
      shelves_owned: 2,
      cost: 600,
      balance: 70,
      next_shelf_cost: null,
    }
    const upgrade: UpgradeSlotResponse = {
      message: "slot upgraded successfully",
      slot: filled,
      cost: 150,
      balance: 220,
    }
    expect(inventory.slots[1].material_id).toBeNull()
    expect(shelf.next_shelf_cost).toBeNull()
    expect(upgrade.slot.slot_index).toBe(1)

    expectTypeOf<InventoryAggregate>().toEqualTypeOf<InventoryListItem>()
    expectTypeOf<SlotItem["material_id"]>().toEqualTypeOf<number | null>()
    expectTypeOf<SlotItem["material_logo"]>().toEqualTypeOf<string[][] | null>()
    expectTypeOf<InventoryExport["inventory_list"]>().toEqualTypeOf<
      InventoryListItem[] | null
    >()
    expectTypeOf<InventoryExport["next_shelf_cost"]>().toEqualTypeOf<
      number | null
    >()
    expectTypeOf<BuyShelfResponse["next_shelf_cost"]>().toEqualTypeOf<
      number | null
    >()
  })

  it("models market export, buy, sell and expand", () => {
    const listing: MarketListing = {
      ...META,
      favorite: true,
      id: 3,
      user_id: 2,
      material_id: 7,
      username: "alarninjad",
      material_name: "weed",
      amount: 3,
      price: 155,
      date_time: "2026-12-21T14:16:51Z",
    }
    const market: MarketExport = {
      market_slots_used: 2,
      market_slots_total: 10,
      market_expansion_cost: 500,
      market_list: [listing],
    }
    const emptyMarket: MarketExport = {
      ...market,
      market_expansion_cost: null,
      market_list: null,
    }
    const sellRequest: SetForSellRequest = { material_id: 7, amount: 3 }
    const sellResponse: SetForSellResponse = {
      message: "item listed for sale successfully",
    }
    const buyRequest: BuyRequest = { market_id: 3, amount: 2 }
    const buy: BuyResponse = {
      message: "purchase completed successfully",
      material_id: 7,
      amount: 2,
      sold_count: 14,
      favorite: true,
    }
    const expand: ExpandMarketResponse = {
      message: "market expanded successfully",
      market_slots_used: 2,
      market_slots_total: 20,
      cost: 500,
      balance: 120,
    }
    expect(market.market_list?.[0].price).toBe(155)
    expect(emptyMarket.market_list).toBeNull()
    expect(sellRequest.amount).toBe(3)
    expect(sellResponse.message).toBe("item listed for sale successfully")
    expect(buyRequest.market_id).toBe(3)
    expect(buy.sold_count).toBe(14)
    expect(expand.market_slots_total).toBe(20)

    expectTypeOf<MarketItem>().toEqualTypeOf<MarketListing>()
    expectTypeOf<BuyMarketRequest>().toEqualTypeOf<BuyRequest>()
    expectTypeOf<MarketExport["market_list"]>().toEqualTypeOf<
      MarketListing[] | null
    >()
    expectTypeOf<MarketExport["market_expansion_cost"]>().toEqualTypeOf<
      number | null
    >()
  })

  it("models mixers state, buy and upgrade", () => {
    const activeMix: ActiveMix = {
      mix_id: 12,
      status: "ready",
      ready_at: "2026-12-25T10:00:24Z",
      remaining_seconds: 0,
    }
    const owned: MixerState = {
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
      active_mix: activeMix,
    }
    const locked: MixerState = {
      slot: 2,
      owned: false,
      mixer_id: null,
      tier: null,
      tier_key: null,
      tier_name: null,
      speed_factor: null,
      next_tier: null,
      upgrade_cost: null,
      purchase_cost: 800,
      active_mix: null,
    }
    const maxTier: MixerState = {
      ...owned,
      slot: 4,
      tier: 7,
      tier_key: "rainbow_magician",
      tier_name: "Rainbow Magician",
      speed_factor: 5,
      next_tier: null,
      upgrade_cost: null,
      active_mix: null,
    }
    const mixers: MixersResponse = { mixers: [owned, locked, locked, maxTier] }
    const bought: BuyMixerResponse = {
      message: "mixer purchased successfully",
      mixer: { ...locked, owned: true, purchase_cost: null },
      balance: 120,
    }
    const upgraded: UpgradeMixerResponse = {
      message: "mixer upgraded successfully",
      mixer: owned,
      cost: 400,
      balance: 120,
    }
    expect(mixers.mixers).toHaveLength(4)
    expect(bought.mixer.purchase_cost).toBeNull()
    expect(upgraded.cost).toBe(400)

    expectTypeOf<MixerSlot>().toEqualTypeOf<1 | 2 | 3 | 4>()
    expectTypeOf<MixerState["slot"]>().toEqualTypeOf<MixerSlot>()
    expectTypeOf<MixerState["mixer_id"]>().toEqualTypeOf<number | null>()
    expectTypeOf<MixerState["tier"]>().toEqualTypeOf<number | null>()
    expectTypeOf<MixerState["tier_key"]>().toEqualTypeOf<string | null>()
    expectTypeOf<MixerState["tier_name"]>().toEqualTypeOf<string | null>()
    expectTypeOf<MixerState["speed_factor"]>().toEqualTypeOf<number | null>()
    expectTypeOf<MixerState["next_tier"]>().toEqualTypeOf<{
      key: string
      name: string
    } | null>()
    expectTypeOf<MixerState["upgrade_cost"]>().toEqualTypeOf<number | null>()
    expectTypeOf<MixerState["purchase_cost"]>().toEqualTypeOf<number | null>()
    expectTypeOf<MixerState["active_mix"]>().toEqualTypeOf<ActiveMix | null>()
    expectTypeOf<ActiveMix["status"]>().toEqualTypeOf<"mixing" | "ready">()
  })

  it("models mix responses, unnamed mixes, pick and naming requests", () => {
    const named: Mix = {
      ...META,
      favorite: false,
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
      mixer_id: 3,
      duration_seconds: 24,
      ready_at: "2026-12-25T10:00:24Z",
      material_id: 7,
      message: "materials are mixing",
    }
    const unnamed: Mix = {
      ...named,
      ...EMPTY_META,
      material_name: "",
      material_id: 0,
      is_new: true,
      mixer_id: null,
      suggested_price: 100,
      max_price: 120,
      message: undefined,
    }
    const mixes: MixesResponse = { mixes: [named, unnamed] }
    const noMixes: MixesResponse = { mixes: null }
    const startRequest: MixRequest = {
      first_ingredient_id: 1,
      second_ingredient_id: 6,
      amount: 2,
    }
    const withMixer: MixRequest = { ...startRequest, mixer_id: 3 }
    const checkRequest: MixIdRequest = { id: 12 }
    const pick: PickResponse = {
      is_picked: false,
      is_new: true,
      remaining_seconds: 0,
      message: "new material discovered! name it before picking",
    }
    const nameRequest: NewMaterialRequest = {
      id: 12,
      name: "weed",
      price: 25,
      mix_time: 30,
    }
    const fullNameRequest: NewMaterialRequest = {
      ...nameRequest,
      type: "liquid",
      logo: LOGO,
      favorite: false,
    }
    expect(named.mixer_id).toBe(3)
    expect(named.material_price).toBe(40)
    expect(named.suggested_price).toBeUndefined()
    expect(named.max_price).toBeUndefined()
    expect(unnamed.material_id).toBe(0)
    expect(unnamed.material_price).toBe(0)
    expect(unnamed.suggested_price).toBe(100)
    expect(unnamed.max_price).toBe(120)
    expect(mixes.mixes).toHaveLength(2)
    expect(noMixes.mixes).toBeNull()
    expect(withMixer.mixer_id).toBe(3)
    expect(checkRequest.id).toBe(12)
    expect(pick.is_new).toBe(true)
    expect(fullNameRequest.type).toBe("liquid")

    expectTypeOf<MixResponse>().toEqualTypeOf<Mix>()
    expectTypeOf<StartMixRequest>().toEqualTypeOf<MixRequest>()
    expectTypeOf<MixesResponse["mixes"]>().toEqualTypeOf<Mix[] | null>()
    expectTypeOf<Mix["mixer_id"]>().toEqualTypeOf<number | null>()
    expectTypeOf<Mix["material_logo"]>().toEqualTypeOf<string[][] | null>()
    expectTypeOf<Mix["message"]>().toEqualTypeOf<string | undefined>()
    expectTypeOf<Mix["material_price"]>().toEqualTypeOf<number>()
    expectTypeOf<Mix["suggested_price"]>().toEqualTypeOf<number | undefined>()
    expectTypeOf<Mix["max_price"]>().toEqualTypeOf<number | undefined>()
    expectTypeOf<PickResponse["message"]>().toEqualTypeOf<string | undefined>()
    expectTypeOf<MixRequest["mixer_id"]>().toEqualTypeOf<number | undefined>()
    expectTypeOf<NewMaterialRequest["type"]>().toEqualTypeOf<
      MaterialType | undefined
    >()
    expectTypeOf<NewMaterialRequest["logo"]>().toEqualTypeOf<
      string[][] | undefined
    >()
    expectTypeOf<NewMaterialRequest["favorite"]>().toEqualTypeOf<
      boolean | undefined
    >()
  })

  it("models favorites, robot events and acknowledgement", () => {
    const favorite: FavoriteResponse = {
      material_id: 7,
      favorite: true,
      message: "favorite added successfully",
    }
    const event: RobotEvent = {
      id: 9,
      material_id: 7,
      material_name: "weed",
      material_type: "solid",
      material_logo: LOGO,
      favorite: false,
      sold_count: 12,
      material_price: 155,
      amount: 2,
      price: 155,
      market_id: 14,
      created_at: "2026-12-25T11:00:00Z",
      acknowledged_at: null,
    }
    const events: RobotEventsResponse = { events: [event] }
    const noEvents: RobotEventsResponse = { events: null }
    const query: RobotEventsQuery = { include_acknowledged: true }
    const ack: AckRobotEventResponse = {
      message: "robot event acknowledged",
      id: 9,
      acknowledged_at: "2026-12-25T11:00:05Z",
    }
    expect(favorite.favorite).toBe(true)
    expect(events.events?.[0].acknowledged_at).toBeNull()
    expect(noEvents.events).toBeNull()
    expect(query.include_acknowledged).toBe(true)
    expect(event.acknowledged_at).toBeNull()
    expect(ack.id).toBe(9)

    expectTypeOf<RobotEventItem>().toEqualTypeOf<RobotEvent>()
    expectTypeOf<RobotEventsResponse["events"]>().toEqualTypeOf<
      RobotEvent[] | null
    >()
    expectTypeOf<RobotEvent["acknowledged_at"]>().toEqualTypeOf<string | null>()
    expectTypeOf<RobotEvent["material_logo"]>().toEqualTypeOf<
      string[][] | null
    >()
    expectTypeOf<RobotEvent["material_type"]>().toEqualTypeOf<
      MaterialType | ""
    >()
    expectTypeOf<RobotEvent["material_price"]>().toEqualTypeOf<number>()
    expect(event.material_price).toBe(155)
  })
})
