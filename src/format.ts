import type {FeedbackKind} from '@opencode/theme/tui'
import type { ExtraUsage, Snapshot, UsageWindow } from "./rpc.js"

export type Severity = FeedbackKind | 'muted'

export interface Segment {
  text: string
  severity: Severity
}

export interface FormatContext {
  now: number
  timeZone?: string
  /** Columns available to the sidebar rows; when set, the usage bars stretch to fill them. */
  width?: number
}

export const WARNING_THRESHOLD = 0.8
export const STALE_AFTER_MS = 5 * 60_000

const LABELS: Record<string, string> = {
  five_hour: "5h",
  seven_day: "7d",
  seven_day_opus: "7d opus",
  seven_day_sonnet: "7d sonnet",
}

export function windowLabel(type: string): string {
  return LABELS[type] ?? type
}

export function formatPercent(utilization: number | null): string {
  return utilization === null ? "?" : `${Math.round(utilization * 100)}%`
}

const DEFAULT_BAR_WIDTH = 8
const MIN_BAR_WIDTH = 4

const HOUR_MS = 3_600_000
const WINDOW_LENGTHS: Record<string, number> = {
  five_hour: 5 * HOUR_MS,
  seven_day: 7 * 24 * HOUR_MS,
  seven_day_opus: 7 * 24 * HOUR_MS,
  seven_day_sonnet: 7 * 24 * HOUR_MS,
}

/** Index of the bar cell for the elapsed share of the window, or undefined when the share is unknown. */
export function markerCell(window: UsageWindow, width: number, now: number): number | undefined {
  const length = WINDOW_LENGTHS[window.type]
  if (length === undefined || window.resetsAt === null || window.resetsAt <= now) return undefined
  const elapsed = Math.min(1, Math.max(0, (now - (window.resetsAt - length)) / length))
  return Math.min(Math.round(elapsed * width), width - 1)
}

export type PartStyle = "plain" | "fill" | "text"

export type Part = {
  text: string,
  style: PartStyle
}

export type SidebarRow = {
  severity: Severity
  parts: Part[]
}
  
export function windowSeverity(window: UsageWindow): Severity {
  if (window.status === "rejected") return "error"
  if (window.utilization === null) return "muted"
  if (window.utilization >= 1) return "error"
  if (window.utilization >= WARNING_THRESHOLD) return "warning"
  return "muted"
}

function dayKey(time: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time)
}

export function formatTime(time: number, ctx: FormatContext): string {
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: ctx.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(time)
  if (dayKey(time, ctx.timeZone) === dayKey(ctx.now, ctx.timeZone)) return clock
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, weekday: "short" }).format(time)
  return `${weekday} ${clock}`
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`
  }
}

function formatExtra(extra: ExtraUsage): string {
  return `extra ${formatMoney(extra.used, extra.currency)}/${formatMoney(extra.limit, extra.currency)}`
}

export function sortWindows(windows: readonly UsageWindow[]): UsageWindow[] {
  const rank = (type: string) => (type === "five_hour" ? 0 : type === "seven_day" ? 1 : 2)
  return windows
    .map((window, index) => ({ window, index }))
    .sort((a, b) => rank(a.window.type) - rank(b.window.type) || a.index - b.index)
    .map(({ window }) => window)
}

export function footerSegments(snapshot: Snapshot, ctx: FormatContext): Segment[] | undefined {
  if (snapshot.state === "unconfigured" || snapshot.windows.length === 0) return undefined

  const parts: Segment[] = []
  const fiveHour = snapshot.windows.find((w) => w.type === "five_hour")
  if (fiveHour) {
    const reset = fiveHour.resetsAt === null ? "" : ` (${formatTime(fiveHour.resetsAt, ctx)})`
    parts.push({
      text: `${windowLabel(fiveHour.type)} ${formatPercent(fiveHour.utilization)}${reset}`,
      severity: windowSeverity(fiveHour),
    })
  }

  for (const window of snapshot.windows) {
    if (window.type === "five_hour") continue
    const severity = windowSeverity(window)
    if (severity === "muted") continue
    parts.push({ text: `${windowLabel(window.type)} ${formatPercent(window.utilization)}`, severity })
  }

  if (snapshot.extraUsage?.isEnabled && snapshot.windows.some((w) => w.status === "rejected")) {
    parts.push({ text: formatExtra(snapshot.extraUsage), severity: "warning" })
  }

  if (parts.length === 0) return undefined

  const segments: Segment[] = []
  parts.forEach((part, index) => {
    if (index > 0) segments.push({ text: " · ", severity: "muted" })
    segments.push(part)
  })
  return segments
}

function plainRow(text: string, severity: Severity = "muted"): SidebarRow {
  return { severity, parts: [ { text, style: 'text' }] }
}

function bar(width: number, markIndex: number | undefined): string {
  return Array(width).fill(null).map((_, i) => i === markIndex ? '|' : ' ').join('');
}

export function sidebarRows(snapshot: Snapshot, ctx: FormatContext): SidebarRow[] | undefined {
  if (snapshot.state === "unconfigured") return undefined

  if (snapshot.windows.length === 0) {
    if (snapshot.state === "error") return [plainRow(`unavailable (${snapshot.error ?? "unknown"})`, 'error')]
    return [plainRow("loading")]
  }

  const degraded = snapshot.state === "error"
  const entries = sortWindows(snapshot.windows).map((window) => ({
    window,
    label: windowLabel(window.type),
    detail: formatPercent(window.utilization) + (window.resetsAt === null ? "" : ` (${formatTime(window.resetsAt, ctx)})`),
  }))
  const labelWidth = Math.max(...entries.map((e) => e.label.length)) + 1
  const detailWidth = Math.max(...entries.map((e) => e.detail.length)) + 1
  const fitted = ctx.width !== undefined
  const barWidth = fitted ? Math.max(MIN_BAR_WIDTH, ctx.width! - labelWidth - detailWidth - 2) : DEFAULT_BAR_WIDTH


  const rows: SidebarRow[] = entries.map(({ window, label, detail }) => {
    const used = window.utilization === null ? 0 : Math.min(barWidth, Math.max(0, Math.round(window.utilization * barWidth)))
    const markIndex = markerCell(window, barWidth, ctx.now) ?? -1
    const parts: Part[] = [
      { text: fitted ? label.padEnd(labelWidth) : label, style: 'text' },
      { text: bar(used, markIndex), style: 'fill' },
      { text: bar(barWidth - used, markIndex - used), style: 'plain' },
      { text: ' ' + (fitted ? detail.padEnd(detailWidth) : detail), style: 'text'},
    ]
    return { severity: windowSeverity(window), parts  }
  })

  if (snapshot.extraUsage) {
    rows.push(plainRow(snapshot.extraUsage.isEnabled ? formatExtra(snapshot.extraUsage) : "extra off"))
  }

  const stale = snapshot.readAt !== null && ctx.now - snapshot.readAt > STALE_AFTER_MS
  if (snapshot.readAt !== null && (degraded || stale)) {
    const reason = degraded && snapshot.error ? ` · ${snapshot.error}` : ""
    rows.push(plainRow(`as of ${formatTime(snapshot.readAt, ctx)}${reason}`))
  }

  return rows
}
