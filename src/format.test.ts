import { describe, expect, it } from "vitest"
import {
  footerSegments,
  formatMoney,
  formatPercent,
  formatTime,
  markerCell,
  sidebarRows,
  sortWindows,
  windowLabel,
  windowSeverity,
  type FormatContext,
  type SidebarRow,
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

describe("markerCell", () => {
  const now = at(2, 16, 0)

  it("places the marker at the elapsed share of the window", () => {
    expect(markerCell(win("five_hour", 0, at(2, 18, 30)), 8, now)).toBe(4)
    expect(markerCell(win("seven_day", 0, at(6, 9)), 8, now)).toBe(4)
    expect(markerCell(win("seven_day_opus", 0, at(6, 9)), 11, now)).toBe(5)
    expect(markerCell(win("seven_day_sonnet", 0, at(6, 9)), 8, now)).toBe(4)
  })

  it("clamps to the first and last cell", () => {
    expect(markerCell(win("five_hour", 0, at(2, 21, 0)), 8, now)).toBe(0)
    expect(markerCell(win("five_hour", 0, at(2, 16, 10)), 8, now)).toBe(7)
    expect(markerCell(win("five_hour", 0, at(3, 16, 0)), 8, now)).toBe(0)
  })

  it("has no marker when the reset has passed, is now, or is unknown", () => {
    expect(markerCell(win("five_hour", 0, at(2, 15, 0)), 8, now)).toBeUndefined()
    expect(markerCell(win("five_hour", 0, now), 8, now)).toBeUndefined()
    expect(markerCell(win("five_hour", 0, null), 8, now)).toBeUndefined()
  })

  it("has no marker for a window of unknown length", () => {
    expect(markerCell(win("monthly_thing", 0, at(6, 9)), 8, now)).toBeUndefined()
  })
})

describe("sidebarRows", () => {
  // Friday 16:00, matching the scenarios in the usage-display spec.
  const friday: FormatContext = { now: at(2, 16, 0), timeZone: "UTC" }
  const rowSnap = (overrides: Partial<Snapshot> = {}) => snap({ readAt: friday.now, ...overrides })

  // Bars are drawn with background colors: fill cells as █ (╋ for the marker), remaining cells as ░ (┃ for the marker).
  const cells = { fill: ["█", "╋"], plain: ["░", "┃"] } as const
  const notation = (row: SidebarRow) =>
    row.parts
      .map(({ text, style }) =>
        style === "text" ? text : [...text].map((c) => cells[style][c === "|" ? 1 : 0]).join(""),
      )
      .join("")
  const lines = (rows: SidebarRow[] | undefined) => rows?.map(notation)

  it("lists every window in order, with resets, markers, and the extra line", () => {
    const s = rowSnap({
      windows: [win("seven_day", 0.18, at(6, 9)), win("five_hour", 0.42, at(2, 18, 30))],
      extraUsage: { isEnabled: false, used: 0, limit: 0, currency: "USD" },
    })
    expect(lines(sidebarRows(s, friday))).toEqual([
      "5h███░┃░░░ 42% (18:30)",
      "7d█░░░┃░░░ 18% (Tue 09:00)",
      "extra off",
    ])
  })

  it("splits a row into label, fill, remaining and detail parts", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.42, at(2, 18, 30))] })
    expect(sidebarRows(s, friday)?.[0].parts).toEqual([
      { text: "5h", style: "text" },
      { text: "   ", style: "fill" },
      { text: " |   ", style: "plain" },
      { text: " 42% (18:30)", style: "text" },
    ])
  })

  it("shows extra usage amounts when enabled", () => {
    const s = rowSnap({
      windows: [win("five_hour", 0.42, null)],
      extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "USD" },
    })
    expect(lines(sidebarRows(s, friday))).toEqual(["5h███░░░░░ 42%", "extra $3.20/$50.00"])
  })

  it("omits the extra line when Meridian does not report extra usage", () => {
    expect(lines(sidebarRows(rowSnap({ windows: [win("five_hour", 0.42, null)] }), friday))).toEqual(["5h███░░░░░ 42%"])
  })

  it("stretches and aligns the bars to the available width", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.5, at(2, 18, 30)), win("seven_day_opus", 1, at(6, 9))] })
    expect(lines(sidebarRows(s, { ...friday, width: 36 }))).toEqual([
      "5h      █████┃░░░ 50% (18:30)      ",
      "7d opus ████╋████ 100% (Tue 09:00) ",
    ])
  })

  it("never shrinks the bar below a minimum", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.5, null)] })
    expect(lines(sidebarRows(s, { ...friday, width: 3 }))).toEqual(["5h ██░░ 50% "])
  })

  it("clamps the bar for out-of-range or unknown utilization, without markers when no reset is known", () => {
    const s = rowSnap({ windows: [win("five_hour", 1.2, null), win("seven_day", null, null)] })
    expect(lines(sidebarRows(s, friday))).toEqual(["5h████████ 120%", "7d░░░░░░░░ ?"])
  })

  it("puts the marker inside the fill when usage is ahead of pace", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.9, at(2, 18, 30), "allowed_warning")] })
    const [row] = sidebarRows(s, friday)!
    expect(notation(row)).toBe("5h████╋██░ 90% (18:30)")
    expect(row.parts.map((part) => part.style)).toEqual(["text", "fill", "plain", "text"])
  })

  it("keeps the marker on the last cell near the end of the window", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.1, at(2, 16, 10))] })
    expect(lines(sidebarRows(s, friday))).toEqual(["5h█░░░░░░┃ 10% (16:10)"])
  })

  it("hides the marker once the reset time has passed", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.4, at(2, 15, 0))] })
    expect(lines(sidebarRows(s, friday))).toEqual(["5h███░░░░░ 40% (15:00)"])
  })

  it("hides the marker for a window of unknown length", () => {
    const s = rowSnap({ windows: [win("monthly_thing", 0.25, at(6, 9))] })
    expect(lines(sidebarRows(s, friday))).toEqual(["monthly_thing██░░░░░░ 25% (Tue 09:00)"])
  })

  it("moves the marker with the clock", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.1, at(2, 18, 30))] })
    expect(lines(sidebarRows(s, { now: at(2, 14, 0), timeZone: "UTC" }))).toEqual(["5h█┃░░░░░░ 10% (18:30)"])
    expect(lines(sidebarRows(s, friday))).toEqual(["5h█░░░┃░░░ 10% (18:30)"])
  })

  it("colors rows by severity", () => {
    const s = rowSnap({ windows: [win("five_hour", 0.85, null, "allowed_warning"), win("seven_day", 0.2, null, "rejected")] })
    expect(sidebarRows(s, friday)?.map((r) => r.severity)).toEqual(["warning", "error"])
  })

  it("is hidden when unconfigured", () => {
    expect(sidebarRows(rowSnap({ state: "unconfigured" }), friday)).toBeUndefined()
  })

  it("keeps the last data with as-of and the reason after Meridian stopped", () => {
    const s = rowSnap({
      state: "error",
      error: "unreachable",
      readAt: at(2, 11, 5),
      windows: [win("five_hour", 0.9, at(2, 18, 30))],
    })
    const rows = sidebarRows(s, ctx)!
    expect(lines(rows)).toEqual(["5h╋██████░ 90% (18:30)", "as of 11:05 · unreachable"])
    expect(rows.map((r) => r.severity)).toEqual(["warning", "muted"])
  })

  it("shows unavailable (<reason>) when no data was ever read", () => {
    expect(sidebarRows(rowSnap({ state: "error", error: "unauthorized", readAt: null }), ctx)).toEqual([
      { severity: "error", parts: [{ text: "unavailable (unauthorized)", style: "text" }] },
    ])
  })

  it("shows as-of without an error when the data is more than 5 minutes old", () => {
    const old = rowSnap({ readAt: NOW - 5 * 60_000 - 1, windows: [win("five_hour", 0.1, null)] })
    expect(lines(sidebarRows(old, ctx))).toEqual(["5h█░░░░░░░ 10%", "as of 11:54"])
    const fresh = rowSnap({ readAt: NOW - 5 * 60_000, windows: [win("five_hour", 0.1, null)] })
    expect(lines(sidebarRows(fresh, ctx))).toEqual(["5h█░░░░░░░ 10%"])
  })

  it("shows a loading row before the first refresh completes", () => {
    expect(sidebarRows(rowSnap({ state: "loading", readAt: null }), ctx)).toEqual([
      { severity: "muted", parts: [{ text: "loading", style: "text" }] },
    ])
  })
})
