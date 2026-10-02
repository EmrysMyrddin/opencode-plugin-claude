import { describe, expect, it } from "vitest"
import {
  footerSegments,
  formatMoney,
  formatPercent,
  formatTime,
  sidebarRows,
  sortWindows,
  windowLabel,
  windowSeverity,
  type FormatContext,
} from "./format.js"
import type { Snapshot, UsageWindow } from "./rpc.js"

const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 9, day, hour, minute)
const NOW = at(2, 12, 0)
const ctx: FormatContext = { now: NOW, timeZone: "UTC" }

const win = (type: string, utilization: number | null, resetsAt: number | null, status = "allowed"): UsageWindow => ({
  type,
  status,
  utilization,
  resetsAt,
})

const snap = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  state: "ok",
  windows: [],
  extraUsage: null,
  readAt: NOW,
  error: null,
  ...overrides,
})

const text = (segments: { text: string }[] | undefined) => segments?.map((s) => s.text).join("")

describe("labels and values", () => {
  it("labels known windows and passes others through", () => {
    expect(windowLabel("five_hour")).toBe("5h")
    expect(windowLabel("seven_day")).toBe("7d")
    expect(windowLabel("seven_day_opus")).toBe("7d opus")
    expect(windowLabel("seven_day_sonnet")).toBe("7d sonnet")
    expect(windowLabel("monthly_thing")).toBe("monthly_thing")
  })

  it("rounds percentages and shows ? for unknown", () => {
    expect(formatPercent(0.424)).toBe("42%")
    expect(formatPercent(0.425)).toBe("43%")
    expect(formatPercent(0)).toBe("0%")
    expect(formatPercent(1.2)).toBe("120%")
    expect(formatPercent(null)).toBe("?")
  })

  it("formats a reset on the current day as HH:MM in 24 h", () => {
    expect(formatTime(at(2, 18, 30), ctx)).toBe("18:30")
    expect(formatTime(at(2, 0, 5), ctx)).toBe("00:05")
  })

  it("formats a reset on another day with a weekday", () => {
    expect(formatTime(at(6, 9, 0), ctx)).toBe("Tue 09:00")
    expect(formatTime(at(3, 9, 0), ctx)).toBe("Sat 09:00")
  })

  it("uses the context's time zone for the current day", () => {
    const tokyo: FormatContext = { now: NOW, timeZone: "Asia/Tokyo" }
    expect(formatTime(at(2, 18, 30), tokyo)).toBe("Sat 03:30")
  })

  it("formats money in the reported currency", () => {
    expect(formatMoney(3.2, "USD")).toBe("$3.20")
    expect(formatMoney(50, "USD")).toBe("$50.00")
    expect(formatMoney(5, "NOT-A-CURRENCY")).toBe("5.00 NOT-A-CURRENCY")
  })
})

describe("severity", () => {
  it.each([
    [0, "muted"],
    [0.79, "muted"],
    [0.8, "warning"],
    [0.85, "warning"],
    [0.99, "warning"],
    [1, "error"],
    [1.3, "error"],
  ])("utilization %s is %s", (utilization, severity) => {
    expect(windowSeverity(win("five_hour", utilization, null))).toBe(severity)
  })

  it("is error for a rejected window whatever its utilization", () => {
    expect(windowSeverity(win("five_hour", 0.1, null, "rejected"))).toBe("error")
    expect(windowSeverity(win("five_hour", null, null, "rejected"))).toBe("error")
  })

  it("keeps allowed_warning at its utilization band and unknown values muted", () => {
    expect(windowSeverity(win("five_hour", 0.85, null, "allowed_warning"))).toBe("warning")
    expect(windowSeverity(win("five_hour", null, null))).toBe("muted")
  })
})

