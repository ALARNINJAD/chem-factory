import { describe, expect, it } from "vitest"
import { DEFAULT_NEXT, safeNext } from "./safeNext"

describe("safeNext", () => {
  it.each([
    "/play",
    "/play?mode=2d",
    "/play?mode=2d&tab=market",
    "/play?tab=market&mode=2d",
    "/play?next=%2Fplay&x=a-b_c",
    "/play?",
  ])("keeps safe play destinations: %s", (raw) => {
    expect(safeNext(raw)).toBe(raw)
  })

  it.each([
    // missing / wrong shape
    "",
    "   ",
    "play",
    "?mode=2d",
    "/",
    "/play/",
    "/play/extra",
    "/play?mode=2d#frag",
    "/play#frag",
    "/PLAY",
    // other auth pages (prevents login/register loops)
    "/login",
    "/login?next=/play",
    "/register",
    "/register?next=/play",
    // open-redirect attempts
    "//evil.com",
    "//evil.com/play",
    "///evil.com",
    "https://evil.com/play",
    "http://evil.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "/\\evil.com",
    "\\evil.com",
    "/play\\evil.com",
    "%2F%2Fevil.com",
    // traversal
    "/play/../login",
    "/play/..%2Flogin",
    // surrounding whitespace / control characters / markup
    " /play",
    "/play ",
    "/play\n",
    "/play\r\nLocation: //evil.com",
    "\t/play",
    "/play\u0000",
    "/play?mode=2d\n",
    "/play?x=<script>alert(1)</script>",
    "/play?x=a b",
    "/play?x=a.b",
    "/play?x=a+b",
    "/play?x=a#b",
  ])("falls back to /play for %j", (raw) => {
    expect(safeNext(raw)).toBe(DEFAULT_NEXT)
  })

  it.each([undefined, null, 0, 1, true, {}, ["/play"]])(
    "falls back to /play for non-string input %j",
    (raw) => {
      expect(safeNext(raw)).toBe(DEFAULT_NEXT)
    }
  )

  it("uses /play as the default destination", () => {
    expect(DEFAULT_NEXT).toBe("/play")
  })
})
