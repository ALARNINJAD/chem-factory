import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix, MixerState } from "@/api/types"
import { resetClock } from "@/lib/clock"
import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMix,
  makeOwnedMixerState,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import { MixerCard } from "./MixerCard"
import { MixJobStatus } from "./MixJobStatus"
import type { MixJobStatusProps } from "./MixJobStatus"
import { LegacyMixStrip } from "./LegacyMixStrip"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const T0 = Date.parse("2026-01-15T12:00:00.000Z")
const iso = (ms: number) => new Date(ms).toISOString()

let http: InstalledFetchStub
let client: QueryClient

function deferred() {
  let resolve!: (value: StubReply) => void
  const promise = new Promise<StubReply>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function flush(advanceMs = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(advanceMs)
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 8; i++) await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    }
  })
}

function fixture(
  opts: {
    readyAtMs?: number
    remainingSeconds?: number
    status?: "mixing" | "ready"
    slot?: 1 | 2 | 3 | 4
    mix?: Partial<Mix>
  } = {}
): { mixer: MixerState; mix: Mix } {
  const readyAtMs = opts.readyAtMs ?? T0 + 5000
  const remainingSeconds = opts.remainingSeconds ?? 5
  const mixer = makeOwnedMixerState(opts.slot ?? 1, {
    mixer_id: 11,
    active_mix: makeActiveMix({
      mix_id: 501,
      status: opts.status ?? "mixing",
      ready_at: iso(readyAtMs),
      remaining_seconds: remainingSeconds,
    }),
  })
  const mix = makeMix({
    id: 501,
    mixer_id: 11,
    ready_at: iso(readyAtMs),
    remaining_seconds: remainingSeconds,
    duration_seconds: 30,
    amount: 2,
    material_name: "Sunlit Tonic",
    ...opts.mix,
  })
  return { mixer, mix }
}

function renderJob(props: MixJobStatusProps) {
  return render(
    <QueryClientProvider client={client}>
      <MixJobStatus {...props} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  toastSpy.mockReset()
  resetClock()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: 0, gcTime: Infinity },
    },
  })
  resetGameStore()
  useAuthStore.setState({ token: "test-token", userId: 7 })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  http.restore()
  client.clear()
  resetGameStore()
  resetClock()
  useAuthStore.setState({ token: null })
})

