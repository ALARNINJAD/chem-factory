import * as React from "react"
import { MinusIcon, PlusIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { PendingButton } from "@/components/game/PendingButton"

export type StepperProps = Omit<React.ComponentProps<"div">, "onChange" | "defaultValue"> & {
  /** Controlled numeric value (always displayed clamped for stepping). */
  value: number
  /** Called with the clamped next value for every button press, key step and valid edit. */
  onChange: (value: number) => void
  /** Lower bound (inclusive). Default `0`. */
  min?: number
  /** Upper bound (inclusive). Default `1_000_000`. */
  max?: number
  /** Increment for −/+ and ArrowUp/ArrowDown. Default `1`. */
  step?: number
  /** Disables both buttons and the input. */
  disabled?: boolean
  /** Accessible name for the group and default name for the input (e.g. `"Price"`). */
  label?: string
  /** Accessible name for the input when it should differ from `label`. */
  inputLabel?: string
  /** Accessible name for the minus button. Default `"Decrease"`. */
  decrementLabel?: string
  /** Accessible name for the plus button. Default `"Increase"`. */
  incrementLabel?: string
  /** Optional `id` for the text input. */
  inputId?: string
}

const DEFAULT_MIN = 0
const DEFAULT_MAX = 1_000_000
const PARTIAL_INTEGER = /^-?\d*$/
const FULL_INTEGER = /^-?\d+$/

const BUTTON_CLASSES =
  "size-11 min-h-11 min-w-11 shrink-0 px-0 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment text-cf-walnut shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

const INPUT_CLASSES =
  "h-11 w-16 rounded-lg border-2 border-cf-oak/35 bg-card px-1 text-center font-pixel text-lg leading-none font-bold text-foreground shadow-sm tabular-nums focus-visible:border-cf-oak disabled:cursor-not-allowed disabled:opacity-50"

function clampNumber(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value))
}

function parseInteger(raw: string | null): number | null {
  if (raw === null) return null
  const trimmed = raw.trim()
  if (!FULL_INTEGER.test(trimmed)) return null
  return Number.parseInt(trimmed, 10)
}

/**
 * Controlled whole-number stepper (design 04 §11.4, FE-2j): 44 px −/+ buttons
 * with a numeric text input. ArrowUp/ArrowDown step, Home/End jump to the
 * bounds, Enter commits and Escape reverts typed text; values are always
 * clamped to `[min, max]` and every control is disabled together.
 */
function Stepper({
  value,
  onChange,
  min = DEFAULT_MIN,
  max = DEFAULT_MAX,
  step = 1,
  disabled = false,
  label,
  inputLabel,
  decrementLabel = "Decrease",
  incrementLabel = "Increase",
  inputId,
  className,
  onKeyDown,
  "aria-label": ariaLabel,
  ...props
}: StepperProps) {
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1
  const current = clampNumber(Number.isFinite(value) ? value : lo, lo, hi)

  // `null` = show the controlled value; a string = the user is mid-edit.
  const [editing, setEditing] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const display = editing ?? String(value)

  const apply = (next: number) => {
    if (next !== value) onChange(next)
  }

  const commit = (raw: string | null) => {
    const parsed = parseInteger(raw)
    setEditing(null)
    if (parsed !== null) apply(clampNumber(parsed, lo, hi))
  }

  const stepBy = (delta: number) => {
    const base = parseInteger(editing) ?? current
    const next = clampNumber(base + delta, lo, hi)
    setEditing(null)
    apply(next)
  }

  const jumpTo = (target: number) => {
    setEditing(null)
    apply(clampNumber(target, lo, hi))
  }

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value
    if (!PARTIAL_INTEGER.test(raw)) return
    setEditing(raw)
    const parsed = parseInteger(raw)
    // In-range edits apply live; out-of-range text waits for blur/Enter to clamp.
    if (parsed !== null && parsed >= lo && parsed <= hi) apply(parsed)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented || disabled) return
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault()
        stepBy(safeStep)
        break
      case "ArrowDown":
        event.preventDefault()
        stepBy(-safeStep)
        break
      case "Home":
        event.preventDefault()
        jumpTo(lo)
        break
      case "End":
        event.preventDefault()
        jumpTo(hi)
        break
      case "Enter":
        if (event.target === inputRef.current) {
          event.preventDefault()
          commit(editing)
        }
        break
      case "Escape":
        if (event.target === inputRef.current && editing !== null) {
          event.preventDefault()
          setEditing(null)
        }
        break
    }
  }

  return (
    <div
      {...props}
      role="group"
      aria-label={label ?? ariaLabel}
      data-slot="stepper"
      data-disabled={disabled ? "true" : undefined}
      className={cn("inline-flex items-center gap-1.5", className)}
      onKeyDown={handleKeyDown}
    >
      <PendingButton
        type="button"
        variant="outline"
        size="icon"
        disabled={disabled || current <= lo}
        aria-label={decrementLabel}
        icon={<MinusIcon aria-hidden="true" />}
        className={BUTTON_CLASSES}
        onClick={() => stepBy(-safeStep)}
      />
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        inputMode="numeric"
        pattern={lo < 0 ? "-?[0-9]*" : "[0-9]*"}
        autoComplete="off"
        aria-label={inputLabel ?? label ?? "Value"}
        value={display}
        disabled={disabled}
        onChange={handleInputChange}
        onBlur={() => commit(editing)}
        className={INPUT_CLASSES}
      />
      <PendingButton
        type="button"
        variant="outline"
        size="icon"
        disabled={disabled || current >= hi}
        aria-label={incrementLabel}
        icon={<PlusIcon aria-hidden="true" />}
        className={BUTTON_CLASSES}
        onClick={() => stepBy(safeStep)}
      />
    </div>
  )
}

export { Stepper }
