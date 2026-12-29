import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix } from "@/api/types"
import { clearDiscoveries, readDiscoveries } from "@/lib/discoveries"
import { defaultPattern, serializeLogoDraft } from "@/lib/logo"
import { qk } from "@/queries/keys"
import { makeMix, makePickResponse, makeUnnamedMix } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { NamingDialog } from "./NamingDialog"
import type { NamingDialogProps, NamingSuccess } from "./NamingDialog"
import type { NamingMode } from "./namingForm"

const { toastMock } = vi.hoisted(() => ({ toastMock: vi.fn() }))

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock, dismiss: vi.fn() }),
}))

let http: InstalledFetchStub

beforeEach(() => {
  toastMock.mockReset()
  clearDiscoveries()
  http = installFetchStub()
})

afterEach(() => {
  http.restore()
})

const UNNAMED: Mix = makeUnnamedMix({ id: 501, amount: 2, mixer_id: 1 })
const NAMED_RESPONSE: Mix = makeMix({
  id: 501,
  material_id: 201,
  material_name: "Glowmoss Tonic",
  material_type: "gas",
  material_logo: serializeLogoDraft(defaultPattern("mix-501")),
  amount: 2,
  favorite: true,
  is_new: false,
})

interface RenderOptions {
  mix?: Mix
  mode?: NamingMode
  onNamed?: (mix: Mix) => void
  onSuccess?: (result: NamingSuccess) => void
  onOpenMarket?: () => void
  onUnlockShelf?: () => void
}

function renderDialog(options: RenderOptions = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 0 }, mutations: { retry: 0 } },
  })
  const onOpenChange = vi.fn()
  const props: NamingDialogProps = {
    open: true,
    onOpenChange,
    mix: options.mix ?? UNNAMED,
    mode: options.mode,
    onNamed: options.onNamed,
    onSuccess: options.onSuccess,
    onOpenMarket: options.onOpenMarket,
    onUnlockShelf: options.onUnlockShelf,
  }
  render(
    <QueryClientProvider client={client}>
      <NamingDialog {...props} />
    </QueryClientProvider>
  )
  return { client, onOpenChange }
}

function nameInput(): HTMLInputElement {
  return screen.getByLabelText("Name")
}

function previewContainer(): Element {
  return screen
    .getByRole("img", { name: "Live preview of your discovery" })
    .closest('[data-slot="container-preview"]')!
}

function requestOrder(): string[] {
  return http.stub.requests.map((request) => `${request.method} ${request.path}`)
}

