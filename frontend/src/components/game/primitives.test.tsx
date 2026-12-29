import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { AlertBanner } from "@/components/game/AlertBanner"
import {
  CoinAmount,
  resetCoinDeltaClaims,
} from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { WoodTitleBar } from "@/components/game/WoodTitleBar"

describe("PixelPanel", () => {
  it("renders children on a rounded parchment frame with soft elevation", () => {
    const { container } = render(
      <PixelPanel data-testid="panel">
        <p>Panel body</p>
      </PixelPanel>
    )

    const panel = screen.getByTestId("panel")
    expect(panel).toHaveAttribute("data-slot", "pixel-panel")
    expect(panel).toHaveAttribute("data-tone", "parchment")
    expect(screen.getByText("Panel body")).toBeInTheDocument()

    const shadow = container.querySelector('[data-slot="pixel-panel-shadow"]')
    expect(shadow).toHaveAttribute("aria-hidden", "true")
    expect(shadow).toHaveClass("pixel-notch", "bg-cf-shadow")

    const frame = container.querySelector('[data-slot="pixel-panel-frame"]')
    expect(frame).toHaveClass("pixel-notch", "bg-cf-frame/25", "p-0.5")
  })

  it("renders an optional wood title bar with heading, icon and right slot", () => {
    render(
      <PixelPanel
        title="Inventory"
        titleAs="h3"
        titleIcon={<span data-testid="title-icon">i</span>}
        titleRight={<button type="button">Close</button>}
      >
        Body
      </PixelPanel>
    )

    const heading = screen.getByRole("heading", { level: 3, name: "Inventory" })
    expect(heading).toHaveClass("font-display", "text-xs", "text-cf-parchment")
    expect(screen.getByTestId("title-icon").parentElement).toHaveAttribute(
      "data-icon",
      "inline-start"
    )
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
  })

  it("supports the wood tone and custom body padding", () => {
    const { container } = render(
      <PixelPanel tone="wood" bodyClassName="p-0" className="w-64">
        Balance
      </PixelPanel>
    )

    const panel = container.querySelector('[data-slot="pixel-panel"]')
    expect(panel).toHaveAttribute("data-tone", "wood")
    expect(panel).toHaveClass("w-64")
    expect(
      container.querySelector('[data-slot="pixel-panel-frame"]')
    ).toHaveClass("bg-cf-walnut/70")
    expect(
      container.querySelector('[data-slot="pixel-panel-surface"]')
    ).toHaveClass("bg-cf-deepwood", "text-cf-parchment")
    expect(
      container.querySelector('[data-slot="pixel-panel-body"]')
    ).toHaveClass("p-0")
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  })
})

describe("WoodTitleBar", () => {
  it("renders the title as an h2 heading in serif display caps by default", () => {
    render(<WoodTitleBar title="Market" right={<span>3 spaces</span>} />)

    const heading = screen.getByRole("heading", { level: 2, name: "Market" })
    expect(heading).toHaveClass(
      "font-display",
      "uppercase",
      "text-cf-parchment"
    )
    expect(screen.getByText("3 spaces")).toBeInTheDocument()

    const bar = heading.closest('[data-slot="wood-title-bar"]')
    expect(bar).toHaveClass(
      "border-b",
      "border-cf-deepwood/70",
      "from-cf-oak",
      "to-cf-deepwood"
    )
  })

  it("can render a paragraph title when the panel already owns the heading", () => {
    render(<WoodTitleBar as="p" title="Balance" />)

    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
    expect(screen.getByText("Balance").tagName).toBe("P")
  })
})

