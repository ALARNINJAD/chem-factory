import { describe, expect, it } from "vitest"
import { formatCountdown } from "./clock"
import {
  formatCoins,
  formatMmss,
  formatNumber,
  nextXpForLevel,
  pluralize,
  totalXp,
  truncateMiddle,
  xpProgress,
} from "./format"

describe("formatNumber", () => {
  it.each([
    [0, "0"],
    [7, "7"],
    [250, "250"],
    [999, "999"],
    [1000, "1,000"],
    [1250, "1,250"],
    [10000, "10,000"],
    [123456, "123,456"],
    [1234567, "1,234,567"],
    [1000000000, "1,000,000,000"],
  ])("formats %s as %s with en-US separators", (value, expected) => {
    expect(formatNumber(value)).toBe(expected)
  })

  it("keeps the sign for negative values", () => {
    expect(formatNumber(-1)).toBe("-1")
    expect(formatNumber(-1250)).toBe("-1,250")
    expect(formatNumber(-1234567)).toBe("-1,234,567")
  })

  it("rounds fractional values to the nearest integer, halves away from zero", () => {
    expect(formatNumber(1234.4)).toBe("1,234")
    expect(formatNumber(1234.5)).toBe("1,235")
    expect(formatNumber(-1234.5)).toBe("-1,235")
    expect(formatNumber(0.4)).toBe("0")
    expect(formatNumber(0.5)).toBe("1")
  })

  it("normalises negative zero and anything that rounds to zero", () => {
    expect(formatNumber(-0)).toBe("0")
    expect(formatNumber(-0.4)).toBe("0")
    expect(formatNumber(-0.001)).toBe("0")
  })

  it("renders non-finite and non-numeric input as 0", () => {
    expect(formatNumber(Number.NaN)).toBe("0")
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe("0")
    expect(formatNumber(Number.NEGATIVE_INFINITY)).toBe("0")
    expect(formatNumber("1234" as unknown as number)).toBe("0")
    expect(formatNumber(null as unknown as number)).toBe("0")
    expect(formatNumber(undefined as unknown as number)).toBe("0")
  })

  it("never compacts large numbers (no K/M suffix)", () => {
    expect(formatNumber(1_000_000)).toBe("1,000,000")
    expect(formatNumber(Number.MAX_SAFE_INTEGER)).toBe("9,007,199,254,740,991")
    expect(formatNumber(1e21)).toBe("1,000,000,000,000,000,000,000")
  })

  it("uses the pinned en-US format (comma groups, never dots or spaces)", () => {
    expect(formatNumber(9876543)).toBe("9,876,543")
    expect(formatNumber(9876543)).not.toContain(".")
    expect(formatNumber(9876543)).not.toContain("\u00a0")
    expect(formatNumber(9876543)).not.toContain(" ")
  })
})

describe("formatCoins", () => {
  it("matches formatNumber: grouped digits with full precision, no suffix", () => {
    expect(formatCoins(0)).toBe("0")
    expect(formatCoins(1)).toBe("1")
    expect(formatCoins(250)).toBe("250")
    expect(formatCoins(1250)).toBe("1,250")
    expect(formatCoins(999999)).toBe("999,999")
    expect(formatCoins(1000000)).toBe("1,000,000")
  })

  it("composes with pluralize for coin copy", () => {
    const coins = (n: number) => `${formatCoins(n)} ${pluralize(n, "coin")}`
    expect(coins(0)).toBe("0 coins")
    expect(coins(1)).toBe("1 coin")
    expect(coins(250)).toBe("250 coins")
    expect(coins(1250)).toBe("1,250 coins")
  })

  it("handles invalid input the same way as formatNumber", () => {
    expect(formatCoins(Number.NaN)).toBe("0")
    expect(formatCoins(Number.POSITIVE_INFINITY)).toBe("0")
  })
})