describe("MixJobStatus", () => {
  it("shows the brewing title, countdown, elapsed progress and tier meta while mixing", async () => {
    const { mixer, mix } = fixture({
      readyAtMs: T0 + 5000,
      remainingSeconds: 5,
    })
    renderJob({ mixer, mix })

    expect(
      screen.getByRole("region", { name: "Mixer 1 brew status" })
    ).toHaveAttribute("data-state", "mixing")
    expect(
      document.querySelector('[data-slot="mix-job-shimmer"]')
    ).toBeNull()
    expect(
      screen.getByRole("heading", { name: "Brewing Sunlit Tonic" })
    ).toBeInTheDocument()
    expect(screen.getByText("Mixing")).toBeInTheDocument()
    expect(screen.getByText("00:05")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Woody · ×1.00 speed · Batch ×2 · Glowing Dust + Fizzy Tonic"
      )
    ).toBeInTheDocument()
    // 30 s brew with 5 s left → 25/30 elapsed.
    expect(
      screen.getByRole("progressbar", { name: "Brew progress" })
    ).toHaveAttribute("aria-valuenow", "83")

    await flush(2000)
    expect(screen.getByText("00:03")).toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: "Brew progress" })
    ).toHaveAttribute("aria-valuenow", "90")
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
  })

  it("shows Finishing… + Checking… at the crossing, then Ready! with the built-in ReadyResult", async () => {
    const pending = deferred()
    http.stub.on("POST", "/mixer/check", () => pending.promise)
    const { mixer, mix } = fixture({
      readyAtMs: T0 + 2000,
      remainingSeconds: 2,
    })
    renderJob({ mixer, mix })

    await flush(2000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(
      screen.getByRole("heading", { name: "Finishing…" })
    ).toBeInTheDocument()
    expect(screen.getByText("Checking…")).toBeInTheDocument()
    expect(screen.queryByText("00:02")).not.toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: "Brew progress" })
    ).toHaveAttribute("aria-valuenow", "100")
    expect(
      screen.queryByRole("heading", { name: "Ready!" })
    ).not.toBeInTheDocument()

    pending.resolve(
      reply.json(
        makeMix({
          id: 501,
          mixer_id: 11,
          remaining_seconds: 0,
          ready_at: iso(T0 + 2000),
          material_name: "Sunlit Tonic",
          amount: 2,
        })
      )
    )
    await flush(0)
    expect(screen.getByRole("heading", { name: "Ready!" })).toBeInTheDocument()
    expect(
      screen.getByText("Your brew is ready to collect.")
    ).toBeInTheDocument()
    const shimmer = document.querySelector(
      '[data-slot="mix-job-ready"] [data-slot="mix-job-shimmer"]'
    )
    expect(shimmer).toHaveAttribute("aria-hidden", "true")
    expect(shimmer).toHaveClass("animate-cf-shimmer")
    const result = screen.getByRole("region", { name: "Ready: Sunlit Tonic" })
    expect(within(result).getByText("×2")).toBeInTheDocument()
    expect(
      within(result).getByRole("button", { name: "Pick up Sunlit Tonic" })
    ).toBeEnabled()
  })

  it("keeps Finishing… with a Retry button when the check fails, and recovers on retry", async () => {
    http.stub.on("POST", "/mixer/check", [
      reply.networkError(),
      reply.json(
        makeMix({
          id: 501,
          mixer_id: 11,
          remaining_seconds: 0,
          ready_at: iso(T0 + 2000),
        })
      ),
    ])
    const { mixer, mix } = fixture({
      readyAtMs: T0 + 2000,
      remainingSeconds: 2,
    })
    renderJob({ mixer, mix })

    await flush(2000)
    expect(
      screen.getByRole("heading", { name: "Finishing…" })
    ).toBeInTheDocument()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("We couldn’t confirm your brew yet.")
    expect(
      screen.queryByRole("heading", { name: "Ready!" })
    ).not.toBeInTheDocument()
    await flush(3000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }))
    await flush(0)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(screen.getByRole("heading", { name: "Ready!" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("uses mystery copy while an unnamed brew is mixing and ReadyResult for the unnamed ready card", async () => {
    const unnamedMixing = fixture({
      readyAtMs: T0 + 3000,
      remainingSeconds: 3,
      mix: {
        is_new: true,
        material_id: 0,
        material_name: "",
        material_type: "",
        material_logo: null,
      },
    })
    const view = renderJob(unnamedMixing)
    expect(
      screen.getByRole("heading", { name: "Brewing mystery brew" })
    ).toBeInTheDocument()
    expect(screen.getByText("00:03")).toBeInTheDocument()
    expect(screen.queryByText(/Sunlit Tonic/)).not.toBeInTheDocument()
    view.unmount()

    const ready = fixture({
      status: "ready",
      remainingSeconds: 0,
      slot: 2,
      mix: {
        is_new: true,
        material_id: 0,
        material_name: "",
        material_type: "",
        material_logo: null,
      },
    })
    renderJob(ready)
    expect(screen.getByRole("heading", { name: "Ready!" })).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "A new material!" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Name & pick up" }))
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 501,
      mode: "pick",
      invoker: "mixer-2",
    })
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
  })

  it("resolves the mix from the mixes cache when omitted and shows a fallback while details are missing", async () => {
    const { mixer, mix } = fixture({ status: "ready", remainingSeconds: 0 })
    client.setQueryData(qk.mixers, { mixers: [mixer] })
    renderJob({ mixer })
    expect(
      screen.getByText("Your brew is ready to collect.")
    ).toBeInTheDocument()
    expect(screen.getByText("Loading the result details…")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Pick up/ })
    ).not.toBeInTheDocument()

    await act(async () => {
      client.setQueryData(qk.mixes, { mixes: [mix] })
    })
    expect(
      screen.getByRole("region", { name: "Ready: Sunlit Tonic" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    ).toBeEnabled()
  })

  it("renders null for idle/locked mixers and lets readySlot/children replace ReadyResult", () => {
    const idle = renderJob({
      mixer: makeOwnedMixerState(1, { active_mix: null }),
    })
    expect(idle.container).toBeEmptyDOMElement()
    idle.unmount()
    const locked = renderJob({ mixer: makeLockedMixerState(2) })
    expect(locked.container).toBeEmptyDOMElement()
    locked.unmount()

    const { mixer, mix } = fixture({ status: "ready", remainingSeconds: 0 })
    const custom = renderJob({
      mixer,
      mix,
      readySlot: <div data-testid="ready-slot">Custom ready</div>,
      children: <div data-testid="children-ignored">Children</div>,
    })
    expect(screen.getByTestId("ready-slot")).toHaveTextContent("Custom ready")
    expect(screen.queryByTestId("children-ignored")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Pick up/ })
    ).not.toBeInTheDocument()
    custom.unmount()

    renderJob({
      mixer,
      mix,
      children: <div data-testid="children-ready">Children ready</div>,
    })
    expect(screen.getByTestId("children-ready")).toBeInTheDocument()
  })

  it("plugs into MixerCard's renderJob/renderLegacy extension points", async () => {
    const { mixer, mix } = fixture({
      readyAtMs: T0 + 6000,
      remainingSeconds: 6,
    })
    const legacy = makeMix({
      id: 902,
      mixer_id: null,
      material_name: "Old Brew",
      remaining_seconds: 0,
    })
    http.stub.on(
      "GET",
      "/mixers",
      reply.json({
        mixers: [
          mixer,
          makeLockedMixerState(2),
          makeLockedMixerState(3),
          makeLockedMixerState(4),
        ],
      })
    )
    http.stub.on("GET", "/mixer", reply.json({ mixes: [mix, legacy] }))
    http.stub.on(
      "GET",
      "/inventory/export",
      reply.json(makeInventoryExport({ slots: makeSlots() }))
    )
    resetGameStore()
    useGameStore
      .getState()
      .openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })

    render(
      <QueryClientProvider client={client}>
        <MixerCard
          renderJob={(row) => (
            <MixJobStatus
              mixer={row}
              mix={row.active_mix?.mix_id === 501 ? mix : undefined}
            />
          )}
          renderLegacy={() => <LegacyMixStrip mixes={[legacy]} />}
        />
      </QueryClientProvider>
    )

    await flush(0)
    await flush(0)
    expect(
      screen.getByRole("heading", { name: "Brewing Sunlit Tonic" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start mix" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Legacy brews" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Pick up Old Brew" })
    ).toBeEnabled()
    expect(screen.queryByTestId("job-slot")).not.toBeInTheDocument()
  })
})
