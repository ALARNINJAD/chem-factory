import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LogoBadge } from "@/components/game/LogoBadge"
import { ERASER_HEX, PALETTE_8, type LogoGrid } from "@/lib/logo"

function blankGrid(cell = ERASER_HEX): LogoGrid {
  return Array.from({ length: 10 }, () => Array<string>(10).fill(cell))
}

function pathD(svg: Element, fill: string): string | undefined {
  return Array.from(svg.querySelectorAll("path"))
    .find((path) => path.getAttribute("fill") === fill)
    ?.getAttribute("d") ?? undefined
}

function colourCells(svg: Element): number {
  return Array.from(svg.querySelectorAll('path[data-part="cells"]')).reduce(
    (total, path) =>
      total +
      Array.from(path.getAttribute("d")?.matchAll(/h(\d+)v1/g) ?? []).reduce(
        (sum, match) => sum + Number(match[1]),
        0
      ),
    0
  )
}

describe("LogoBadge", () => {
  it("renders a valid 10×10 grid as merged colour paths inside a rounded brass plaque", () => {
    const logo = blankGrid()
    logo[0][0] = "#38b6ff"
    logo[0][1] = "#38B6FF"
    logo[1][1] = "#e05a7a"

    const { container } = render(
      <LogoBadge logo={logo} materialId="water" type="liquid" size="md" />
    )
    const badge = container.querySelector('[data-slot="logo-badge"]')!
    expect(badge).toHaveAttribute("data-size", "md")
    expect(badge).toHaveClass("size-10")
    expect(badge).not.toHaveAttribute("data-fallback")

    const svg = badge.querySelector("svg")!
    expect(svg).toHaveAttribute("viewBox", "-2 -2 14 14")
    // No pixel-art hints: shapes are smooth/clipped, not crisp-edged.
    expect(svg).not.toHaveAttribute("shape-rendering")
    expect(container.querySelector("[shape-rendering]")).toBeNull()

    const paths = svg.querySelectorAll("path")
    expect(paths).toHaveLength(3) // walnut backdrop + 2 distinct logo colours
    expect(pathD(svg, "var(--cf-walnut)")).toBe("M0 0h10v10h-10z")
    expect(pathD(svg, "#38b6ff")).toBe("M0 0h2v1h-2z") // adjacent cells merged, case-normalised
    expect(pathD(svg, "#e05a7a")).toBe("M1 1h1v1h-1z")

    // Colour paths carry a hairline walnut seam so the mosaic reads as inlaid tiles.
    for (const path of paths) {
      if (path.getAttribute("data-part") !== "cells") continue
      expect(path).toHaveAttribute("stroke", "var(--cf-walnut)")
      expect(Number(path.getAttribute("stroke-width"))).toBeGreaterThan(0)
    }

    // Rounded gradient frame (not four crisp oak bars).
    const frame = svg.querySelector('[data-part="frame"]')!
    expect(frame.tagName.toLowerCase()).toBe("rect")
    expect(Number(frame.getAttribute("rx"))).toBeGreaterThan(2)
    const fillId = frame.getAttribute("fill")!.match(/^url\(#(.+)\)$/)![1]
    const frameGradient = svg.querySelector(`[id="${fillId}"]`)!
    expect(frameGradient.tagName.toLowerCase()).toBe("lineargradient")
    expect(
      Array.from(frameGradient.querySelectorAll("stop")).map((stop) => stop.getAttribute("stop-color"))
    ).toEqual(["var(--cf-brass)", "var(--cf-amber)", "var(--cf-oak)"])
    expect(svg.querySelector('[data-part="frame-rim"]')).toHaveAttribute("fill", "none")
    expect(svg.querySelector('[data-part="bezel"]')).toHaveAttribute("fill", "var(--cf-walnut)")

    // The 10×10 mosaic is softly rounded via clipPath and finished with a gloss sheen.
    const mosaic = svg.querySelector('[data-part="mosaic"]')!
    const clipId = mosaic.getAttribute("clip-path")!.match(/^url\(#(.+)\)$/)![1]
    const clipRect = svg.querySelector(`clipPath[id="${clipId}"] rect`)!
    expect(Number(clipRect.getAttribute("rx"))).toBeGreaterThan(1.5)
    expect(clipRect).toHaveAttribute("width", "10")
    expect(clipRect).toHaveAttribute("height", "10")
    expect(svg.querySelector('[data-part="gloss"]')).not.toBeNull()
  })

  it("keeps the ≤ 9 path budget for full palette and arbitrary-colour grids", () => {
    const palette = Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) => PALETTE_8[(r * 10 + c) % PALETTE_8.length])
    )
    const a = render(<LogoBadge logo={palette} size="sm" />)
    expect(a.container.querySelectorAll("svg path")).toHaveLength(9) // backdrop + 8 colours
    expect(a.container.querySelector('[data-slot="logo-badge"]')).toHaveClass("size-6")

    const wild = Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) => {
        const value = (r * 10 + c + 1) * 0x010203 + 0x010101
        return `#${value.toString(16).padStart(6, "0").slice(-6)}`
      })
    )
    const b = render(<LogoBadge logo={wild} size="lg" />)
    const svg = b.container.querySelector("svg")!
    const paths = svg.querySelectorAll("path")
    expect(paths.length).toBeLessThanOrEqual(9)
    expect(paths).toHaveLength(9)
    expect(colourCells(svg)).toBe(100) // every cell still painted, snapped to kept colours
    expect(b.container.querySelector('[data-slot="logo-badge"]')).toHaveClass("size-16")
  })

  it("falls back to the deterministic type-tinted sigil for missing or malformed logos", () => {
    const { container, rerender } = render(<LogoBadge materialId="water" type="liquid" />)
    const badge = () => container.querySelector('[data-slot="logo-badge"]')!
    const paths = () =>
      Array.from(container.querySelectorAll("svg path")).map(
        (path) => `${path.getAttribute("fill")}:${path.getAttribute("d")}`
      )

    const missing = paths()
    expect(badge()).toHaveAttribute("data-fallback", "true")
    expect(missing).toHaveLength(2) // backdrop + sigil accent
    expect(missing.some((entry) => entry.startsWith("#38b6ff:"))).toBe(true)

    rerender(<LogoBadge logo={[["#ffffff"]]} materialId="water" type="liquid" />)
    expect(paths()).toEqual(missing)

    rerender(<LogoBadge logo={Array.from({ length: 10 }, () => Array(10).fill("nope"))} materialId="water" type="liquid" />)
    expect(paths()).toEqual(missing)

    // A valid but completely erased grid (all Night Walnut) is treated as empty → sigil.
    rerender(<LogoBadge logo={blankGrid()} materialId="water" type="liquid" />)
    expect(paths()).toEqual(missing)
    expect(badge()).toHaveAttribute("data-fallback", "true")

    rerender(<LogoBadge logo={null} materialId="water" type="solid" />)
    expect(paths().some((entry) => entry.startsWith("#a97142:"))).toBe(true)

    rerender(<LogoBadge logo={null} materialId="water" type="gas" />)
    expect(paths().some((entry) => entry.startsWith("#9fe3ff:"))).toBe(true)

    rerender(<LogoBadge logo={null} materialId="water" type="" />)
    expect(paths().some((entry) => entry.startsWith("#f2dfb8:"))).toBe(true)
  })

  it("keeps gradient and clip ids unique per mounted badge", () => {
    const { container } = render(
      <>
        <LogoBadge materialId={1} type="solid" />
        <LogoBadge materialId={2} type="liquid" />
      </>
    )
    const clipIds = Array.from(container.querySelectorAll("clipPath")).map((clip) => clip.id)
    expect(clipIds).toHaveLength(2)
    expect(new Set(clipIds).size).toBe(2)
    const gradientIds = Array.from(container.querySelectorAll("linearGradient")).map((g) => g.id)
    expect(new Set(gradientIds).size).toBe(gradientIds.length)
  })

  it("exposes an accessible image by default and hides itself when decorative", () => {
    const { container, rerender } = render(<LogoBadge materialId={7} type="solid" />)
    const img = screen.getByRole("img", { name: "Material logo" })
    expect(img.tagName.toLowerCase()).toBe("svg")
    expect(container.querySelector('[data-slot="logo-badge"]')).toHaveAttribute("data-size", "md")

    rerender(<LogoBadge materialId={7} type="solid" label="Glowmoss logo" />)
    expect(screen.getByRole("img", { name: "Glowmoss logo" })).toBeInTheDocument()

    rerender(<LogoBadge materialId={7} type="solid" decorative />)
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
    const badge = container.querySelector('[data-slot="logo-badge"]')!
    expect(badge).toHaveAttribute("aria-hidden", "true")
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  })
})
