import type { QuotaResult } from "./meridian.js"
import { emptySnapshot, type Snapshot } from "./rpc.js"

export const POLL_INTERVAL_MS = 60_000

export interface PollerOptions {
  fetch: (signal: AbortSignal) => Promise<QuotaResult>
  onChange: (snapshot: Snapshot) => void
  intervalMs?: number
}

export interface Poller {
  start(): void
  stop(): void
  refresh(): Promise<void>
  snapshot(): Snapshot
}

export function createPoller(options: PollerOptions): Poller {
  const { fetch, onChange, intervalMs = POLL_INTERVAL_MS } = options
  let current: Snapshot = emptySnapshot("loading")
  let currentKey = JSON.stringify(current)
  let lastGood: Pick<Snapshot, "windows" | "extraUsage" | "readAt"> | undefined
  let inFlight: Promise<void> | undefined
  let controller: AbortController | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let stopped = false

  const publish = (next: Snapshot) => {
    const key = JSON.stringify(next)
    current = next
    if (key === currentKey) return
    currentKey = key
    onChange(next)
  }

  const run = async (signal: AbortSignal) => {
    let result: QuotaResult
    try {
      result = await fetch(signal)
    } catch {
      result = { ok: false, reason: signal.aborted ? "aborted" : "unreachable" }
    }
    if (stopped || signal.aborted) return
    if (result.ok) {
      lastGood = result.quota
      publish({ state: "ok", ...result.quota, error: null })
    } else if (result.reason !== "aborted") {
      publish({
        state: "error",
        windows: lastGood?.windows ?? [],
        extraUsage: lastGood?.extraUsage ?? null,
        readAt: lastGood?.readAt ?? null,
        error: result.reason,
      })
    }
  }

  const refresh = () => {
    if (stopped) return Promise.resolve()
    if (inFlight) return inFlight
    const ctl = new AbortController()
    controller = ctl
    const pending = run(ctl.signal).finally(() => {
      if (inFlight === pending) {
        inFlight = undefined
        controller = undefined
      }
    })
    inFlight = pending
    return pending
  }

  return {
    start() {
      if (stopped || timer) return
      void refresh()
      timer = setInterval(() => void refresh(), intervalMs)
      timer.unref?.()
    },
    stop() {
      stopped = true
      if (timer) clearInterval(timer)
      timer = undefined
      controller?.abort()
    },
    refresh,
    snapshot: () => current,
  }
}
