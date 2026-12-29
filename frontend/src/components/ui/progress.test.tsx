import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Progress } from "./progress"

describe("Progress", () => {
  it("uses motion tokens for the indicator fill", () => {
    const { container } = render(<Progress value={40} />)
    const indicator = container.querySelector('[data-slot="progress-indicator"]')
    expect(indicator).toHaveClass("transition-[width]")
    expect(indicator).toHaveClass("duration-[var(--cf-dur-slow)]")
    expect(indicator).toHaveClass("ease-[var(--cf-ease-out)]")
    expect(indicator).not.toHaveClass("transition-all")
  })
})
