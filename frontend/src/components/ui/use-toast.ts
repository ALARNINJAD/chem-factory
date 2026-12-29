import { useMemo } from "react"
import type { ReactNode } from "react"

import { toast as toastManager } from "@/components/ui/toast"

/** Visual tone of a toast; drives the leading icon in `Toaster` (and `data-type`). */
export type ToastType = "success" | "info" | "warning" | "error" | "loading"

export type ToastOptions = {
  /**
   * Reuse an existing id to update that toast in place instead of stacking a
   * duplicate (e.g. `id: "pickup-arrival"` while polling).
   */
  id?: string
  title?: ReactNode
  description?: ReactNode
  type?: ToastType
  /** Auto-dismiss delay in ms. `0` keeps the toast until closed. Default 5000. */
  timeout?: number
  /** `"high"` announces urgently; default `"low"` announces politely. */
  priority?: "low" | "high"
  onClose?: () => void
  onRemove?: () => void
}

export type ToastApi = {
  /** Show a toast (or update one with the same `id`). Returns the toast id. */
  toast: (options: ToastOptions) => string
  /** Dismiss one toast by id, or every open toast when `id` is omitted. */
  dismiss: (id?: string) => void
}

/**
 * Toast helper backed by the single module-level Base UI toast manager that
 * `<Toaster />` (from `@/components/ui/toast`) subscribes to.
 *
 *   const { toast, dismiss } = useToast()
 *   toast({ title: "Mixer 2 unlocked!", description: "Iron mixers work 1.5x faster.", type: "success" })
 *
 * Works without a provider in unit tests (calling `toast()` without a mounted
 * `<Toaster />` is a harmless no-op). Mount `<Toaster />` once at the app root.
 */
export function useToast(): ToastApi {
  return useMemo<ToastApi>(
    () => ({
      toast: (options) => toastManager.add(options),
      dismiss: (id) => toastManager.close(id),
    }),
    []
  )
}

/** Non-hook variant for API/error handlers outside React. */
export function showToast(options: ToastOptions): string {
  return toastManager.add(options)
}
