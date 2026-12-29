import * as React from "react"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { Stepper, type StepperProps } from "@/components/game/Stepper"

type HarnessProps = Partial<
  Pick<StepperProps, "min" | "max" | "step" | "disabled" | "label" | "decrementLabel" | "incrementLabel">
> & {
  initial: number
  onChange?: (value: number) => void
}

function Harness({ initial, onChange, ...props }: HarnessProps) {
  const [value, setValue] = React.useState(initial)
  return (
    <div>
      <Stepper
        value={value}
        onChange={(next) => {
          setValue(next)
          onChange?.(next)
        }}
        {...props}
      />
      <output data-testid="value">{value}</output>
    </div>
  )
}

describe("Stepper", () => {
  it("steps with 44px minus/plus buttons and exposes group/input labels", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={5} min={1} max={10} label="Amount" onChange={onChange} />)

    expect(screen.getByRole("group", { name: "Amount" })).toHaveAttribute("data-slot", "stepper")
    const dec = screen.getByRole("button", { name: "Decrease" })
    const inc = screen.getByRole("button", { name: "Increase" })
    for (const button of [dec, inc]) {
      expect(button).toHaveClass("size-11", "min-h-11")
      expect(button.querySelector('[data-icon="inline-start"]')).not.toBeNull()
    }
    expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("5")

    await user.click(inc)
    expect(screen.getByTestId("value")).toHaveTextContent("6")
    await user.click(dec)
    await user.click(dec)
    expect(screen.getByTestId("value")).toHaveTextContent("4")
    expect(onChange.mock.calls.map(([value]) => value)).toEqual([6, 5, 4])
  })

  it("clamps to min/max and disables the button at each bound", async () => {
    const user = userEvent.setup()
    const first = render(<Harness initial={9} min={1} max={10} />)
    const inc = within(first.container).getByRole("button", { name: "Increase" })
    await user.click(inc)
    await user.click(inc)
    expect(within(first.container).getByTestId("value")).toHaveTextContent("10")
    expect(inc).toBeDisabled()
    first.unmount()

    render(<Harness initial={2} min={1} max={10} step={5} />)
    const dec = screen.getByRole("button", { name: "Decrease" })
    await user.click(dec) // 2 − 5 clamps to 1
    expect(screen.getByTestId("value")).toHaveTextContent("1")
    expect(dec).toBeDisabled()
    const plus = screen.getByRole("button", { name: "Increase" })
    await user.click(plus) // 1 + 5 = 6
    expect(screen.getByTestId("value")).toHaveTextContent("6")
    await user.click(plus) // 6 + 5 clamps to 10
    expect(screen.getByTestId("value")).toHaveTextContent("10")
    expect(plus).toBeDisabled()
  })

  it("supports ArrowUp/ArrowDown/Home/End on the input with clamping", async () => {
    const user = userEvent.setup()
    render(<Harness initial={5} min={1} max={8} label="Brew time" />)
    const input = screen.getByRole("textbox", { name: "Brew time" })
    await user.click(input)

    await user.keyboard("{ArrowUp}")
    expect(screen.getByTestId("value")).toHaveTextContent("6")
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(screen.getByTestId("value")).toHaveTextContent("4")
    await user.keyboard("{End}")
    expect(screen.getByTestId("value")).toHaveTextContent("8")
    await user.keyboard("{ArrowUp}")
    expect(screen.getByTestId("value")).toHaveTextContent("8")
    await user.keyboard("{Home}")
    expect(screen.getByTestId("value")).toHaveTextContent("1")
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("value")).toHaveTextContent("1")
    expect(input).toHaveValue("1")
  })

  it("accepts typed integers, clamps on blur/Enter and ignores invalid text", async () => {
    const user = userEvent.setup()
    render(<Harness initial={5} min={1} max={10} label="Amount" />)
    const input = screen.getByRole("textbox", { name: "Amount" })

    await user.clear(input)
    await user.type(input, "7")
    expect(screen.getByTestId("value")).toHaveTextContent("7")
    await user.keyboard("{Enter}")
    expect(input).toHaveValue("7")

    await user.clear(input)
    await user.type(input, "42")
    expect(screen.getByTestId("value")).toHaveTextContent("4") // "4" applied live, "42" waits for clamp
    await user.tab()
    expect(screen.getByTestId("value")).toHaveTextContent("10")
    expect(input).toHaveValue("10")

    await user.clear(input)
    await user.type(input, "x9")
    expect(input).toHaveValue("9")
    await user.clear(input)
    await user.type(input, "-")
    expect(input).toHaveValue("-")
    await user.tab()
    expect(screen.getByTestId("value")).toHaveTextContent("9")
    expect(input).toHaveValue("9")
  })

  it("disables every control and ignores input when disabled", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={5} min={1} max={10} disabled label="Amount" onChange={onChange} />)

    expect(screen.getByRole("group", { name: "Amount" })).toHaveAttribute("data-disabled", "true")
    expect(screen.getByRole("button", { name: "Decrease" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Increase" })).toBeDisabled()
    expect(screen.getByRole("textbox", { name: "Amount" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Increase" }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId("value")).toHaveTextContent("5")
  })
})
