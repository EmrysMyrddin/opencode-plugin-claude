import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Quota, QuotaResult } from "./meridian.js"
import { createPoller, POLL_INTERVAL_MS, type Poller } from "./poller.js"
import type { Snapshot } from "./rpc.js"

const quota = (utilization: number, readAt = 1000): Quota => ({
  windows: [{ type: "five_hour", status: "allowed", utilization, resetsAt: 5000 }],
  extraUsage: null,
  readAt,
})
const good = (utilization: number, readAt?: number): QuotaResult => ({ ok: true, quota: quota(utilization, readAt) })

function setup(results: QuotaResult[]) {
  const queue = [...results]
  const fetch = vi.fn(async (_signal: AbortSignal) => queue.shift() ?? good(0.5))
  const changes: Snapshot[] = []
  const poller = createPoller({ fetch, onChange: (s) => changes.push(s) })
  return { fetch, changes, poller, queue }
}

describe("poller", () => {
  let poller: Poller | undefined

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    poller?.stop()
    vi.useRealTimers()
  })

  it("starts as loading and publishes the first successful snapshot", async () => {
    const ctx = setup([good(0.4)])
    poller = ctx.poller
    expect(poller.snapshot()).toMatchObject({ state: "loading", windows: [] })
    poller.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctx.changes).toHaveLength(1)
    expect(ctx.changes[0]).toMatchObject({ state: "ok", error: null, readAt: 1000 })
    expect(poller.snapshot()).toBe(ctx.changes[0])
  })

  it("refreshes every 60 seconds", async () => {
    const ctx = setup([])
    poller = ctx.poller
    poller.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctx.fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(ctx.fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(ctx.fetch).toHaveBeenCalledTimes(3)
  })

  it("sends a single request for concurrent triggers", async () => {
    let release!: (r: QuotaResult) => void
    const fetch = vi.fn(() => new Promise<QuotaResult>((resolve) => (release = resolve)))
    poller = createPoller({ fetch, onChange: () => {} })
    const a = poller.refresh()
    const b = poller.refresh()
    expect(a).toBe(b)
    expect(fetch).toHaveBeenCalledTimes(1)
    release(good(0.1))
    await Promise.all([a, b])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("keeps the last good data on failure and recovers", async () => {
    const ctx = setup([good(0.4, 1000), { ok: false, reason: "unreachable" }, good(0.5, 2000)])
    poller = ctx.poller
    await poller.refresh()
    await poller.refresh()
    expect(poller.snapshot()).toMatchObject({
      state: "error",
      error: "unreachable",
      readAt: 1000,
      windows: [{ type: "five_hour", utilization: 0.4 }],
    })
    await poller.refresh()
    expect(poller.snapshot()).toMatchObject({ state: "ok", error: null, readAt: 2000 })
    expect(ctx.changes.map((s) => s.state)).toEqual(["ok", "error", "ok"])
  })

  it("reports an error with empty data when nothing ever succeeded", async () => {
    const ctx = setup([{ ok: false, reason: "unauthorized" }])
    poller = ctx.poller
    await poller.refresh()
    expect(poller.snapshot()).toMatchObject({ state: "error", error: "unauthorized", windows: [], readAt: null })
  })

  it("treats a throwing fetch as unreachable", async () => {
    const onChange = vi.fn()
    poller = createPoller({
      fetch: async () => {
        throw new Error("boom")
      },
      onChange,
    })
    await poller.refresh()
    expect(poller.snapshot()).toMatchObject({ state: "error", error: "unreachable" })
  })

  it("does not notify when the snapshot is identical", async () => {
    const ctx = setup([good(0.4), good(0.4), good(0.4), good(0.41)])
    poller = ctx.poller
    await poller.refresh()
    await poller.refresh()
    await poller.refresh()
    expect(ctx.changes).toHaveLength(1)
    await poller.refresh()
    expect(ctx.changes).toHaveLength(2)
    expect(ctx.changes[1].windows[0].utilization).toBe(0.41)
  })

  it("passes the newly built snapshot to onChange", async () => {
    const ctx = setup([good(0.4), good(0.9)])
    poller = ctx.poller
    await poller.refresh()
    await poller.refresh()
    expect(ctx.changes[1].windows[0].utilization).toBe(0.9)
  })

  it("stop() clears the interval, aborts the in-flight request and ignores its result", async () => {
    let signal!: AbortSignal
    const fetch = vi.fn((s: AbortSignal) => {
      signal = s
      return new Promise<QuotaResult>((resolve) => s.addEventListener("abort", () => resolve(good(0.9))))
    })
    const onChange = vi.fn()
    poller = createPoller({ fetch, onChange })
    poller.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    poller.stop()
    expect(signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
    expect(fetch).toHaveBeenCalledTimes(1)
    await poller.refresh()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it("ignores an aborted result without publishing an error", async () => {
    const ctx = setup([{ ok: false, reason: "aborted" }])
    poller = ctx.poller
    await poller.refresh()
    expect(ctx.changes).toHaveLength(0)
    expect(poller.snapshot().state).toBe("loading")
  })
})
