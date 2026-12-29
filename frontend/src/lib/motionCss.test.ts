/// <reference types="node" />
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8")

describe("motion CSS guards", () => {
  it("lets a new-discovery flash override the stagger rise on the same element", () => {
    const stagger = css.indexOf(".cf-stagger > *")
    const override = css.indexOf('.cf-stagger > [data-new="true"]')
    expect(stagger).toBeGreaterThan(-1)
    expect(override).toBeGreaterThan(stagger)
  })

  it("zeroes stagger delays under reduced motion", () => {
    const media = css.slice(
      css.indexOf("@media (prefers-reduced-motion: reduce)")
    )
    expect(media).toMatch(/animation-delay:\s*0ms\s*!important/)
  })
})