describe("sortWindows", () => {
  it("orders 5h, 7d, then the rest in their original order, without mutating", () => {
    const input = [win("seven_day_sonnet", 0.1, null), win("seven_day", 0.2, null), win("x", 0.3, null), win("five_hour", 0.4, null)]
    const copy = [...input]
    expect(sortWindows(input).map((w) => w.type)).toEqual(["five_hour", "seven_day", "seven_day_sonnet", "x"])
    expect(input).toEqual(copy)
  })
})

describe("footerSegments", () => {
  it("shows the 5h window with its reset", () => {
    const s = snap({ windows: [win("five_hour", 0.424, at(2, 18, 30)), win("seven_day", 0.18, at(6, 9))] })
    expect(text(footerSegments(s, ctx))).toBe("5h 42% (18:30)")
  })

  it("omits the parenthesized reset when unknown", () => {
    expect(text(footerSegments(snap({ windows: [win("five_hour", 0.1, null)] }), ctx))).toBe("5h 10%")
  })

  it("appends other windows at or above 80% in the warning color", () => {
    const s = snap({ windows: [win("five_hour", 0.1, at(2, 18, 30)), win("seven_day", 0.96, at(6, 9))] })
    const segments = footerSegments(s, ctx)!
    expect(text(segments)).toBe("5h 10% (18:30) · 7d 96%")
    expect(segments.at(-1)).toEqual({ text: "7d 96%", severity: "warning" })
    expect(segments[0].severity).toBe("muted")
  })

  it("appends a rejected window even at low utilization, in the error color", () => {
    const s = snap({ windows: [win("five_hour", 0.1, null), win("seven_day_opus", 0.2, null, "rejected")] })
    const segments = footerSegments(s, ctx)!
    expect(text(segments)).toBe("5h 10% · 7d opus 20%")
    expect(segments.at(-1)?.severity).toBe("error")
  })

  it("appends extra usage when a window is rejected and extra is enabled", () => {
    const s = snap({
      windows: [win("five_hour", 1, at(2, 18, 30), "rejected")],
      extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "USD" },
    })
    expect(text(footerSegments(s, ctx))).toBe("5h 100% (18:30) · extra $3.20/$50.00")
  })

  it("does not show extra usage when disabled or when nothing is rejected", () => {
    const rejected = snap({
      windows: [win("five_hour", 1, null, "rejected")],
      extraUsage: { isEnabled: false, used: 0, limit: 0, currency: "USD" },
    })
    expect(text(footerSegments(rejected, ctx))).toBe("5h 100%")
    const fine = snap({
      windows: [win("five_hour", 0.5, null)],
      extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "USD" },
    })
    expect(text(footerSegments(fine, ctx))).toBe("5h 50%")
  })

  it("is hidden when unconfigured, loading, or without any data", () => {
    expect(footerSegments(snap({ state: "unconfigured" }), ctx)).toBeUndefined()
    expect(footerSegments(snap({ state: "loading" }), ctx)).toBeUndefined()
    expect(footerSegments(snap({ state: "error", error: "unauthorized" }), ctx)).toBeUndefined()
  })

  it("keeps the last values while in the error state", () => {
    const s = snap({ state: "error", error: "unreachable", windows: [win("five_hour", 0.3, at(2, 18, 30))] })
    expect(text(footerSegments(s, ctx))).toBe("5h 30% (18:30)")
  })

  it("is hidden when there is no 5h window and nothing is escalated", () => {
    expect(footerSegments(snap({ windows: [win("seven_day", 0.1, null)] }), ctx)).toBeUndefined()
  })

  it("shows only escalated windows when there is no 5h window", () => {
    expect(text(footerSegments(snap({ windows: [win("seven_day", 0.9, null)] }), ctx))).toBe("7d 90%")
  })
})

