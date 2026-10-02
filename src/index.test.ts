import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CostTier, HostContext, HostEvent, ModelEditor } from "./host.js"
import plugin, { setup, zeroMeridianPrices } from "./index.js"
import type { Snapshot } from "./rpc.js"

const quotaBody = (utilization: number) => ({
  buckets: [{ type: "five_hour", status: "allowed", utilization, resetsAt: 5000, observedAt: 1000 }],
  extraUsage: null,
  sources: { oauth: { fetchedAt: 1000 + Math.round(utilization * 100) } },
})

function eventQueue(signal?: AbortSignal): { iterable: AsyncIterable<HostEvent>; push(type: string): void } {
  const buffer: HostEvent[] = []
  let wake: (() => void) | undefined
  return {
    push(type) {
      buffer.push({ type })
      wake?.()
    },
    iterable: {
      async *[Symbol.asyncIterator]() {
        while (!signal?.aborted) {
          const next = buffer.shift()
          if (next) yield next
          else await new Promise<void>((resolve) => ((wake = resolve), signal?.addEventListener("abort", () => resolve())))
        }
      },
    },
  }
}

function makeHost(providers: Record<string, unknown>) {
  const state = {
    providers,
    transform: undefined as undefined | ((editor: ModelEditor) => void),
    signal: undefined as AbortSignal | undefined,
    queue: undefined as undefined | ReturnType<typeof eventQueue>,
    emitted: [] as Snapshot[],
    disposed: [] as string[],
    reloads: 0,
    get: undefined as undefined | (() => Promise<Snapshot>),
    key: "k-secret" as string | undefined,
  }
  const ctx: HostContext = {
    rpc: {
      register: async (_definition, handlers) => {
        state.get = handlers.get
        return {
          events: {
            emit: async (_name, data) => {
              state.emitted.push(data)
            },
          },
          dispose: async () => {
            state.disposed.push("rpc")
          },
        }
      },
    },
    event: {
      subscribe: (options) => {
        state.signal = options?.signal
        state.queue = eventQueue(options?.signal)
        return state.queue.iterable
      },
    },
    integration: {
      connection: {
        active: async () => (state.key ? { type: "credential" } : undefined),
        resolve: async () => (state.key ? { type: "key", key: state.key } : undefined),
      },
    },
    provider: { get: async ({ providerID }) => state.providers[providerID] },
    model: {
      transform: async (callback) => {
        state.transform = callback
        return {
          dispose: async () => {
            state.disposed.push("model")
          },
        }
      },
      reload: async () => {
        state.reloads += 1
      },
    },
  }
  return { ctx, state }
}

const local = { settings: { baseURL: "http://localhost:3456" } }

const flush = () => vi.advanceTimersByTimeAsync(0)