describe("truncateMiddle", () => {
  it("returns text that fits unchanged", () => {
    expect(truncateMiddle("")).toBe("")
    expect(truncateMiddle("Wren")).toBe("Wren")
    expect(truncateMiddle("Wren_the_Alchemi")).toBe("Wren_the_Alchemi") // exactly 16 code points
  })

  it("defaults to a 16 code point budget including the ellipsis", () => {
    const exactly16 = "Abcdefghijklmnop"
    expect([...exactly16]).toHaveLength(16)
    expect(truncateMiddle(exactly16)).toBe(exactly16)

    const seventeen = "Abcdefghijklmnopq"
    expect(truncateMiddle(seventeen)).toBe("Abcdefgh…klmnopq")
    expect([...truncateMiddle(seventeen)]).toHaveLength(16)
  })

  it("keeps the first 8 and last 7 code points (8 + 1 + 7 = 16)", () => {
    expect(truncateMiddle("0123456789abcdefghij")).toBe("01234567…defghij")
    expect(truncateMiddle("0123456789abcdefg")).toBe("01234567…abcdefg")
  })

  it("middle-ellipsizes a long banner username to 16 code points", () => {
    const name = "Pixel_Pip_the_Alchemist_of_the_North_Tower_42" // 45 code points
    expect([...name]).toHaveLength(45)
    const result = truncateMiddle(name)
    expect(result).toBe("Pixel_Pi…ower_42")
    expect([...result]).toHaveLength(16)
    expect(result).toContain("…")
    expect(result.startsWith("Pixel_Pi")).toBe(true)
    expect(result.endsWith("ower_42")).toBe(true)
  })

  it("handles a 50-code-point username (backend maximum)", () => {
    const name = "A".repeat(8) + "B".repeat(35) + "Z".repeat(7)
    expect([...name]).toHaveLength(50)
    const result = truncateMiddle(name)
    expect(result).toBe(`${"A".repeat(8)}…${"Z".repeat(7)}`)
    expect([...result]).toHaveLength(16)
  })

  it("is code-point safe for astral emoji (never splits surrogate pairs)", () => {
    const emoji = "🧪"
    expect(emoji).toHaveLength(2) // two UTF-16 code units…
    expect([...emoji]).toHaveLength(1) // …but one code point
    const result = truncateMiddle(emoji.repeat(20))
    expect(result).toBe(`${emoji.repeat(8)}…${emoji.repeat(7)}`)
    expect([...result]).toHaveLength(16)
  })

  it("is code-point safe for CJK and CJK Extension B characters", () => {
    const cjk = "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸"
    expect([...cjk]).toHaveLength(20)
    expect(truncateMiddle(cjk)).toBe("一二三四五六七八…丁戊己庚辛壬癸")

    // U+20000 is a surrogate pair in UTF-16; [...text] counts it as one code point.
    const extB = "𠀀"
    expect(extB).toHaveLength(2)
    const result = truncateMiddle(extB.repeat(17))
    expect(result).toBe(`${extB.repeat(8)}…${extB.repeat(7)}`)
    expect([...result]).toHaveLength(16)
  })

  it("counts a mix of emoji and ASCII by code point", () => {
    const mixed = "ab🧪cd🧪ef🧪gh🧪ij🧪kl🧪mn🧪op"
    const points = [...mixed]
    expect(points).toHaveLength(23)
    const result = truncateMiddle(mixed)
    expect(result).toBe(`${points.slice(0, 8).join("")}…${points.slice(-7).join("")}`)
    expect([...result]).toHaveLength(16)
  })

  it("honours a custom code-point budget", () => {
    expect(truncateMiddle("abcdefghij", 7)).toBe("abc…hij") // left 3, right 3
    expect(truncateMiddle("abcdefghij", 5)).toBe("ab…ij") // left 2, right 2
    expect(truncateMiddle("abcdefghij", 4)).toBe("ab…j") // left 2, right 1
    expect(truncateMiddle("abcdefghij", 3)).toBe("a…j") // left 1, right 1
    expect(truncateMiddle("abcdefghij", 2)).toBe("a…") // left 1, right 0
    expect(truncateMiddle("abcdefghij", 10)).toBe("abcdefghij") // fits exactly
    expect(truncateMiddle("abcdefghij", 11)).toBe("abcdefghij")
  })

  it("supports a custom ellipsis and stays within the code point budget", () => {
    const ascii = "abcdefghijklmnopqrstuvwxyz"
    expect(truncateMiddle(ascii, 10, "...")).toBe("abcd...xyz")
    expect([...truncateMiddle(ascii, 10, "...")]).toHaveLength(10)
    expect(truncateMiddle("abcdefghij", 8, "..")).toBe("abc..hij")
    expect(truncateMiddle("abcdefghij", 5, "")).toBe("abcij")
    expect(truncateMiddle("abcdefghij", 2, "")).toBe("aj")
  })

  it("returns an empty string for a non-positive budget", () => {
    expect(truncateMiddle("Wren", 0)).toBe("")
    expect(truncateMiddle("Wren", -3)).toBe("")
    expect(truncateMiddle("", 0)).toBe("")
  })

  it("returns the truncated ellipsis when the budget is not larger than it", () => {
    expect(truncateMiddle("abcdefghij", 1)).toBe("…")
    expect(truncateMiddle("abcdefghij", 1, "...")).toBe(".")
    expect(truncateMiddle("abcdefghij", 2, "...")).toBe("..")
    expect(truncateMiddle("abcdefghij", 3, "...")).toBe("...")
    expect(truncateMiddle("abcdefghij", 2, "…!")).toBe("…!")
  })
})

