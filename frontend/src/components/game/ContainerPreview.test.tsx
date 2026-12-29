import { render, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { ContainerPreview } from "@/components/game/ContainerPreview"
import { ERASER_HEX, type LogoGrid } from "@/lib/logo"

const LOGO: LogoGrid = Array.from({ length: 10 }, (_, r) =>
  Array.from({ length: 10 }, (_, c) => ((r + c) % 2 === 0 ? "#38b6ff" : ERASER_HEX))
)

/** Geometry fingerprint of the container illustration itself (not the badge). */
function shapeSignature(container: HTMLElement): string {
  const svg = container.querySelector('[data-slot="container-preview"] > svg')
  return Array.from(svg?.querySelectorAll("path, ellipse, circle") ?? [])
    .map((node) => {
      const attrs = ["d", "cx", "cy", "rx", "ry", "r"]
      return `${node.tagName}:${attrs.map((attr) => node.getAttribute(attr) ?? "").join(",")}`
    })
    .join("|")
}

/** Stops of the gradient referenced by `fill="url(#id)"` on `node`. */
function gradientStops(container: HTMLElement, node: Element): (string | null)[] {
  const id = node.getAttribute("fill")?.match(/^url\(#(.+)\)$/)?.[1]
  expect(id).toBeTruthy()
  const gradient = container.querySelector(`[id="${id}"]`)
  expect(gradient).not.toBeNull()
  return Array.from(gradient!.querySelectorAll("stop")).map((stop) =>
    stop.getAttribute("stop-color")
  )
}

describe("ContainerPreview", () => {
  it("renders distinct smooth vector illustrations and accessible labels per material type", () => {
    const cases = [
      { type: "solid", kind: "solid", label: "Solid material in a wooden bowl" },
      { type: "gas", kind: "gas", label: "Gas material in a glassy corked bottle" },
      { type: "liquid", kind: "liquid", label: "Liquid material in a lab bottle" },
      { type: "", kind: "unknown", label: "Unknown material in a sealed jar" },
      { type: null, kind: "unknown", label: "Unknown material in a sealed jar" },
      { type: "plasma", kind: "unknown", label: "Unknown material in a sealed jar" },
    ] as const
    const signatures = new Map<string, string>()

    for (const entry of cases) {
      const { container, unmount } = render(
        <ContainerPreview type={entry.type} logo={LOGO} materialId="water" size="md" />
      )
      const img = within(container).getByRole("img", { name: entry.label })
      expect(img.tagName.toLowerCase()).toBe("svg")
      expect(img).toHaveAttribute("viewBox", "0 0 64 64")
      // No pixel-art rendering hints anywhere in the preview.
      expect(img).not.toHaveAttribute("shape-rendering")
      expect(container.querySelector("[shape-rendering]")).toBeNull()
      expect(container.querySelector(".pixelated")).toBeNull()
      // Smooth illustration: gradients for shading, only rounded rects (no sharp corners).
      expect(img.querySelectorAll("linearGradient, radialGradient").length).toBeGreaterThanOrEqual(3)
      const rects = Array.from(img.querySelectorAll("rect"))
      expect(rects.length).toBeGreaterThan(0)
      for (const rect of rects) {
        expect(Number(rect.getAttribute("rx"))).toBeGreaterThan(0)
      }
      expect(img.querySelectorAll("ellipse, circle").length).toBeGreaterThan(2)

      const root = container.querySelector('[data-slot="container-preview"]')!
      expect(root).toHaveAttribute("data-container", entry.kind)
      expect(root).toHaveAttribute("data-size", "md")
      expect(root).toHaveClass("size-16")
      signatures.set(entry.kind, shapeSignature(container))

      const badge = container.querySelector<HTMLElement>('[data-slot="logo-badge"]')!
      expect(badge).not.toBeNull()
      expect(badge).toHaveAttribute("aria-hidden", "true")
      expect(badge.style.width).not.toBe("")
      expect(badge.style.left).not.toBe("")
      unmount()
    }

    expect(signatures.get("solid")).not.toBe(signatures.get("gas"))
    expect(signatures.get("solid")).not.toBe(signatures.get("liquid"))
    expect(signatures.get("gas")).not.toBe(signatures.get("liquid"))
    expect(signatures.get("unknown")).not.toBe(signatures.get("solid"))
    expect(signatures.get("unknown")).not.toBe(signatures.get("liquid"))
  })

  it("tints the potion and vapour from the logo accent and falls back to Potion Blue", () => {
    // LOGO is a #38b6ff / erased checkerboard → dominant accent #38b6ff.
    const tinted = render(<ContainerPreview type="liquid" logo={LOGO} materialId="water" />)
    const liquid = tinted.container.querySelector(
      '[data-slot="container-preview"] > svg [data-part="liquid"]'
    )!
    expect(gradientStops(tinted.container, liquid)).toEqual(["#8cd5ff", "#38b6ff", "#2e7eac"])
    tinted.unmount()

    const fallbackLiquid = render(<ContainerPreview type="liquid" materialId="water" />)
    const defaultLiquid = fallbackLiquid.container.querySelector(
      '[data-slot="container-preview"] > svg [data-part="liquid"]'
    )!
    expect(gradientStops(fallbackLiquid.container, defaultLiquid)).toEqual([
      "#94bde4",
      "#468dd1",
      "#37638e",
    ])
    fallbackLiquid.unmount()

    const gas = render(<ContainerPreview type="gas" logo={LOGO} materialId="air" />)
    const vapor = gas.container.querySelector(
      '[data-slot="container-preview"] > svg [data-part="vapor"]'
    )!
    const vaporStops = gradientStops(gas.container, vapor)
    expect(vaporStops).toHaveLength(3)
    // Pale tint derived from the logo accent (#38b6ff mixed 72% toward white).
    expect(vaporStops[0]).toBe("#c7ebff")
  })

  it("renders a blank sealed jar with no logo for empty containers", () => {
    const empty = render(
      <ContainerPreview type="liquid" empty logo={LOGO} materialId="water" size="lg" />
    )
    const root = empty.container.querySelector('[data-slot="container-preview"]')!
    expect(root).toHaveAttribute("data-container", "empty")
    expect(root).toHaveAttribute("data-empty", "true")
    expect(root).toHaveClass("size-24")
    expect(within(empty.container).getByRole("img", { name: "Empty container" })).toBeInTheDocument()
    expect(empty.container.querySelector('[data-slot="logo-badge"]')).toBeNull()
    expect(empty.container.querySelector('[data-part="label-plate"]')).not.toBeNull()
    expect(empty.container.querySelector('[data-part="amber"]')).toBeNull()

    const unknown = render(<ContainerPreview type="mystery" logo={LOGO} materialId="water" />)
    expect(unknown.container.querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(unknown.container.querySelector('[data-part="amber"]')).not.toBeNull()
    expect(shapeSignature(empty.container)).not.toBe(shapeSignature(unknown.container))
  })

  it("mounts the sigil fallback logo when the material logo is missing", () => {
    const { container } = render(<ContainerPreview type="gas" materialId="warm_air" size="sm" />)
    const root = container.querySelector('[data-slot="container-preview"]')!
    expect(root).toHaveClass("size-12")
    expect(within(container).getByRole("img", { name: "Gas material in a glassy corked bottle" })).toBeInTheDocument()
    const badge = container.querySelector('[data-slot="logo-badge"]')!
    expect(badge).toHaveAttribute("data-fallback", "true")
    expect(badge.querySelector('path[data-color="#9fe3ff"]')).not.toBeNull()
  })

  it("supports decorative mode and label overrides", () => {
    const custom = render(<ContainerPreview type="solid" materialId={3} label="Glowmoss preview" />)
    expect(within(custom.container).getByRole("img", { name: "Glowmoss preview" })).toBeInTheDocument()
    custom.unmount()

    const decorative = render(<ContainerPreview type="solid" materialId={3} decorative />)
    expect(within(decorative.container).queryByRole("img")).not.toBeInTheDocument()
    const root = decorative.container.querySelector('[data-slot="container-preview"]')!
    expect(root).toHaveAttribute("aria-hidden", "true")
    expect(root.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  })
})