describe("NamingDialog form", () => {
  it("renders cozy defaults: Name focused, suggested price 100, brew time 30, Liquid, logo grid and star", async () => {
    const user = userEvent.setup()
    renderDialog()
    expect(screen.getByRole("heading", { name: "Name your discovery" })).toBeInTheDocument()
    expect(screen.getByText("You made something new! Give it a name and a face.")).toBeInTheDocument()

    const name = nameInput()
    expect(name).toHaveValue("")
    expect(name).toHaveAttribute("maxlength", "50")
    expect(name).toHaveAttribute("placeholder", "e.g., Glowmoss Tonic")
    await waitFor(() => expect(name).toHaveFocus())

    expect(screen.getByLabelText("Price (coins)")).toHaveValue("100")
    expect(
      screen.getByText("Suggested 100 coins · up to 120 coins for this recipe.")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Brew time (seconds)")).toHaveValue("30")
    expect(screen.getByText("How long future batches take. This brew is already ready.")).toBeInTheDocument()
    expect(screen.getByText("Paint a 10 × 10 label.")).toBeInTheDocument()
    expect(screen.getByText("Pin to the top of your shelves and discoveries.")).toBeInTheDocument()

    const liquid = screen.getByRole("radio", { name: "Liquid" })
    const solid = screen.getByRole("radio", { name: "Solid" })
    expect(liquid).toHaveAttribute("aria-checked", "true")
    expect(liquid).toHaveAttribute("tabindex", "0")
    expect(solid).toHaveAttribute("aria-checked", "false")
    expect(solid).toHaveAttribute("tabindex", "-1")
    expect(previewContainer()).toHaveAttribute("data-container", "liquid")

    await user.click(solid)
    expect(solid).toHaveAttribute("aria-checked", "true")
    expect(previewContainer()).toHaveAttribute("data-container", "solid")
    await user.keyboard("{ArrowRight}")
    const gas = screen.getByRole("radio", { name: "Gas" })
    expect(gas).toHaveAttribute("aria-checked", "true")
    expect(gas).toHaveFocus()
    expect(previewContainer()).toHaveAttribute("data-container", "gas")
    await user.keyboard("{ArrowLeft}")
    expect(solid).toHaveAttribute("aria-checked", "true")

    await user.click(screen.getByRole("button", { name: "Increase price" }))
    expect(screen.getByLabelText("Price (coins)")).toHaveValue("101")
    await user.click(screen.getByRole("button", { name: "Decrease price" }))
    expect(screen.getByLabelText("Price (coins)")).toHaveValue("100")

    const grid = screen.getByRole("grid", { name: "Logo, 10 rows by 10 columns" })
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(100)
    expect(screen.getByRole("button", { name: "Add to favorites" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Save & pick up" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save name only" })).toBeInTheDocument()

  })

  it("shows the name counter from 40 characters", () => {
    renderDialog()
    const name = nameInput()
    fireEvent.change(name, { target: { value: "a".repeat(39) } })
    expect(screen.queryByText("39/50")).not.toBeInTheDocument()
    fireEvent.change(name, { target: { value: "a".repeat(40) } })
    expect(screen.getByText("40/50")).toBeInTheDocument()
    fireEvent.change(name, { target: { value: "a".repeat(50) } })
    expect(screen.getByText("50/50")).toBeInTheDocument()
  })

  it("validates client-side, focuses the first invalid field and sends nothing", async () => {
    const user = userEvent.setup()
    renderDialog()
    await waitFor(() => expect(nameInput()).toHaveFocus())
    const submit = screen.getByRole("button", { name: "Save & pick up" })

    await user.click(submit)
    expect(screen.getByText("Give your discovery a name first.")).toBeInTheDocument()
    expect(nameInput()).toHaveAttribute("aria-invalid", "true")
    expect(nameInput()).toHaveFocus()

    await user.type(nameInput(), "   ")
    await user.click(submit)
    expect(screen.getByText("Give your discovery a name first.")).toBeInTheDocument()

    await user.clear(nameInput())
    await user.type(nameInput(), "Glowmoss")
    const price = screen.getByLabelText("Price (coins)")
    const mixTime = screen.getByLabelText("Brew time (seconds)")
    await user.clear(price)
    await user.type(price, "121")
    await user.clear(mixTime)
    await user.type(mixTime, "0")
    await user.click(submit)
    expect(screen.getByText("Price must be between 1 and 120 coins.")).toBeInTheDocument()
    expect(screen.getByText("Brew time must be 1 to 3,600 seconds.")).toBeInTheDocument()
    expect(price).toHaveFocus()
    expect(screen.queryByText("Give your discovery a name first.")).not.toBeInTheDocument()

    // Price 0 is not valid for a new material; the recipe max (120) is.
    await user.clear(price)
    await user.type(price, "0")
    await user.click(submit)
    expect(screen.getByText("Price must be between 1 and 120 coins.")).toBeInTheDocument()
    expect(price).toHaveFocus()

    await user.clear(price)
    await user.type(price, "120")
    await user.click(submit)
    expect(mixTime).toHaveFocus()
    expect(screen.queryByText("Price must be between 1 and 120 coins.")).not.toBeInTheDocument()
    expect(screen.getByText("Brew time must be 1 to 3,600 seconds.")).toBeInTheDocument()

    await user.clear(mixTime)
    await user.type(mixTime, "3601")
    await user.click(submit)
    expect(mixTime).toHaveFocus()
    expect(http.stub.requests).toHaveLength(0)

    // With a valid mix time and the max price, the form submits price 120.
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    http.stub.on("PATCH", "/mixer", reply.json(makePickResponse()))
    await user.clear(mixTime)
    await user.type(mixTime, "30")
    await user.click(submit)
    await waitFor(() => expect(http.stub.calls("PATCH", "/mixer/new")).toHaveLength(1))
    expect(http.stub.calls("PATCH", "/mixer/new")[0].json).toMatchObject({ price: 120 })
  })

  it("falls back to price 25 and a 1,000,000 cap when the mix has no naming bounds", async () => {
    const user = userEvent.setup()
    const unbounded = makeUnnamedMix({
      id: 502,
      suggested_price: undefined,
      max_price: undefined,
    })
    renderDialog({ mix: unbounded })
    const price = screen.getByLabelText("Price (coins)")
    expect(price).toHaveValue("25")
    expect(screen.getByText("Up to 1,000,000 coins for this recipe.")).toBeInTheDocument()
    expect(price).toHaveAccessibleDescription("Up to 1,000,000 coins for this recipe.")

    await user.type(nameInput(), "Glowmoss")
    await user.clear(price)
    await user.type(price, "0")
    await user.click(screen.getByRole("button", { name: "Save name only" }))
    expect(screen.getByText("Price must be between 1 and 1,000,000 coins.")).toBeInTheDocument()
    expect(price).toHaveFocus()
    expect(http.stub.requests).toHaveLength(0)

    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    await user.clear(price)
    await user.type(price, "1000000")
    await user.click(screen.getByRole("button", { name: "Save name only" }))
    await waitFor(() => expect(http.stub.calls("PATCH", "/mixer/new")).toHaveLength(1))
    expect(http.stub.calls("PATCH", "/mixer/new")[0].json).toMatchObject({ price: 1_000_000 })
  })
})

describe("NamingDialog submit flows", () => {
  it("Save & pick up names first, then picks using the returned id, with all fields explicit", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    http.stub.on("PATCH", "/mixer", reply.json(makePickResponse()))
    const { onOpenChange } = renderDialog({ onNamed, onSuccess })

    await user.type(nameInput(), "Glowmoss Tonic")
    const price = screen.getByLabelText("Price (coins)")
    await user.clear(price)
    await user.type(price, "40")
    const mixTime = screen.getByLabelText("Brew time (seconds)")
    await user.clear(mixTime)
    await user.type(mixTime, "45")
    await user.click(screen.getByRole("radio", { name: "Gas" }))
    await user.click(screen.getByRole("button", { name: "Add to favorites" }))
    expect(screen.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute("aria-pressed", "true")

    // Erase one cell so the serialized logo differs from the seeded pattern.
    const grid = screen.getByRole("grid", { name: "Logo, 10 rows by 10 columns" })
    const cells = within(grid).getAllByRole("gridcell")
    await user.click(screen.getByRole("button", { name: "Eraser" }))
    fireEvent.pointerDown(cells[0], { pointerId: 1, pointerType: "mouse", button: 0 })
    fireEvent.pointerUp(grid, { pointerId: 1, pointerType: "mouse" })
    expect(cells[0]).toHaveAttribute("data-cell", "empty")

    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer/new", "PATCH /mixer"])
    expect(http.stub.calls("PATCH", "/mixer/new")[0].json).toEqual({
      id: 501,
      name: "Glowmoss Tonic",
      price: 40,
      mix_time: 45,
      type: "gas",
      logo: serializeLogoDraft(defaultPattern("mix-501").map((row, r) => (r === 0 ? [null, ...row.slice(1)] : row))),
      favorite: true,
    })
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 501 })
    expect(onNamed).toHaveBeenCalledTimes(1)
    expect(onNamed).toHaveBeenCalledWith(NAMED_RESPONSE)
    expect(onSuccess).toHaveBeenCalledWith({ mix: NAMED_RESPONSE, picked: true, flow: "pick" })
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Named ‘Glowmoss Tonic’!",
        description: "Picked up 2 × Glowmoss Tonic.",
        type: "success",
      })
    )
    expect(readDiscoveries().some((entry) => entry.materialId === 201)).toBe(true)
  })

  it("Save name only sends the name as typed, never picks, and closes", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    const named = makeMix({ id: 501, material_name: "  Glowmoss Tonic  ", is_new: false })
    http.stub.on("PATCH", "/mixer/new", reply.json(named))
    const { onOpenChange } = renderDialog({ onNamed, onSuccess })

    await user.type(nameInput(), "  Glowmoss Tonic  ")
    await user.click(screen.getByRole("button", { name: "Save name only" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer/new"])
    expect(http.stub.calls("PATCH", "/mixer/new")[0].json).toMatchObject({
      id: 501,
      name: "  Glowmoss Tonic  ",
      price: 100,
      mix_time: 30,
      type: "liquid",
      favorite: false,
    })
    expect(onNamed).toHaveBeenCalledWith(named)
    expect(onSuccess).toHaveBeenCalledWith({ mix: named, picked: false, flow: "pick" })
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Named ‘  Glowmoss Tonic  ’!", type: "success" })
    )
  })

  it("mode nameOnly saves the name only with the 'Save name' primary and room copy", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    const { onOpenChange } = renderDialog({ mode: "nameOnly", onNamed, onSuccess })

    expect(screen.getByRole("button", { name: "Save name" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save & pick up" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save name only" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument()

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save name" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer/new"])
    expect(onNamed).toHaveBeenCalledWith(NAMED_RESPONSE)
    expect(onSuccess).toHaveBeenCalledWith({ mix: NAMED_RESPONSE, picked: false, flow: "nameOnly" })
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Named ‘Glowmoss Tonic’.",
        description: "Pick it up when you have room.",
        type: "success",
      })
    )
  })

  it("locks every control while saving and while picking, and ignores duplicate submits", async () => {
    const user = userEvent.setup()
    let releaseName!: () => void
    let releasePick!: () => void
    const nameGate = new Promise<void>((resolve) => {
      releaseName = resolve
    })
    const pickGate = new Promise<void>((resolve) => {
      releasePick = resolve
    })
    http.stub.on("PATCH", "/mixer/new", async () => {
      await nameGate
      return reply.json(NAMED_RESPONSE)
    })
    http.stub.on("PATCH", "/mixer", async () => {
      await pickGate
      return reply.json(makePickResponse())
    })
    const onSuccess = vi.fn()
    const { onOpenChange } = renderDialog({ onSuccess })

    await user.type(nameInput(), "Glowmoss Tonic")
    const form = nameInput().closest("form")!
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    const saving = await screen.findByRole("button", { name: "Saving…" })
    expect(saving).toBeDisabled()
    expect(screen.getByRole("button", { name: "Save name only" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    expect(nameInput()).toBeDisabled()
    expect(screen.getByRole("grid")).toHaveAttribute("tabindex", "-1")

    // Belt and braces: a direct submit + Esc while pending are ignored.
    fireEvent.submit(form)
    await user.keyboard("{Escape}")
    expect(http.stub.calls("PATCH", "/mixer/new")).toHaveLength(1)
    expect(onOpenChange).not.toHaveBeenCalled()

    await act(async () => {
      releaseName()
    })
    const picking = await screen.findByRole("button", { name: "Picking up…" })
    expect(picking).toBeDisabled()
    expect(screen.getByRole("button", { name: "Save name only" })).toBeDisabled()
    expect(nameInput()).toBeDisabled()
    expect(http.stub.calls("PATCH", "/mixer/new")).toHaveLength(1)

    await act(async () => {
      releasePick()
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onSuccess).toHaveBeenCalledWith({ mix: NAMED_RESPONSE, picked: true, flow: "pick" })
  })
})

describe("NamingDialog Named! card after a failed pick", () => {
  it("keeps the name on 409 inventory full and lets the player retry the pick", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    http.stub.on("PATCH", "/mixer", [
      reply.error(409, "inventory full", "not enough space in inventory slots"),
      reply.json(makePickResponse()),
    ])
    const onOpenMarket = vi.fn()
    const { onOpenChange } = renderDialog({ onNamed, onSuccess, onOpenMarket })

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Named!" })).toBeInTheDocument())
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument()
    expect(
      screen.getByText("Glowmoss Tonic is saved. Your shelves are full — pick it up when you have room.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try pick up again" })).toHaveFocus()
    expect(screen.getByRole("button", { name: "Done for now" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open market" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Unlock shelf" })).not.toBeInTheDocument()
    expect(onNamed).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Try pick up again" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(2)
    expect(http.stub.calls("PATCH", "/mixer/new")).toHaveLength(1)
    expect(onSuccess).toHaveBeenCalledWith({ mix: NAMED_RESPONSE, picked: true, flow: "pick" })
    expect(onNamed).toHaveBeenCalledTimes(1)
    expect(toastMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Picked up 2 × Glowmoss Tonic.", type: "success" })
    )
  })

  it("offers Open market, Unlock shelf and Done for now on the Named! card", async () => {
    const user = userEvent.setup()
    const onOpenMarket = vi.fn()
    const onUnlockShelf = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    http.stub.on("PATCH", "/mixer", reply.error(409, "inventory full"))
    const { onOpenChange } = renderDialog({ onOpenMarket, onUnlockShelf })

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))
    await screen.findByRole("heading", { name: "Named!" })

    await user.click(screen.getByRole("button", { name: "Open market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Unlock shelf" }))
    expect(onUnlockShelf).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Done for now" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("shows the Named! card with offline copy when the pick fails on the network", async () => {
    const user = userEvent.setup()
    http.stub.on("PATCH", "/mixer/new", reply.json(NAMED_RESPONSE))
    http.stub.on("PATCH", "/mixer", reply.networkError())
    renderDialog()

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await screen.findByRole("heading", { name: "Named!" })
    expect(
      screen.getByText("Glowmoss Tonic is saved. The workshop is offline — try pick up again when you reconnect.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try pick up again" })).toBeInTheDocument()
  })
})