describe("pluralize", () => {
  it("uses the singular for exactly 1 and -1", () => {
    expect(pluralize(1, "coin")).toBe("coin")
    expect(pluralize(1.0, "coin")).toBe("coin")
    expect(pluralize(-1, "coin")).toBe("coin")
  })

  it("uses singular + s by default for everything else", () => {
    expect(pluralize(0, "coin")).toBe("coins")
    expect(pluralize(2, "coin")).toBe("coins")
    expect(pluralize(250, "coin")).toBe("coins")
    expect(pluralize(-2, "coin")).toBe("coins")
    expect(pluralize(0.5, "coin")).toBe("coins")
    expect(pluralize(1.5, "coin")).toBe("coins")
    expect(pluralize(Number.NaN, "coin")).toBe("coins")
  })

  it("uses an explicit plural form when given", () => {
    expect(pluralize(0, "discovery", "discoveries")).toBe("discoveries")
    expect(pluralize(1, "discovery", "discoveries")).toBe("discovery")
    expect(pluralize(3, "discovery", "discoveries")).toBe("discoveries")
    expect(pluralize(2, "box", "boxes")).toBe("boxes")
    expect(pluralize(1, "box", "boxes")).toBe("box")
  })

  it("composes with formatted counts for UI copy", () => {
    const label = (n: number) =>
      `${formatNumber(n)} ${pluralize(n, "pickup notice", "pickup notices")}`
    expect(label(0)).toBe("0 pickup notices")
    expect(label(1)).toBe("1 pickup notice")
    expect(label(1200)).toBe("1,200 pickup notices")
  })
})

describe("nextXpForLevel", () => {
  it("returns level × 1000", () => {
    expect(nextXpForLevel(1)).toBe(1000)
    expect(nextXpForLevel(2)).toBe(2000)
    expect(nextXpForLevel(7)).toBe(7000)
    expect(nextXpForLevel(25)).toBe(25_000)
    expect(nextXpForLevel(1000)).toBe(1_000_000)
  })

  it("floors fractional levels", () => {
    expect(nextXpForLevel(2.9)).toBe(2000)
    expect(nextXpForLevel(7.0001)).toBe(7000)
  })

  it("treats missing, non-positive and non-finite levels as level 1", () => {
    expect(nextXpForLevel(0)).toBe(1000)
    expect(nextXpForLevel(-5)).toBe(1000)
    expect(nextXpForLevel(Number.NaN)).toBe(1000)
    expect(nextXpForLevel(Number.POSITIVE_INFINITY)).toBe(1000)
  })
})

