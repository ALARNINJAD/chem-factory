import * as React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type {
  InventoryExport,
  MarketExport,
  MixersResponse,
  Profile,
  SlotItem,
} from "@/api/types"
import { deriveUpgradeOffer } from "@/lib/upgrades"
import type { UpgradeOffer, UpgradeSnapshot, UpgradeTarget } from "@/lib/upgrades"
import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import {
  makeBuyMixerResponse,
  makeBuyShelfResponse,
  makeExpandMarketResponse,
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeSlots,
  makeUpgradeMixerResponse,
  makeUpgradeSlotResponse,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import { UpgradeDialog } from "./UpgradeDialog"
import { useUpgradeOffer } from "./upgradeSpecs"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

let http: InstalledFetchStub
let client: QueryClient

beforeEach(() => {
  toastSpy.mockReset()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
})

afterEach(() => {
  http.restore()
  client.clear()
  useAuthStore.getState().logout()
})

function makeSnapshot(
  overrides: {
    inventory?: Partial<InventoryExport>
    market?: Partial<MarketExport>
    mixers?: Partial<MixersResponse>
    profile?: Partial<Profile>
  } = {}
): UpgradeSnapshot {
  return {
    inventory: makeInventoryExport(overrides.inventory),
    market: makeMarketExport(overrides.market),
    mixers: makeMixersResponse(overrides.mixers),
    profile: makeProfile({ balance: 1000, ...overrides.profile }),
  }
}

function offerFor(
  target: UpgradeTarget,
  snapshot: UpgradeSnapshot = makeSnapshot()
): UpgradeOffer {
  const offer = deriveUpgradeOffer(snapshot, target)
  if (offer == null) throw new Error("test offer did not resolve")
  return offer
}

interface HarnessProps {
  offer: UpgradeOffer | null
  /** Start closed and open by pressing the "Invoker" button (real focus-restore path). */
  startClosed?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChest?: () => void
  onSuccess?: (offer: UpgradeOffer) => void
}

function Harness({
  offer,
  startClosed = false,
  onOpenChange,
  onOpenChest,
  onSuccess,
}: HarnessProps) {
  const [open, setOpen] = React.useState(!startClosed)
  return (
    <QueryClientProvider client={client}>
      <button type="button" onClick={() => setOpen(true)}>
        Invoker
      </button>
      <UpgradeDialog
        open={open}
        offer={offer}
        onOpenChange={(next) => {
          onOpenChange?.(next)
          setOpen(next)
        }}
        onOpenChest={onOpenChest}
        onSuccess={onSuccess}
      />
    </QueryClientProvider>
  )
}

const shelfAt500 = () =>
  offerFor({ kind: "shelf" }, makeSnapshot({ profile: { balance: 500 } }))

describe("UpgradeDialog — rendering & purchase", () => {
  it("shows copy, cost and purse before→after, then buys the shelf and closes", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/inventory/shelves", reply.json(makeBuyShelfResponse()))
    const onOpenChange = vi.fn()
    const onSuccess = vi.fn()
    render(
      <Harness
        offer={shelfAt500()}
        startClosed
        onOpenChange={onOpenChange}
        onSuccess={onSuccess}
      />
    )
    await user.click(screen.getByRole("button", { name: "Invoker" }))

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(
      within(dialog).getByRole("heading", { name: "Unlock Shelf 2?" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Adds 10 empty slots to Shelf 2.")
    ).toBeInTheDocument()
    expect(within(dialog).getByText("Slots 10 → 20")).toBeInTheDocument()

    const purse = dialog.querySelector('[data-slot="upgrade-purse"]')!
    expect(purse).toHaveTextContent("300")
    expect(purse).toHaveTextContent("coins")
    expect(purse).toHaveTextContent("In your chest:")
    expect(purse).toHaveTextContent("500")
    expect(purse).toHaveTextContent("200")
    expect(purse).toHaveTextContent("after purchase.")
    expect(dialog.querySelector('[data-slot="pixel-panel"]')).toHaveAttribute(
      "data-status",
      "available"
    )

    const confirm = within(dialog).getByRole("button", { name: "Unlock for 300" })
    expect(confirm).toBeEnabled()
    expect(confirm).toHaveAccessibleDescription(/Adds 10 empty slots to Shelf 2\./)
    expect(within(dialog).getByRole("button", { name: "Not now" })).toBeEnabled()
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument()
    await waitFor(() => expect(confirm).toHaveFocus())

    await user.click(confirm)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    const calls = http.stub.calls("POST", "/inventory/shelves")
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toBeNull()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({ title: "Shelf 2 unlocked!", type: "success" })
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ kind: "shelf" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    // Base UI restores focus to the control that opened the dialog.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Invoker" })).toHaveFocus()
    )
  })

  it("renders Shelf 4 copy and cost from the offer and toasts 'Shelf 4 unlocked!'", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/inventory/shelves",
      reply.json(
        makeBuyShelfResponse({
          slots_total: 40,
          shelves_owned: 4,
          cost: 1200,
          balance: 300,
          next_shelf_cost: null,
        })
      )
    )
    const offer = offerFor(
      { kind: "shelf" },
      makeSnapshot({
        profile: { balance: 1500 },
        inventory: {
          slots: makeSlots(30),
          slots_total: 30,
          next_shelf_cost: 1200,
        },
      })
    )
    render(<Harness offer={offer} />)

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 4?" })
    expect(
      within(dialog).getByRole("heading", { name: "Unlock Shelf 4?" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Adds 10 empty slots to Shelf 4.")
    ).toBeInTheDocument()
    expect(within(dialog).getByText("Slots 30 → 40")).toBeInTheDocument()

    const confirm = within(dialog).getByRole("button", { name: "Unlock for 1,200" })
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    await waitFor(() =>
      expect(toastSpy).toHaveBeenCalledWith({
        title: "Shelf 4 unlocked!",
        type: "success",
      })
    )
    expect(http.stub.calls("POST", "/inventory/shelves")).toHaveLength(1)
  })

  it.each([
    {
      label: "slot capacity",
      target: { kind: "slot", slotIndex: 3 } as UpgradeTarget,
      path: "/inventory/slots/3/upgrade",
      response: makeUpgradeSlotResponse(),
      title: "Bigger slot 3?",
      confirm: "Upgrade for 150",
      toast: "Slot 3 is bigger — holds 20 now.",
    },
    {
      label: "market expand",
      target: { kind: "market" } as UpgradeTarget,
      path: "/market/expand",
      response: makeExpandMarketResponse(),
      title: "Expand your stall?",
      confirm: "Expand for 500",
      toast: "Stall expanded to 20 spaces.",
    },
    {
      label: "mixer slot",
      target: { kind: "mixerSlot" } as UpgradeTarget,
      path: "/mixers/slots",
      response: makeBuyMixerResponse(),
      title: "Unlock Mixer 2?",
      confirm: "Unlock for 800",
      toast: "Mixer 2 unlocked!",
    },
    {
      label: "mixer tier",
      target: { kind: "mixerTier", mixerId: 1 } as UpgradeTarget,
      path: "/mixers/1/upgrade",
      response: makeUpgradeMixerResponse(),
      title: "Upgrade to Rocky?",
      confirm: "Upgrade for 200",
      toast: "Rocky ready — ×1.25 speed.",
    },
  ])(
    "confirm calls the $label mutation with its target and toasts on success",
    async ({ target, path, response, title, confirm: confirmLabel, toast }) => {
      const user = userEvent.setup()
      http.stub.on("POST", path, reply.json(response))
      const onOpenChange = vi.fn()
      render(<Harness offer={offerFor(target)} onOpenChange={onOpenChange} />)

      expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: confirmLabel }))
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
      const calls = http.stub.calls("POST", path)
      expect(calls).toHaveLength(1)
      expect(calls[0].body).toBeNull()
      expect(http.stub.calls("POST")).toHaveLength(1)
      expect(toastSpy).toHaveBeenCalledWith({ title: toast, type: "success" })
    }
  )

  it("disables every action while pending, ignores Esc and sends one request", async () => {
    const user = userEvent.setup()
    let resolveReply!: (value: StubReply) => void
    http.stub.on(
      "POST",
      "/inventory/shelves",
      () => new Promise<StubReply>((resolve) => (resolveReply = resolve))
    )
    const onOpenChange = vi.fn()
    render(<Harness offer={shelfAt500()} onOpenChange={onOpenChange} />)

    await user.click(screen.getByRole("button", { name: "Unlock for 300" }))
    const working = await screen.findByRole("button", { name: "Working…" })
    expect(working).toBeDisabled()
    expect(working).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "Not now" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()

    await user.keyboard("{Escape}")
    await user.click(working)
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(http.stub.calls("POST", "/inventory/shelves")).toHaveLength(1)

    resolveReply(reply.json(makeBuyShelfResponse()))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toastSpy).toHaveBeenCalledWith({ title: "Shelf 2 unlocked!", type: "success" })
    expect(http.stub.calls("POST", "/inventory/shelves")).toHaveLength(1)
  })

  it("renders nothing when no offer is resolved", () => {
    render(<Harness offer={null} />)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

describe("UpgradeDialog — blocked, unaffordable & maxed states", () => {
  it("disables the confirm button when the purse is short and routes Open chest", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const onOpenChest = vi.fn()
    const offer = offerFor(
      { kind: "shelf" },
      makeSnapshot({ profile: { balance: 250 } })
    )
    render(
      <Harness
        offer={offer}
        onOpenChange={onOpenChange}
        onOpenChest={onOpenChest}
      />
    )

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 2?" })
    const alert = within(dialog).getByRole("alert")
    expect(alert).toHaveTextContent(
      "Not enough coins in your chest — you need 50 more."
    )
    const confirm = within(dialog).getByRole("button", { name: "Unlock for 300" })
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAccessibleDescription(
      /Not enough coins in your chest — you need 50 more\./
    )
    expect(dialog.querySelector('[data-slot="upgrade-purse-line"]')).toBeNull()

    const openChest = within(alert).getByRole("button", { name: "Open chest" })
    await waitFor(() => expect(openChest).toHaveFocus())
    expect(http.stub.requests).toHaveLength(0)

    await user.click(openChest)
    expect(onOpenChest).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(http.stub.requests).toHaveLength(0)
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("keeps the reason visible without an Open chest prop and lets Not now close", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const offer = offerFor(
      { kind: "shelf" },
      makeSnapshot({ profile: { balance: 250 } })
    )
    render(<Harness offer={offer} onOpenChange={onOpenChange} />)

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Not enough coins in your chest — you need 50 more."
    )
    expect(within(dialog).queryByRole("button", { name: "Open chest" })).toBeNull()
    expect(
      within(dialog).getByRole("button", { name: "Unlock for 300" })
    ).toBeDisabled()
    const notNow = within(dialog).getByRole("button", { name: "Not now" })
    await waitFor(() => expect(notNow).toHaveFocus())
    await user.click(notNow)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("shows a completed state with no purchase CTA when the offer is maxed", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const offer = offerFor(
      { kind: "shelf" },
      makeSnapshot({
        inventory: { slots: makeSlots(40), slots_total: 40, next_shelf_cost: null },
      })
    )
    render(<Harness offer={offer} onOpenChange={onOpenChange} />)

    const dialog = screen.getByRole("dialog", { name: "All shelves unlocked" })
    expect(dialog.querySelector('[data-slot="pixel-panel"]')).toHaveAttribute(
      "data-status",
      "maxed"
    )
    expect(
      within(dialog).getByText("Every shelf is yours — all 40 slots are open for ingredients.")
    ).toBeInTheDocument()
    expect(within(dialog).getByText("All shelves are unlocked.")).toBeInTheDocument()
    expect(within(dialog).queryByRole("alert")).toBeNull()
    expect(within(dialog).queryByRole("button", { name: /for \d/ })).toBeNull()
    expect(within(dialog).queryByRole("button", { name: "Not now" })).toBeNull()
    expect(dialog.querySelector('[data-slot="upgrade-purse"]')).toBeNull()

    const done = within(dialog).getByRole("button", { name: "Done" })
    await waitFor(() => expect(done).toHaveFocus())
    await user.click(done)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("blocks a busy mixer with visible copy and no purse preview", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const busyMixer = makeOwnedMixerState(1, {
      active_mix: {
        mix_id: 501,
        status: "ready",
        ready_at: "2026-01-15T12:00:30Z",
        remaining_seconds: 0,
      },
    })
    const offer = offerFor(
      { kind: "mixerTier", mixerId: 1 },
      makeSnapshot({
        mixers: {
          mixers: [
            busyMixer,
            makeLockedMixerState(2),
            makeLockedMixerState(3),
            makeLockedMixerState(4),
          ],
        },
      })
    )
    render(<Harness offer={offer} onOpenChange={onOpenChange} />)

    const dialog = screen.getByRole("dialog", { name: "Upgrade to Rocky?" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Finish or collect the current brew first."
    )
    expect(within(dialog).queryByRole("button", { name: "Open chest" })).toBeNull()
    expect(
      within(dialog).getByRole("button", { name: "Upgrade for 200" })
    ).toBeDisabled()
    expect(dialog.querySelector('[data-slot="upgrade-purse-line"]')).toBeNull()
    const notNow = within(dialog).getByRole("button", { name: "Not now" })
    await waitFor(() => expect(notNow).toHaveFocus())
    await user.click(notNow)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("closes from Not now, the title-bar close button and Esc", async () => {
    const user = userEvent.setup()
    for (const close of ["Not now", "Close", "Escape"] as const) {
      const onOpenChange = vi.fn()
      const view = render(
        <Harness offer={offerFor({ kind: "market" })} onOpenChange={onOpenChange} />
      )
      expect(screen.getByRole("dialog", { name: "Expand your stall?" })).toBeInTheDocument()
      if (close === "Escape") await user.keyboard("{Escape}")
      else await user.click(screen.getByRole("button", { name: close }))
      expect(onOpenChange).toHaveBeenCalledWith(false)
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
      view.unmount()
    }
  })
})

describe("UpgradeDialog — server errors keep the dialog open", () => {
  it.each([
    {
      label: "insufficient balance",
      target: { kind: "shelf" } as UpgradeTarget,
      reply: reply.error(409, "insufficient balance", "raw backend detail"),
      title: "Not enough coins in your chest.",
      detail: "Your purse changed while you were shopping — nothing was charged.",
      openChest: true,
      keys: [qk.inventory, qk.profile],
    },
    {
      label: "mixer busy",
      target: { kind: "mixerTier", mixerId: 1 } as UpgradeTarget,
      reply: reply.error(409, "mixer busy", "raw backend detail"),
      title: "Finish or collect the current brew first.",
      detail: "Nothing was charged — collect the brew, then upgrade.",
      openChest: false,
      keys: [qk.mixers, qk.profile],
    },
    {
      label: "slot already upgraded",
      target: { kind: "slot", slotIndex: 3 } as UpgradeTarget,
      reply: reply.error(409, "slot already upgraded"),
      title: "Holds 20 · upgraded",
      detail: "Nothing was charged. Your workshop has been refreshed.",
      openChest: false,
      keys: [qk.inventory, qk.profile],
    },
    {
      label: "server failure",
      target: { kind: "market" } as UpgradeTarget,
      reply: reply.error(500, "unexpected error"),
      title: "The workshop lamp flickered. Nothing was lost — try again.",
      detail: "We refreshed your workshop to be safe.",
      openChest: false,
      keys: [qk.market, qk.profile],
    },
  ])(
    "maps 409/5xx $label to human copy, refetches affected queries and re-enables",
    async ({ target, reply: errorReply, title, detail, openChest, keys }) => {
      const user = userEvent.setup()
      const offer = offerFor(target)
      const path =
        target.kind === "shelf"
          ? "/inventory/shelves"
          : target.kind === "slot"
            ? "/inventory/slots/3/upgrade"
            : target.kind === "mixerTier"
              ? "/mixers/1/upgrade"
              : "/market/expand"
      http.stub.on("POST", path, errorReply)
      const onOpenChange = vi.fn()
      const onOpenChest = vi.fn()
      const invalidateSpy = vi.spyOn(client, "invalidateQueries")
      render(
        <Harness
          offer={offer}
          onOpenChange={onOpenChange}
          onOpenChest={onOpenChest}
        />
      )

      const dialog = screen.getByRole("dialog")
      const confirm = within(dialog).getByRole("button", { name: /for \d/ })
      await user.click(confirm)

      const banner = await within(dialog).findByRole("alert")
      expect(banner).toHaveTextContent(title)
      expect(banner).toHaveTextContent(detail)
      expect(banner).not.toHaveTextContent("raw backend detail")
      expect(banner).not.toHaveTextContent("409")
      expect(dialog).toBeInTheDocument()
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(confirm).toBeEnabled()
      expect(http.stub.calls("POST", path)).toHaveLength(1)

      const chestButtons = within(banner).queryAllByRole("button", { name: "Open chest" })
      expect(chestButtons).toHaveLength(openChest ? 1 : 0)
      if (openChest) {
        await user.click(chestButtons[0])
        expect(onOpenChest).toHaveBeenCalledTimes(1)
        expect(onOpenChange).toHaveBeenCalledWith(false)
      } else {
        expect(within(dialog).queryByRole("button", { name: "Open chest" })).toBeNull()
      }
      expect(invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(keys)
    }
  )

  it("refetches every hub query when the connection drops (unknown outcome)", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/inventory/shelves", reply.networkError())
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    render(<Harness offer={shelfAt500()} />)

    await user.click(screen.getByRole("button", { name: "Unlock for 300" }))
    const banner = await screen.findByRole("alert")
    expect(banner).toHaveTextContent("The workshop is offline.")
    expect(banner).toHaveTextContent(
      "We refreshed your workshop to check what happened — try again once you're back online."
    )
    expect(screen.getByRole("dialog", { name: "Unlock Shelf 2?" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Unlock for 300" })
    ).toBeEnabled()
    expect(invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.profile,
      qk.inventory,
      qk.market,
      qk.mixers,
      qk.mixes,
      qk.robotEvents,
    ])
    expect(toastSpy).not.toHaveBeenCalled()
  })
})

describe("UpgradeDialog + useUpgradeOffer live wiring", () => {
  function LiveHarness({ target }: { target: UpgradeTarget }) {
    const [open, setOpen] = React.useState(true)
    const offer = useUpgradeOffer(target)
    return (
      <UpgradeDialog
        open={open && offer != null}
        offer={offer}
        onOpenChange={setOpen}
      />
    )
  }

  it("derives the offer from query data and reflects the server after invalidation", async () => {
    const user = userEvent.setup()
    // Hub queries only run for an authenticated session.
    useAuthStore.setState({ token: "test-token", userId: 7 })
    const before = makeSnapshot({ profile: { balance: 500 } })
    client.setQueryData(qk.profile, before.profile)
    client.setQueryData(qk.inventory, before.inventory)
    client.setQueryData(qk.market, before.market)
    client.setQueryData(qk.mixers, before.mixers)

    const after = makeSnapshot({
      inventory: {
        slots: makeSlots(20) as SlotItem[],
        slots_total: 20,
        balance: 200,
      },
      profile: { balance: 200 },
    })
    http.stub.on("POST", "/inventory/shelves", reply.json(makeBuyShelfResponse()))
    http.stub.on("GET", "/user/profile", reply.json(after.profile))
    http.stub.on("GET", "/inventory/export", reply.json(after.inventory))
    http.stub.on("GET", "/market/export", reply.json(after.market))
    http.stub.on("GET", "/mixers", reply.json(after.mixers))
    render(
      <QueryClientProvider client={client}>
        <LiveHarness target={{ kind: "shelf" }} />
      </QueryClientProvider>
    )

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(dialog.querySelector('[data-slot="upgrade-purse"]')).toHaveTextContent(
      /In your chest:.*500.*200.*after purchase\./
    )
    await user.click(within(dialog).getByRole("button", { name: "Unlock for 300" }))

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(toastSpy).toHaveBeenCalledWith({ title: "Shelf 2 unlocked!", type: "success" })
    await waitFor(() =>
      expect(http.stub.calls("GET", "/inventory/export").length).toBeGreaterThanOrEqual(1)
    )
    expect(client.getQueryData<InventoryExport>(qk.inventory)?.slots_total).toBe(20)
    expect(client.getQueryData<Profile>(qk.profile)?.balance).toBe(200)
    // Re-deriving from the refreshed server state offers the next shelf.
    expect(deriveUpgradeOffer(after, { kind: "shelf" })).toMatchObject({
      section: 3,
      cost: 600,
      status: "blocked",
      blocked: "insufficient-balance",
      shortfall: 400,
    })
  })

  it("does not let a loading or failed market query block a shelf upgrade", async () => {
    useAuthStore.setState({ token: "test-token", userId: 7 })
    const before = makeSnapshot({ profile: { balance: 500 } })
    // Only profile + inventory are cached; /market/export and /mixers fall
    // through to the stub's 404, so those queries have no data.
    client.setQueryData(qk.profile, before.profile)
    client.setQueryData(qk.inventory, before.inventory)
    render(
      <QueryClientProvider client={client}>
        <LiveHarness target={{ kind: "shelf" }} />
      </QueryClientProvider>
    )

    const dialog = screen.getByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(
      within(dialog).getByRole("button", { name: "Unlock for 300" })
    ).toBeEnabled()
    expect(dialog.querySelector('[data-slot="upgrade-purse"]')).toHaveTextContent(
      /In your chest:.*500.*200.*after purchase\./
    )
  })

  it("replaces a mixer-busy server error with the refreshed blocked state", async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ token: "test-token", userId: 7 })
    const before = makeSnapshot()
    client.setQueryData(qk.profile, before.profile)
    client.setQueryData(qk.inventory, before.inventory)
    client.setQueryData(qk.market, before.market)
    client.setQueryData(qk.mixers, before.mixers)

    const busyMixer = makeOwnedMixerState(1, {
      active_mix: {
        mix_id: 9,
        status: "mixing",
        ready_at: "2026-01-15T12:00:30Z",
        remaining_seconds: 12,
      },
    })
    const after = makeSnapshot({
      mixers: {
        mixers: [
          busyMixer,
          makeLockedMixerState(2),
          makeLockedMixerState(3),
          makeLockedMixerState(4),
        ],
      },
    })
    http.stub.on("POST", "/mixers/1/upgrade", reply.error(409, "mixer busy"))
    http.stub.on("GET", "/user/profile", reply.json(after.profile))
    http.stub.on("GET", "/inventory/export", reply.json(after.inventory))
    http.stub.on("GET", "/market/export", reply.json(after.market))
    http.stub.on("GET", "/mixers", reply.json(after.mixers))
    render(
      <QueryClientProvider client={client}>
        <LiveHarness target={{ kind: "mixerTier", mixerId: 1 }} />
      </QueryClientProvider>
    )

    const dialog = screen.getByRole("dialog", { name: "Upgrade to Rocky?" })
    await user.click(within(dialog).getByRole("button", { name: "Upgrade for 200" }))

    await waitFor(() => {
      const alerts = within(dialog).getAllByRole("alert")
      expect(alerts).toHaveLength(1)
      expect(alerts[0]).toHaveAttribute("data-upgrade-alert", "reason")
      expect(alerts[0]).toHaveTextContent("Finish or collect the current brew first.")
    })
    expect(dialog.querySelector('[data-slot="pixel-panel"]')).toHaveAttribute(
      "data-status",
      "blocked"
    )
    expect(
      within(dialog).getByRole("button", { name: "Upgrade for 200" })
    ).toBeDisabled()
    expect(http.stub.calls("GET", "/mixers").length).toBeGreaterThanOrEqual(1)
    expect(toastSpy).not.toHaveBeenCalled()
    useAuthStore.getState().logout()
  })
})
