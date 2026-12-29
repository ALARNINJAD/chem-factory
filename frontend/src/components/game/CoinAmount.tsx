import * as React from "react"
import { cn } from "cn"

import { DELTA_CHIP_MS } from "@/lib/motion"
import { useReducedMotion } from "@/lib/useReducedMotion"
import { useCountUp } from "./useCountUp"

export type CoinAmountTone = "parchment" | "dark"
export type CoinAmountSize = "sm" | "md" | "lg"

export type CoinAmountProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** Amount in coins (full precision, grouped with `,` — e.g. `1,250`). */
  value: number
  /** Optional explicit sign shown before the amount: `"+"` or `"-"` (rendered as `−`). */
  sign?: "+" | "-"
  /** Purse preview: when set, renders `value → after` (e.g. `750 → 250`). */
  after?: number
  /** Surface the amount sits on. `"parchment"` = walnut / alert text; `"dark"` = brass gold / alert-on-dark. Default `"parchment"`. */
  tone?: CoinAmountTone
  /**
   * `false` switches to the error token (`#8F2A1A` on parchment, `#FF7A5C` on
   * dark) and dims the coin. Always pair with explanatory text — colour is
   * never the only cue.
   */
  affordable?: boolean
  /** Number size: `sm` 14px · `md` 18px · `lg` 24px (chest plaque). Default `"md"`. */
  size?: CoinAmountSize
  /** Optional visible suffix such as `"coins"`; otherwise “coins” is announced to screen readers only. */
  label?: string
  /** Hide the coin glyph (e.g. inside a sentence that already names coins). */
  hideIcon?: boolean
  /**
   * Live balance readout: on value change the number counts toward the new
   * value with a pop bump, and an increase shows a decorative `+N` chip.
   * Ignored when `after` is set (purse preview) or under reduced motion.
   */
  balance?: boolean
}

/** Two balance readouts showing the same increase within this window emit one chip. */
const DELTA_CLAIM_WINDOW_MS = 150
let deltaClaimNonce = 0
let lastDeltaClaim: { at: number; delta: number } = {
  at: -Infinity,
  delta: 0,
}

/**
 * Claims the right to show the `+N` chip for a balance increase. Returns a
 * nonce when this call wins, `null` when another readout already claimed the
 * same increase within `DELTA_CLAIM_WINDOW_MS`.
 */
export function claimCoinDelta(delta: number, now: number): number | null {
  if (delta <= 0) return null
  const alreadyClaimed =
    lastDeltaClaim.delta === delta &&
    Math.abs(now - lastDeltaClaim.at) < DELTA_CLAIM_WINDOW_MS
  if (alreadyClaimed) return null
  lastDeltaClaim = { at: now, delta }
  deltaClaimNonce += 1
  return deltaClaimNonce
}

/** Clears the module-level chip claim state (tests). */
export function resetCoinDeltaClaims(): void {
  deltaClaimNonce = 0
  lastDeltaClaim = { at: -Infinity, delta: 0 }
}

const SIZE_CLASSES: Record<CoinAmountSize, { text: string; icon: string }> = {
  sm: { text: "text-sm", icon: "size-3.5" },
  md: { text: "text-lg", icon: "size-4" },
  lg: { text: "text-2xl", icon: "size-6" },
}

const COIN_FORMAT = new Intl.NumberFormat("en-US")

/** Full-precision grouping (`1,250`, never compact) with an explicit minus sign for negatives. */
function formatCoins(value: number): string {
  return COIN_FORMAT.format(Math.abs(value))
}

/** Four-point sparkle centred on the coin face (viewBox 24×24). */
const COIN_SPARKLE =
  "M12 6.9 C12.35 9.65 13.75 11.05 16.4 11.4 C13.75 11.75 12.35 13.15 12 15.9 " +
  "C11.65 13.15 10.25 11.75 7.6 11.4 C10.25 11.05 11.65 9.65 12 6.9 Z"

/**
 * Smooth inline coin illustration (24×24 viewBox): brass rim, gold face with
 * a soft specular highlight, a recessed inner well and an embossed sparkle
 * emblem, plus a subtle cast shadow. Uses the warm amber/brass palette tokens
 * so it stays in step with the theme — no network asset needed.
 */
