import { act, fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Toaster } from "@/components/ui/toast"
import { showToast, useToast } from "@/components/ui/use-toast"

function ToastTriggers() {
  const { toast, dismiss } = useToast()
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          toast({
            title: "Mixer 2 unlocked!",
            description: "Iron ready — x1.5 speed.",
            type: "success",
          })
        }
      >
        Unlock toast
      </button>
      <button
        type="button"
        onClick={() =>
          toast({
            id: "pickup-arrival",
            title: "Sold out!",
            description: "The robot is hauling the empty crate away.",
            type: "info",
          })
        }
      >
        Pickup toast
      </button>
      <button type="button" onClick={() => dismiss("pickup-arrival")}>
        Dismiss pickup
      </button>
    </div>
  )
}

describe("toast API", () => {
  it("shows a toast via useToast().toast({ title, description, type })", async () => {
    render(
      <>
        <ToastTriggers />
        <Toaster />
      </>
    )

    fireEvent.click(screen.getByRole("button", { name: "Unlock toast" }))

    expect(await screen.findByText("Mixer 2 unlocked!")).toBeInTheDocument()
    expect(screen.getByText("Iron ready — x1.5 speed.")).toBeInTheDocument()
    // Base UI hides the close button from AT until the toast is expanded/focused.
    expect(document.querySelector('[data-slot="toast-close"]')).toHaveAttribute(
      "aria-label",
      "Close toast"
    )
  })

  it("upserts by id instead of stacking duplicates", async () => {
    render(
      <>
        <ToastTriggers />
        <Toaster />
      </>
    )

    const pickup = screen.getByRole("button", { name: "Pickup toast" })
    fireEvent.click(pickup)
    expect(await screen.findByText("Sold out!")).toBeInTheDocument()

    fireEvent.click(pickup)
    expect(screen.getAllByText("Sold out!")).toHaveLength(1)
  })

  it("dismisses a toast by id and supports the non-hook showToast helper", async () => {
    render(
      <>
        <ToastTriggers />
        <Toaster />
      </>
    )

    fireEvent.click(screen.getByRole("button", { name: "Pickup toast" }))
    expect(await screen.findByText("Sold out!")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Dismiss pickup" }))
    expect(screen.queryByText("Sold out!")).not.toBeInTheDocument()

    let id = ""
    act(() => {
      id = showToast({ title: "3D isn’t available", type: "warning" })
    })
    expect(id).toMatch(/^toast-/)
    expect(await screen.findByText("3D isn’t available")).toBeInTheDocument()
  })

  it("is a safe no-op when no Toaster is mounted", () => {
    render(<ToastTriggers />)
    fireEvent.click(screen.getByRole("button", { name: "Unlock toast" }))
    expect(screen.queryByText("Mixer 2 unlocked!")).not.toBeInTheDocument()
  })
})