describe("server plugin", () => {
  let fetchStub: ReturnType<typeof vi.fn<any[], Promise<Response>>>
  let utilization: number

  beforeEach(() => {
    vi.useFakeTimers()
    utilization = 0.3
    fetchStub = vi.fn(async () => new Response(JSON.stringify(quotaBody(utilization))))
    vi.stubGlobal("fetch", fetchStub)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("exports a plugin definition with an id and setup", () => {
    expect(plugin.id).toBe("claude-usage")
    expect(plugin.setup).toBe(setup)
  })

  it("starts polling when Meridian is detected, authenticating with the stored key", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    const cleanup = await setup(ctx)
    await flush()

    expect(fetchStub).toHaveBeenCalledTimes(1)
    const [url, init] = fetchStub.mock.calls[0]
    expect(url).toBe("http://localhost:3456/v1/usage/quota")
    expect(init.headers["x-api-key"]).toBe("k-secret")

    const snapshot = await state.get!()
    expect(snapshot).toMatchObject({ state: "ok", windows: [{ type: "five_hour", utilization: 0.3 }] })
    expect(JSON.stringify(snapshot)).not.toContain("k-secret")
    expect(state.emitted.map((s) => s.state)).toEqual(["loading", "ok"])
    await cleanup()
  })

  it("sends no request and reports unconfigured without Meridian", async () => {
    const { ctx, state } = makeHost({ anthropic: { settings: { baseURL: "https://api.anthropic.com" } } })
    const cleanup = await setup(ctx)
    await vi.advanceTimersByTimeAsync(120_000)

    expect(fetchStub).not.toHaveBeenCalled()
    expect(await state.get!()).toMatchObject({ state: "unconfigured", windows: [] })
    expect(state.emitted).toEqual([])
    await cleanup()
  })

  it("sends no credentials when OpenCode holds no key", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    state.key = undefined
    const cleanup = await setup(ctx)
    await flush()
    expect(fetchStub.mock.calls[0][1].headers["x-api-key"]).toBeUndefined()
    await cleanup()
  })

  it("emits updated only when the snapshot changes, and polls every 60 seconds", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    const cleanup = await setup(ctx)
    await flush()
    const before = state.emitted.length

    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchStub).toHaveBeenCalledTimes(2)
    expect(state.emitted).toHaveLength(before)

    utilization = 0.6
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchStub).toHaveBeenCalledTimes(3)
    expect(state.emitted).toHaveLength(before + 1)
    expect(state.emitted.at(-1)?.windows[0].utilization).toBe(0.6)
    await cleanup()
  })

  it("refreshes when a session execution succeeds, fails or is interrupted", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    const cleanup = await setup(ctx)
    await flush()
    fetchStub.mockClear()

    for (const type of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]) {
      state.queue!.push(type)
      await flush()
    }
    expect(fetchStub).toHaveBeenCalledTimes(3)

    state.queue!.push("session.execution.started")
    state.queue!.push("message.updated")
    await flush()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    await cleanup()
  })

  it("shares one request between a turn event and an in-flight refresh", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    let release!: () => void
    fetchStub.mockImplementation(
      () => new Promise<Response>((resolve) => (release = () => resolve(new Response(JSON.stringify(quotaBody(0.3)))))),
    )
    const cleanup = await setup(ctx)
    await flush()
    state.queue!.push("session.execution.succeeded")
    await flush()
    expect(fetchStub).toHaveBeenCalledTimes(1)
    release()
    await flush()
    await cleanup()
  })

  it("re-runs detection on provider and catalog events and reloads model prices", async () => {
    const { ctx, state } = makeHost({})
    const cleanup = await setup(ctx)
    await flush()
    expect(fetchStub).not.toHaveBeenCalled()
    expect((await state.get!()).state).toBe("unconfigured")

    state.providers.anthropic = local
    state.queue!.push("catalog.updated")
    await flush()
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect((await state.get!()).state).toBe("ok")
    expect(state.reloads).toBe(1)

    state.queue!.push("provider.updated")
    await flush()
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(state.reloads).toBe(1)

    delete state.providers.anthropic
    state.queue!.push("provider.updated")
    await flush()
    expect((await state.get!()).state).toBe("unconfigured")
    expect(state.reloads).toBe(2)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    await cleanup()
  })

  it("cleanup stops polling, aborts the event subscription and disposes registrations", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    const cleanup = await setup(ctx)
    await flush()
    expect(state.signal?.aborted).toBe(false)

    await cleanup()
    expect(state.signal?.aborted).toBe(true)
    expect(state.disposed.sort()).toEqual(["model", "rpc"])
    fetchStub.mockClear()
    await vi.advanceTimersByTimeAsync(180_000)
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it("prices Meridian models at zero through the registered transform, and not before detection", async () => {
    const { ctx, state } = makeHost({ anthropic: local })
    const cleanup = await setup(ctx)
    await flush()

    const editor = fakeEditor()
    state.transform!(editor)
    expect(editor.cost("anthropic", "sonnet")).toEqual([{ input: 0, output: 0, cache: { read: 0, write: 0 } }])
    expect(editor.cost("openai", "gpt")).toEqual(priced())
    await cleanup()

    const none = makeHost({})
    const cleanup2 = await setup(none.ctx)
    await flush()
    const untouched = fakeEditor()
    none.state.transform!(untouched)
    expect(untouched.cost("anthropic", "sonnet")).toEqual(priced())
    await cleanup2()
  })
})

const priced = (): CostTier[] => [{ input: 3, output: 15, cache: { read: 0.3, write: 3.75 } }]

function fakeEditor() {
  const models = [
    { providerID: "anthropic", id: "sonnet", cost: priced() },
    { providerID: "anthropic", id: "free", cost: [] as CostTier[] },
    { providerID: "openai", id: "gpt", cost: priced() },
  ]
  const editor: ModelEditor & { cost(providerID: string, id: string): readonly CostTier[] | undefined } = {
    list: (providerID) => models.filter((m) => !providerID || m.providerID === providerID),
    update: (providerID, modelID, update) => {
      const model = models.find((m) => m.providerID === providerID && m.id === modelID)
      if (model) update(model)
    },
    cost: (providerID, id) => models.find((m) => m.providerID === providerID && m.id === id)?.cost,
  }
  return editor
}

describe("zeroMeridianPrices", () => {
  it("zeroes every tier and keeps tier metadata", () => {
    const models = [
      {
        providerID: "meridian",
        id: "big",
        cost: [
          { tier: { type: "context", size: 200_000 }, input: 3, output: 15, cache: { read: 1, write: 2 } },
          { tier: { type: "context", size: 1_000_000 }, input: 6, output: 22, cache: { read: 2, write: 4 } },
        ] as CostTier[],
      },
    ]
    const editor: ModelEditor = {
      list: () => models,
      update: (_p, _m, update) => update(models[0]),
    }
    zeroMeridianPrices(editor, "meridian")
    expect(models[0].cost).toEqual([
      { tier: { type: "context", size: 200_000 }, input: 0, output: 0, cache: { read: 0, write: 0 } },
      { tier: { type: "context", size: 1_000_000 }, input: 0, output: 0, cache: { read: 0, write: 0 } },
    ])
  })

  it("does nothing without a detected provider", () => {
    const editor = fakeEditor()
    zeroMeridianPrices(editor, undefined)
    expect(editor.cost("anthropic", "sonnet")).toEqual(priced())
  })
})