describe("NamingDialog server errors keep the form", () => {
  it("shows 409 name taken under Name, focuses it, keeps fields and lets the player retry", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    http.stub.on("PATCH", "/mixer/new", [
      reply.error(409, "material name already taken", "a material with this name already exists"),
      reply.json(NAMED_RESPONSE),
    ])
    http.stub.on("PATCH", "/mixer", reply.json(makePickResponse()))
    const { onOpenChange } = renderDialog({ onNamed, onSuccess })

    const name = nameInput()
    await user.type(name, "Glowmoss Tonic")
    const price = screen.getByLabelText("Price (coins)")
    await user.clear(price)
    await user.type(price, "40")
    await user.click(screen.getByRole("radio", { name: "Solid" }))
    await user.click(screen.getByRole("button", { name: "Add to favorites" }))
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    const message = "Another alchemist already used that name. Try a different one."
    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument())
    await waitFor(() => expect(name).toHaveFocus())
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveValue("Glowmoss Tonic")
    expect(price).toHaveValue("40")
    expect(screen.getByRole("radio", { name: "Solid" })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute("aria-pressed", "true")
    expect(requestOrder()).toEqual(["PATCH /mixer/new"])
    expect(onNamed).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    // Editing the name clears the error; the retry succeeds.
    await user.type(name, "!")
    expect(screen.queryByText(message)).not.toBeInTheDocument()
    expect(name).not.toHaveAttribute("aria-invalid")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer/new", "PATCH /mixer/new", "PATCH /mixer"])
    expect(http.stub.calls("PATCH", "/mixer/new")[1].json).toMatchObject({
      name: "Glowmoss Tonic!",
      price: 40,
      type: "solid",
      favorite: true,
    })
    expect(onNamed).toHaveBeenCalledWith(NAMED_RESPONSE)
    expect(onSuccess).toHaveBeenCalledWith({ mix: NAMED_RESPONSE, picked: true, flow: "pick" })
  })

  it("maps 400 field errors, 400 body errors and offline failures inline without losing values", async () => {
    const user = userEvent.setup()
    http.stub.on("PATCH", "/mixer/new", [
      reply.error(400, "invalid material price", "material price is not valid"),
      reply.error(400, "invalid request body", "request body is missing or malformed"),
      reply.networkError(),
      reply.json(NAMED_RESPONSE),
    ])
    http.stub.on("PATCH", "/mixer", reply.json(makePickResponse()))
    const onNamed = vi.fn()
    const { onOpenChange } = renderDialog({ onNamed })

    const name = nameInput()
    const price = screen.getByLabelText("Price (coins)")
    await user.type(name, "Glowmoss Tonic")
    await user.clear(price)
    await user.type(price, "31")
    const submit = screen.getByRole("button", { name: "Save & pick up" })

    await user.click(submit)
    await waitFor(() => expect(screen.getByText("Price must be between 1 and 1,000,000 coins.")).toBeInTheDocument())
    await waitFor(() => expect(price).toHaveFocus())
    expect(price).toHaveAttribute("aria-invalid", "true")
    expect(price).toHaveValue("31")
    expect(name).toHaveValue("Glowmoss Tonic")

    // Editing the field clears its error; the next failure is a body-level banner.
    await user.clear(price)
    await user.type(price, "30")
    expect(screen.queryByText("Price must be between 1 and 1,000,000 coins.")).not.toBeInTheDocument()
    await user.click(submit)
    await waitFor(() =>
      expect(screen.getByText("Some details need another look. Check the form and try again.")).toBeInTheDocument()
    )
    expect(name).toHaveValue("Glowmoss Tonic")
    expect(price).toHaveValue("30")

    await user.click(submit)
    await waitFor(() =>
      expect(screen.getByText("The workshop is offline. Your name is still here — try again.")).toBeInTheDocument()
    )
    expect(name).toHaveValue("Glowmoss Tonic")
    expect(price).toHaveValue("30")
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onNamed).not.toHaveBeenCalled()

    await user.click(submit)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onNamed).toHaveBeenCalledWith(NAMED_RESPONSE)
    expect(http.stub.calls("PATCH", "/mixer/new").map((call) => (call.json as { price: number }).price)).toEqual([
      31, 30, 30, 30,
    ])
  })

  it("switches to the pick-only Already named state on 409 mix already named", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.error(409, "mix already named", "this mix has already been named"))
    http.stub.on("PATCH", "/mixer", reply.json(makePickResponse()))
    const { client, onOpenChange } = renderDialog({ onNamed, onSuccess })
    const invalidate = vi.spyOn(client, "invalidateQueries")

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Already named" })).toBeInTheDocument())
    expect(screen.getByText("This brew already has a name.")).toBeInTheDocument()
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument()
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([qk.mixes, qk.mixers])
    expect(onNamed).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Pick up your brew" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer/new", "PATCH /mixer"])
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 501 })
    expect(onSuccess).toHaveBeenCalledWith({ mix: UNNAMED, picked: true, flow: "already-named" })
  })

  it("refreshes everything, closes and toasts for 404 mix not found", async () => {
    const user = userEvent.setup()
    const onNamed = vi.fn()
    http.stub.on("PATCH", "/mixer/new", reply.error(404, "mix not found", "mix not found"))
    const { client, onOpenChange } = renderDialog({ onNamed })
    const invalidate = vi.spyOn(client, "invalidateQueries")

    await user.type(nameInput(), "Glowmoss Tonic")
    await user.click(screen.getByRole("button", { name: "Save & pick up" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toastMock).toHaveBeenCalledWith({ title: "This brew isn’t on the stove anymore.", type: "error" })
    expect(onNamed).not.toHaveBeenCalled()
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixes,
      qk.mixers,
      qk.inventory,
      qk.profile,
    ])
  })
})