function CoinGlyph({
  className,
  dimmed = false,
}: {
  className?: string
  dimmed?: boolean
}) {
  // Sanitised `useId` keeps gradient ids unique when several coins are on screen.
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const faceId = `cf-coin-face-${uid}`
  const rimId = `cf-coin-rim-${uid}`
  const wellId = `cf-coin-well-${uid}`
  return (
    <svg
      data-slot="coin-glyph"
      data-icon="inline-start"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0 overflow-visible", dimmed && "opacity-50 grayscale", className)}
    >
      <defs>
        <radialGradient id={faceId} cx="34%" cy="26%" r="82%">
          <stop offset="0" stopColor="#fff4cc" />
          <stop offset="0.42" stopColor="var(--cf-coin)" />
          <stop offset="1" stopColor="var(--cf-brass)" />
        </radialGradient>
        <linearGradient id={rimId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--cf-coin-rim)" />
          <stop offset="0.48" stopColor="#8a5a12" />
          <stop offset="1" stopColor="var(--cf-coin-rim)" />
        </linearGradient>
        <radialGradient id={wellId} cx="38%" cy="30%" r="80%">
          <stop offset="0" stopColor="#ffe7a0" />
          <stop offset="0.6" stopColor="var(--cf-coin)" />
          <stop offset="1" stopColor="var(--cf-brass)" />
        </radialGradient>
      </defs>
      {/* soft cast shadow */}
      <ellipse cx="12.3" cy="22.5" rx="7.2" ry="1.2" fill="#1b120c" opacity="0.3" />
      {/* rim + face */}
      <circle cx="12" cy="11.4" r="10.2" fill={`url(#${rimId})`} />
      <circle cx="12" cy="11.4" r="9.1" fill={`url(#${faceId})`} />
      <circle
        cx="12"
        cy="11.4"
        r="9.1"
        fill="none"
        stroke="#fff6e5"
        strokeOpacity="0.5"
        strokeWidth="0.55"
      />
      {/* recessed inner well */}
      <circle cx="12" cy="11.4" r="6.9" fill={`url(#${wellId})`} />
      <circle
        cx="12"
        cy="11.4"
        r="6.9"
        fill="none"
        stroke="var(--cf-coin-rim)"
        strokeOpacity="0.35"
        strokeWidth="0.5"
      />
      {/* embossed sparkle emblem */}
      <path d={COIN_SPARKLE} fill="var(--cf-coin-rim)" opacity="0.5" transform="translate(0 0.5)" />
      <path d={COIN_SPARKLE} fill="#fff6e5" />
      {/* specular arc */}
      <path
        d="M4.9 8.1 A7.7 7.7 0 0 1 9.3 4"
        fill="none"
        stroke="#fff8e1"
        strokeOpacity="0.85"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * Coin icon + grouped coin amount for parchment and dark-wood plaques.
 * `tone="dark"` uses brass gold numbers (9.16:1 on night walnut, 7.96:1 on
 * deep wood) for chest balances; `tone="parchment"` uses walnut text so amber
 * is never used as text on parchment.
 */
function CoinAmount({
  value,
  sign,
  after,
  tone = "parchment",
  affordable = true,
  size = "md",
  label,
  hideIcon = false,
  balance = false,
  className,
  ...props
}: CoinAmountProps) {
  const sizes = SIZE_CLASSES[size]
  const reducedMotion = useReducedMotion()
  const live = balance && after === undefined && !reducedMotion
  const displayed = useCountUp(value, { enabled: live })
  const rootRef = React.useRef<HTMLSpanElement>(null)
  const valueRef = React.useRef<HTMLSpanElement>(null)
  const chipRef = React.useRef<HTMLSpanElement | null>(null)
  const chipTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const previousValueRef = React.useRef(value)

  const removeDeltaChip = React.useCallback(() => {
    if (chipTimerRef.current !== null) {
      clearTimeout(chipTimerRef.current)
      chipTimerRef.current = null
    }
    chipRef.current?.remove()
    chipRef.current = null
  }, [])

  const showDeltaChip = React.useCallback(
    (delta: number) => {
      const root = rootRef.current
      if (!root) return
      removeDeltaChip()
      const chip = document.createElement("span")
      chip.dataset.slot = "coin-delta"
      chip.setAttribute("aria-hidden", "true")
      chip.className =
        "pointer-events-none absolute -top-2 left-1/2 font-pixel text-xs font-bold text-cf-coin animate-cf-float-up motion-reduce:hidden"
      chip.textContent = `+${formatCoins(delta)}`
      root.appendChild(chip)
      chipRef.current = chip
      chipTimerRef.current = setTimeout(() => {
        chip.remove()
        if (chipRef.current === chip) chipRef.current = null
        chipTimerRef.current = null
      }, DELTA_CHIP_MS)
    },
    [removeDeltaChip]
  )

  // Pop + chip are DOM-only feedback (no state updates in the effect).
  React.useEffect(() => {
    const previous = previousValueRef.current
    if (previous === value) return
    previousValueRef.current = value
    if (!live) return
    const el = valueRef.current
    if (el) {
      el.classList.remove("animate-cf-pop")
      void el.offsetWidth
      el.classList.add("animate-cf-pop")
    }
    if (value > previous) {
      const delta = value - previous
      if (claimCoinDelta(delta, performance.now()) !== null) {
        showDeltaChip(delta)
      }
    }
  }, [value, live, showDeltaChip])

  React.useEffect(() => removeDeltaChip, [removeDeltaChip])

  const ticking = live && displayed !== value
  const shownValue = live ? displayed : value
  const prefix = sign === "+" ? "+" : sign === "-" || value < 0 ? "−" : null
  const dark = tone === "dark"

  return (
    <span
      ref={rootRef}
      data-slot="coin-amount"
      data-tone={tone}
      data-affordable={affordable ? "true" : "false"}
      className={cn(
        "inline-flex items-center gap-1.5 align-middle font-pixel font-bold whitespace-nowrap tabular-nums",
        live && "relative",
        sizes.text,
        dark
          ? affordable
            ? "text-cf-brass"
            : "text-cf-alert-dark"
          : affordable
            ? "text-foreground"
            : "text-destructive",
        className
      )}
      {...props}
    >
      {hideIcon ? null : (
        <CoinGlyph className={sizes.icon} dimmed={!affordable} />
      )}
      <span
        ref={valueRef}
        data-slot="coin-value"
        aria-hidden={ticking ? "true" : undefined}
        className={cn(live && "inline-block motion-reduce:animate-none")}
      >
        {prefix}
        {formatCoins(shownValue)}
        {after !== undefined ? (
          <>
            <span className="mx-1" aria-hidden="true">
              →
            </span>
            <span className="sr-only"> to </span>
            {formatCoins(after)}
          </>
        ) : null}
      </span>
      {ticking ? (
        <span className="sr-only">
          {prefix}
          {formatCoins(value)}
        </span>
      ) : null}
      {label ? (
        <span className="font-body text-[0.8em] font-semibold">{label}</span>
      ) : (
        <span className="sr-only"> coins</span>
      )}
    </span>
  )
}

export { CoinAmount, CoinGlyph, formatCoins }
