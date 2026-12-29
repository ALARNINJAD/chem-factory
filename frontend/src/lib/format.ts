/**
 * Deterministic display-formatting helpers (design 04 §2 C8/C14, §10.1, §11,
 * §13; UX §8 "Format numbers with locale separators").
 *
 * The locale is pinned to `en-US` so output is identical in every browser, in
 * CI and in tests regardless of the user's locale. No K/M compaction is used:
 * coin balances, prices and XP always show every digit (C22, §9 chest plaque).
 *
 * Pure TypeScript: no React/Three/DOM imports.
 */
import { formatCountdown } from "./clock"

const LOCALE = "en-US"

/** Integer grouping only: coins, XP, prices, slot counts are whole numbers. */
const INTEGER_FORMAT = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 })

/**
 * Formats a whole number with `en-US` thousands separators (`1234567` →
 * `"1,234,567"`, `-1250` → `"-1,250"`). Fractional values round to the nearest
 * integer, halves away from zero (`1234.5` → `"1,235"`). Anything that rounds
 * to zero (including `-0` and `-0.4`) renders as `"0"`; non-finite values
 * render as `"0"`.
 */
export function formatNumber(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0"
  const formatted = INTEGER_FORMAT.format(value)
  return formatted === "-0" ? "0" : formatted
}

/**
 * Formats a coin amount with full precision and `en-US` thousands separators
 * (chest plaque, prices, purses). Returns the digits only — compose copy with
 * {@link pluralize}: `${formatCoins(n)} ${pluralize(n, "coin")}` → `"1 coin"`,
 * `"1,250 coins"`.
 */
export function formatCoins(value: number): string {
  return formatNumber(value)
}

/**
 * Middle-ellipsizes `text` so the result fits in `maxCodePoints` Unicode code
 * points, including the ellipsis (banner username: 16 code points, C21/F9).
 * Text that already fits is returned unchanged. Counting uses `[...text]`
 * (code points, matching `runeLength`), so surrogate pairs (emoji, CJK
 * extension B) are never split. With `maxCodePoints = 16` and the default
 * one-code-point ellipsis, the first 8 and last 7 code points are kept.
 *
 * Edge cases: `maxCodePoints <= 0` → `""`; budget not larger than the ellipsis
 * → the ellipsis truncated to the budget.
 */
export function truncateMiddle(
  text: string,
  maxCodePoints = 16,
  ellipsis = "…"
): string {
  if (maxCodePoints <= 0) return ""
  const points = [...text]
  if (points.length <= maxCodePoints) return text
  const ellipsisPoints = [...ellipsis]
  if (maxCodePoints <= ellipsisPoints.length) {
    return ellipsisPoints.slice(0, maxCodePoints).join("")
  }
  const keep = maxCodePoints - ellipsisPoints.length
  const left = Math.ceil(keep / 2)
  const right = keep - left
  const head = points.slice(0, left).join("")
  const tail = right > 0 ? points.slice(points.length - right).join("") : ""
  return `${head}${ellipsis}${tail}`
}

/**
 * English pluralisation of a count: `1` (and `-1`) → `singular`, everything
 * else → `plural` (default: `singular + "s"`).
 * `pluralize(1, "coin")` → `"coin"`, `pluralize(0, "coin")` → `"coins"`,
 * `pluralize(2, "discovery", "discoveries")` → `"discoveries"`.
 */
export function pluralize(
  count: number,
  singular: string,
  plural: string = `${singular}s`
): string {
  return count === 1 || count === -1 ? singular : plural
}

/** Normalises a level to an integer ≥ 1 (invalid levels behave like level 1). */
function safeLevel(level: number): number {
  return Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1
}

/**
 * XP needed to advance from `level` to the next level: `level × 1000`
 * (§2 C14, §10.1; profile carries no `xpForNext`).
 */
export function nextXpForLevel(level: number): number {
  return safeLevel(level) * 1000
}

/**
 * XP bar fill in `[0, 1]`: `clamp(xp / nextXpForLevel(level), 0, 1)` (§10.1).
 * Negative or non-finite XP yields 0; overfilled XP clamps to 1.
 */
export function xpProgress(level: number, xp: number): number {
  if (!Number.isFinite(level) || !Number.isFinite(xp) || xp <= 0) return 0
  const ratio = xp / nextXpForLevel(level)
  return ratio >= 1 ? 1 : ratio
}

/**
 * Total XP accumulated across levels: `1000·(level−1)·level/2 + xp` (§2 C8).
 * Used to derive an XP delta between two cached profile snapshots (the pick
 * and naming responses carry no XP). Non-finite `xp` counts as 0; invalid
 * levels behave like level 1.
 */
export function totalXp(level: number, xp: number): number {
  const safe = safeLevel(level)
  const safeXp = Number.isFinite(xp) ? xp : 0
  return (1000 * ((safe - 1) * safe)) / 2 + safeXp
}

/**
 * `mm:ss` countdown from seconds remaining — alias of `clock.formatCountdown`
 * (§12.1: `mm:ss = ceil(remainingMs / 1000)`).
 */
export const formatMmss = formatCountdown