describe("NamingDialog discard guard", () => {
  it("closes an untouched form immediately on Close", async () => {
    const user = userEvent.setup()
    const { onOpenChange } = renderDialog()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("closes an untouched form immediately on Esc", async () => {
    const user = userEvent.setup()
    const { onOpenChange } = renderDialog()
    await waitFor(() => expect(nameInput()).toHaveFocus())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("asks before discarding edits: Keep editing restores focus, Discard closes without saving", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <NamingDialog open onOpenChange={onOpenChange} mix={UNNAMED} />
      </QueryClientProvider>
    )

    await user.type(nameInput(), "Glow")
    await user.click(screen.getByRole("button", { name: "Close" }))

    const confirm = await screen.findByRole("alertdialog", { name: "Discard this name?" })
    expect(within(confirm).getByText("Your changes to this discovery will be lost.")).toBeInTheDocument()
    const keepEditing = within(confirm).getByRole("button", { name: "Keep editing" })
    await waitFor(() => expect(keepEditing).toHaveFocus())
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(keepEditing)
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toHaveFocus())
    expect(nameInput()).toHaveValue("Glow")

    // Esc on a dirty form opens the same confirm; Esc again means "Keep editing".
    await user.keyboard("{Escape}")
    await screen.findByRole("alertdialog", { name: "Discard this name?" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(nameInput()).toHaveValue("Glow")

    // A logo-only edit counts as dirty too.
    const grid = screen.getByRole("grid", { name: "Logo, 10 rows by 10 columns" })
    fireEvent.pointerDown(within(grid).getAllByRole("gridcell")[0], { pointerId: 1, pointerType: "mouse", button: 0 })
    fireEvent.pointerUp(grid, { pointerId: 1, pointerType: "mouse" })

    await user.click(screen.getByRole("button", { name: "Close" }))
    const secondConfirm = await screen.findByRole("alertdialog", { name: "Discard this name?" })
    await user.click(within(secondConfirm).getByRole("button", { name: "Discard" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(http.stub.requests).toHaveLength(0)
  })
})

describe("NamingDialog already-named mixes (pick-only)", () => {
  it("shows Already named with Pick up only; 409 inventory full reveals Open market / Unlock shelf", async () => {
    const user = userEvent.setup()
    const named = makeMix({ id: 777, material_name: "Sunlit Tonic", amount: 3, is_new: false })
    http.stub.on("PATCH", "/mixer", [
      reply.error(409, "inventory full", "not enough space in inventory slots"),
      reply.json(makePickResponse()),
    ])
    const onNamed = vi.fn()
    const onSuccess = vi.fn()
    const onOpenMarket = vi.fn()
    const onUnlockShelf = vi.fn()
    const { onOpenChange } = renderDialog({
      mix: named,
      onNamed,
      onSuccess,
      onOpenMarket,
      onUnlockShelf,
    })

    expect(screen.getByRole("heading", { name: "Already named" })).toBeInTheDocument()
    expect(screen.getByText("This brew already has a name.")).toBeInTheDocument()
    expect(screen.getByText("Sunlit Tonic")).toBeInTheDocument()
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument()
    expect(screen.queryByRole("grid")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Open market" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Unlock shelf" })).not.toBeInTheDocument()

    const pick = screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    await waitFor(() => expect(pick).toHaveFocus())
    await user.click(pick)

    await waitFor(() => expect(screen.getByText("Your shelves are full", { selector: "*" })).toBeInTheDocument())
    expect(screen.getByText("Your shelves are full — sell something or unlock a shelf.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open market" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Unlock shelf" })).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Pick up Sunlit Tonic" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(requestOrder()).toEqual(["PATCH /mixer", "PATCH /mixer"])
    expect(http.stub.calls("PATCH", "/mixer").every((call) => (call.json as { id: number }).id === 777)).toBe(true)
    expect(onNamed).not.toHaveBeenCalled()
    expect(onSuccess).toHaveBeenCalledWith({ mix: named, picked: true, flow: "already-named" })
    expect(toastMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Picked up 3 × Sunlit Tonic.", type: "success" })
    )
  })
})