describe("sidebarRows", () => {
  it("lists every window in order, with resets and the extra line", () => {
    const s = snap({
      windows: [win("seven_day", 0.18, at(6, 9)), win("five_hour", 0.42, at(2, 18, 30))],
      extraUsage: { isEnabled: false, used: 0, limit: 0, currency: "USD" },
    })
    expect(sidebarRows(s, ctx)?.map((r) => r.text)).toEqual([
      "5h ███░░░░░ 42% (18:30)",
      "7d █░░░░░░░ 18% (Tue 09:00)",
      "extra off",
    ])
  })

  it("shows extra usage amounts when enabled", () => {
    const s = snap({
      windows: [win("five_hour", 0.42, null)],
      extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "USD" },
    })
    expect(sidebarRows(s, ctx)?.map((r) => r.text)).toEqual(["5h ███░░░░░ 42%", "extra $3.20/$50.00"])
  })

  it("omits the extra line when Meridian does not report extra usage", () => {
    expect(sidebarRows(snap({ windows: [win("five_hour", 0.42, null)] }), ctx)?.map((r) => r.text)).toEqual(["5h ███░░░░░ 42%"])
  })

  it("stretches and aligns the bars to the available width", () => {
    const s = snap({ windows: [win("five_hour", 0.5, at(2, 18, 30)), win("seven_day_opus", 1, at(6, 9))] })
    const rows = sidebarRows(s, { ...ctx, width: 36 })!.map((r) => r.text)
    expect(rows).toEqual([
      "5h      ██████░░░░░ 50% (18:30)     ",
      "7d opus ███████████ 100% (Tue 09:00)",
    ])
  })

  it("never shrinks the bar below a minimum", () => {
    const s = snap({ windows: [win("five_hour", 0.5, null)] })
    expect(sidebarRows(s, { ...ctx, width: 3 })?.map((r) => r.text)).toEqual(["5h ██░░ 50%"])
  })

  it("clamps the bar for out-of-range or unknown utilization", () => {
    const s = snap({ windows: [win("five_hour", 1.2, null), win("seven_day", null, null)] })
    expect(sidebarRows(s, ctx)?.map((r) => r.text)).toEqual(["5h ████████ 120%", "7d ░░░░░░░░ ?"])
  })

  it("colors rows by severity", () => {
    const s = snap({ windows: [win("five_hour", 0.85, null, "allowed_warning"), win("seven_day", 0.2, null, "rejected")] })
    expect(sidebarRows(s, ctx)?.map((r) => r.severity)).toEqual(["warning", "error"])
  })

  it("is hidden when unconfigured", () => {
    expect(sidebarRows(snap({ state: "unconfigured" }), ctx)).toBeUndefined()
  })

  it("shows muted data with as-of and the reason after Meridian stopped", () => {
    const s = snap({
      state: "error",
      error: "unreachable",
      readAt: at(2, 11, 5),
      windows: [win("five_hour", 0.9, at(2, 18, 30))],
    })
    const rows = sidebarRows(s, ctx)!
    expect(rows.map((r) => r.text)).toEqual(["5h ███████░ 90% (18:30)", "as of 11:05 · unreachable"])
    expect(rows.every((r) => r.severity === "muted")).toBe(true)
  })

  it("shows unavailable (<reason>) when no data was ever read", () => {
    expect(sidebarRows(snap({ state: "error", error: "unauthorized", readAt: null }), ctx)).toEqual([
      { text: "unavailable (unauthorized)", severity: "muted" },
    ])
  })

  it("shows as-of without an error when the data is more than 5 minutes old", () => {
    const old = snap({ readAt: NOW - 5 * 60_000 - 1, windows: [win("five_hour", 0.1, null)] })
    expect(sidebarRows(old, ctx)?.map((r) => r.text)).toEqual(["5h █░░░░░░░ 10%", "as of 11:54"])
    const fresh = snap({ readAt: NOW - 5 * 60_000, windows: [win("five_hour", 0.1, null)] })
    expect(sidebarRows(fresh, ctx)?.map((r) => r.text)).toEqual(["5h █░░░░░░░ 10%"])
  })

  it("shows a loading row before the first refresh completes", () => {
    expect(sidebarRows(snap({ state: "loading", readAt: null }), ctx)).toEqual([{ text: "loading", severity: "muted" }])
  })
})