describe("PendingButton", () => {
  it("renders a 44px game button and handles clicks", () => {
    const onClick = vi.fn()
    render(
      <PendingButton icon={<span data-testid="icon">+</span>} onClick={onClick}>
        Start mix
      </PendingButton>
    )

    const button = screen.getByRole("button", { name: "Start mix" })
    expect(button).toHaveAttribute("type", "button")
    expect(button).toHaveClass("min-h-11", "rounded-xl", "border-cf-frame/20", "shadow-md")
    expect(button).not.toBeDisabled()
    expect(button).not.toHaveAttribute("aria-busy")
    expect(screen.getByTestId("icon").parentElement).toHaveAttribute(
      "data-icon",
      "inline-start"
    )
    expect(
      document.querySelector('[data-slot="spinner"]')
    ).not.toBeInTheDocument()

    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it("disables, marks aria-busy and shows a labelled spinner while pending", () => {
    const onClick = vi.fn()
    render(
      <PendingButton pending pendingLabel="Saving…" onClick={onClick}>
        Save
      </PendingButton>
    )

    const button = screen.getByRole("button", { name: "Saving…" })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveAttribute("data-pending", "true")
    expect(button).not.toHaveTextContent("Save")

    const spinner = button.querySelector('[data-slot="spinner"]')
    expect(spinner).toBeInTheDocument()
    expect(spinner).toHaveAttribute("data-icon", "inline-start")
    expect(spinner).toHaveAttribute("aria-hidden", "true")

    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it("keeps children as the pending label when pendingLabel is omitted", () => {
    render(<PendingButton pending>Unlocking…</PendingButton>)

    const button = screen.getByRole("button", { name: "Unlocking…" })
    expect(button).toBeDisabled()
    expect(button.querySelector('[data-slot="spinner"]')).toBeInTheDocument()
  })
})

describe("AlertBanner", () => {
  it("renders an error notice with role=alert and alert tokens", () => {
    render(
      <AlertBanner
        tone="error"
        title="Not enough coins"
        action={<button type="button">Open chest</button>}
      >
        You need 120 more coins.
      </AlertBanner>
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveAttribute("data-slot", "alert-banner")
    expect(alert).toHaveAttribute("data-tone", "error")
    expect(alert).toHaveClass(
      "border-cf-alert",
      "bg-cf-alert/10",
      "text-cf-alert"
    )
    expect(screen.getByText("Not enough coins")).toHaveClass(
      "font-pixel",
      "text-current"
    )
    expect(screen.getByText("You need 120 more coins.")).toHaveClass(
      "text-current"
    )
    expect(
      screen.getByRole("button", { name: "Open chest" })
    ).toBeInTheDocument()

    const icon = alert.querySelector('svg[data-icon="inline-start"]')
    expect(icon).toHaveAttribute("aria-hidden", "true")
  })

  it.each([
    ["warning", "alert", "border-cf-amber", "bg-cf-amber/20"],
    ["info", "status", "border-cf-potion", "bg-cf-glass/60"],
    ["success", "status", "border-cf-moss", "bg-cf-leaf/40"],
  ] as const)(
    "maps the %s tone to role=%s and semantic tokens",
    (tone, role, borderClass, bgClass) => {
      render(<AlertBanner tone={tone}>Notice</AlertBanner>)

      const alert = screen.getByRole(role)
      expect(alert).toHaveAttribute("data-tone", tone)
      expect(alert).toHaveClass(borderClass, bgClass, "text-foreground")
      expect(alert.querySelector("svg")).toBeInTheDocument()
    }
  )

  it("defaults to the polite info tone", () => {
    render(<AlertBanner>Opened your 2D workshop.</AlertBanner>)

    const status = screen.getByRole("status")
    expect(status).toHaveAttribute("data-tone", "info")
    expect(status).toHaveTextContent("Opened your 2D workshop.")
  })
})

describe("CoinAmount", () => {
  it("formats grouped values with the pixel font and coin glyph", () => {
    const { container } = render(<CoinAmount value={1250} />)

    const amount = container.querySelector('[data-slot="coin-amount"]')
    expect(amount).toHaveClass("font-pixel", "font-bold", "text-foreground")
    expect(amount).toHaveTextContent("1,250")
    expect(amount).toHaveTextContent("coins")
    expect(amount).toHaveAttribute("data-affordable", "true")
    expect(container.querySelector('[data-slot="coin-glyph"]')).toHaveClass(
      "size-4"
    )
  })

  it("supports sign, purse before→after preview, label and size", () => {
    const { container, rerender } = render(
      <CoinAmount value={120} sign="+" size="lg" />
    )
    expect(screen.getByText("+120")).toBeInTheDocument()
    expect(container.querySelector('[data-slot="coin-amount"]')).toHaveClass(
      "text-2xl"
    )
    expect(container.querySelector('[data-slot="coin-glyph"]')).toHaveClass(
      "size-6"
    )

    rerender(<CoinAmount value={750} after={250} />)
    expect(screen.getByText(/750/)).toHaveTextContent("750→ to 250")

    rerender(<CoinAmount value={-500} />)
    expect(screen.getByText("−500")).toBeInTheDocument()

    rerender(<CoinAmount value={40} label="coins" />)
    expect(screen.getByText("coins")).toHaveClass("font-body")
  })

  it("uses dark-plaque brass gold and alert-dark when unaffordable", () => {
    const { container, rerender } = render(
      <CoinAmount value={800} tone="dark" />
    )
    const amount = container.querySelector('[data-slot="coin-amount"]')
    expect(amount).toHaveClass("text-cf-brass")

    rerender(<CoinAmount value={800} tone="dark" affordable={false} />)
    expect(amount).toHaveClass("text-cf-alert-dark")
    expect(container.querySelector('[data-slot="coin-glyph"]')).toHaveClass(
      "opacity-50",
      "grayscale"
    )
    expect(amount).toHaveAttribute("data-affordable", "false")

    rerender(<CoinAmount value={800} affordable={false} hideIcon />)
    expect(amount).toHaveClass("text-destructive")
    expect(container.querySelector('[data-slot="coin-glyph"]')).toBeNull()
  })
})

describe("CoinAmount balance mode", () => {
  let frame: FrameRequestCallback | null = null
  let now = 0

  beforeEach(() => {
    frame = null
    now = 0
    resetCoinDeltaClaims()
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb
      return 1
    })
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn(() => {
        frame = null
      })
    )
    vi.spyOn(performance, "now").mockImplementation(() => now)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const tick = (t: number) => {
    now = t
    act(() => {
      const cb = frame
      frame = null
      cb?.(t)
    })
  }

  const getValue = (container: HTMLElement) =>
    container.querySelector('[data-slot="coin-value"]') as HTMLElement

  it("does not chip or tick on first mount", () => {
    const { container } = render(<CoinAmount value={100} balance />)
    expect(
      container.querySelector('[data-slot="coin-delta"]')
    ).toBeNull()
    expect(getValue(container)).toHaveTextContent("100")
  })

  it("counts up to the new value with a +N chip and keeps final text accessible", () => {
    const { container, rerender } = render(<CoinAmount value={100} balance />)
    rerender(<CoinAmount value={150} balance />)
    tick(0)
    tick(175)
    const value = getValue(container)
    expect(value).toHaveAttribute("aria-hidden", "true")
    expect(
      screen.getByText("150", { selector: ".sr-only" })
    ).toBeInTheDocument()
    const chip = container.querySelector('[data-slot="coin-delta"]')
    expect(chip).toHaveTextContent("+50")
    expect(chip).toHaveAttribute("aria-hidden", "true")
    tick(350)
    expect(getValue(container)).toHaveTextContent("150")
    expect(getValue(container)).not.toHaveAttribute("aria-hidden")
    expect(screen.queryByText("150", { selector: ".sr-only" })).toBeNull()
  })

  it("counts down without a chip", () => {
    const { container, rerender } = render(<CoinAmount value={150} balance />)
    rerender(<CoinAmount value={100} balance />)
    tick(0)
    tick(175)
    expect(getValue(container)).toHaveTextContent("106")
    tick(350)
    expect(getValue(container)).toHaveTextContent("100")
    expect(container.querySelector('[data-slot="coin-delta"]')).toBeNull()
  })

  it("is instant and silent under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const { container, rerender } = render(<CoinAmount value={100} balance />)
    rerender(<CoinAmount value={150} balance />)
    expect(getValue(container)).toHaveTextContent("150")
    expect(container.querySelector('[data-slot="coin-delta"]')).toBeNull()
    expect(getValue(container)).not.toHaveClass("animate-cf-pop")
  })

  it("shows only one +N chip when two balance readouts update together", () => {
    const { container, rerender } = render(
      <>
        <CoinAmount value={100} balance />
        <CoinAmount value={100} balance />
      </>
    )
    rerender(
      <>
        <CoinAmount value={150} balance />
        <CoinAmount value={150} balance />
      </>
    )
    tick(0)
    tick(175)
    expect(
      container.querySelectorAll('[data-slot="coin-delta"]')
    ).toHaveLength(1)
  })

  it("ignores balance mode when an after preview is shown", () => {
    const { container, rerender } = render(
      <CoinAmount value={100} after={50} balance />
    )
    rerender(<CoinAmount value={100} after={40} balance />)
    tick(0)
    tick(175)
    expect(container.querySelector('[data-slot="coin-delta"]')).toBeNull()
    expect(screen.getByText(/100/)).toHaveTextContent("100→ to 40")
  })

  it("cancels the frame when unmounted mid-tick", () => {
    const { rerender, unmount } = render(<CoinAmount value={100} balance />)
    rerender(<CoinAmount value={150} balance />)
    unmount()
    expect(cancelAnimationFrame).toHaveBeenCalled()
  })

  it("restarts from the displayed value and keeps a single chip on rapid changes", () => {
    const { container, rerender } = render(<CoinAmount value={100} balance />)
    rerender(<CoinAmount value={150} balance />)
    tick(0)
    tick(175)
    expect(getValue(container)).toHaveTextContent("144")
    rerender(<CoinAmount value={400} balance />)
    tick(175)
    tick(350)
    const shown = Number(getValue(container).textContent)
    expect(shown).toBeGreaterThan(144)
    expect(shown).toBeLessThan(400)
    expect(
      container.querySelectorAll('[data-slot="coin-delta"]')
    ).toHaveLength(1)
    tick(525)
    expect(getValue(container)).toHaveTextContent("400")
  })
})