describe("xpProgress", () => {
  it("returns xp / nextXp in [0, 1]", () => {
    // nextXp = level × 1000, so level 7 advances at 7000 XP.
    expect(xpProgress(7, 350)).toBeCloseTo(0.05, 12)
    expect(xpProgress(7, 3500)).toBe(0.5)
    expect(xpProgress(7, 6300)).toBe(0.9)
    expect(xpProgress(1, 0)).toBe(0)
    expect(xpProgress(1, 250)).toBe(0.25)
    expect(xpProgress(4, 3000)).toBe(0.75)
    expect(xpProgress(3, 250)).toBe(250 / 3000)
  })

  it("clamps overfilled XP to 1 and negative XP to 0", () => {
    expect(xpProgress(1, 1000)).toBe(1)
    expect(xpProgress(1, 999_999)).toBe(1)
    expect(xpProgress(3, -50)).toBe(0)
    expect(xpProgress(3, Number.NaN)).toBe(0)
    expect(xpProgress(Number.NaN, 500)).toBe(0)
    expect(xpProgress(Number.POSITIVE_INFINITY, 500)).toBe(0)
  })

  it("treats an invalid level like level 1", () => {
    expect(xpProgress(0, 250)).toBe(0.25)
    expect(xpProgress(-2, 500)).toBe(0.5)
  })
})

describe("totalXp", () => {
  it("returns 1000·(level−1)·level/2 + xp", () => {
    expect(totalXp(1, 0)).toBe(0)
    expect(totalXp(1, 350)).toBe(350)
    expect(totalXp(2, 0)).toBe(1000)
    expect(totalXp(2, 250)).toBe(1250)
    expect(totalXp(3, 0)).toBe(3000)
    expect(totalXp(7, 0)).toBe(21_000)
    expect(totalXp(7, 350)).toBe(21_350)
    expect(totalXp(10, 0)).toBe(45_000)
    expect(totalXp(10, 999)).toBe(45_999)
  })

  it("is continuous across level-up boundaries", () => {
    for (let level = 1; level <= 12; level++) {
      expect(totalXp(level + 1, 0)).toBe(totalXp(level, nextXpForLevel(level)))
    }
  })

  it("yields XP deltas between two cached profile snapshots (C8)", () => {
    const before = { level: 1, xp: 950 }
    const afterLevelUp = { level: 2, xp: 50 }
    expect(
      totalXp(afterLevelUp.level, afterLevelUp.xp) - totalXp(before.level, before.xp)
    ).toBe(100)

    const sameLevel = { level: 3, xp: 120 }
    const later = { level: 3, xp: 270 }
    expect(totalXp(later.level, later.xp) - totalXp(sameLevel.level, sameLevel.xp)).toBe(150)
  })

  it("treats invalid levels like level 1 and non-finite xp as 0", () => {
    expect(totalXp(0, 100)).toBe(100)
    expect(totalXp(-2, 100)).toBe(100)
    expect(totalXp(Number.NaN, 100)).toBe(100)
    expect(totalXp(2, Number.NaN)).toBe(1000)
    expect(totalXp(2, Number.POSITIVE_INFINITY)).toBe(1000)
    expect(totalXp(2.9, 10)).toBe(1010)
  })

  it("allows a negative xp remainder without losing the level base", () => {
    expect(totalXp(2, -50)).toBe(950)
  })
})

describe("formatMmss", () => {
  it("is an alias of clock.formatCountdown", () => {
    expect(formatMmss).toBe(formatCountdown)
    expect(formatMmss(24)).toBe("00:24")
    expect(formatMmss(90)).toBe("01:30")
    expect(formatMmss(0)).toBe("00:00")
    expect(formatMmss(-5)).toBe("00:00")
    expect(formatMmss(0.2)).toBe("00:01")
    expect(formatMmss(3600)).toBe("60:00")
  })
})
