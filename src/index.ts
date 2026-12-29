import type { HostContext, ModelEditor, ServerPlugin } from "./host.js"
import { detectMeridian, fetchQuota, resolveApiKey, type MeridianTarget } from "./meridian.js"
import { createPoller, type Poller } from "./poller.js"
import { ClaudeUsage, emptySnapshot, type Snapshot } from "./rpc.js"

const REFRESH_EVENTS = new Set(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"])
const DETECT_EVENTS = new Set(["provider.updated", "catalog.updated"])

export function zeroMeridianPrices(editor: ModelEditor, providerID: string | undefined): void {
  if (!providerID) return
  for (const model of editor.list(providerID)) {
    if (model.providerID !== providerID || model.cost.length === 0) continue
    editor.update(providerID, model.id, (draft) => {
      draft.cost = draft.cost.map((tier) => ({ ...tier, input: 0, output: 0, cache: { read: 0, write: 0 } }))
    })
  }
}

export async function setup(ctx: HostContext): Promise<() => Promise<void>> {
  const abort = new AbortController()
  let target: MeridianTarget | undefined
  let poller: Poller | undefined
  let pricedProviderID: string | undefined
  let snapshot: Snapshot = emptySnapshot("unconfigured")
  let snapshotKey = JSON.stringify(snapshot)
  let detection: Promise<void> = Promise.resolve()

  const rpc = await ctx.rpc.register(ClaudeUsage, { get: async () => snapshot })

  const setSnapshot = (next: Snapshot) => {
    const key = JSON.stringify(next)
    if (key === snapshotKey) return
    snapshot = next
    snapshotKey = key
    void rpc.events.emit("updated", next).catch(() => {})
  }

  const applyDetection = async (initial: boolean) => {
    const next = await detectMeridian((providerID) => ctx.provider.get({ providerID }))
    if (abort.signal.aborted) return
    if (next?.providerID === target?.providerID && next?.baseURL === target?.baseURL) return

    target = next
    poller?.stop()
    poller = undefined

    if (next) {
      const current = createPoller({
        fetch: async (signal) =>
          fetchQuota(next.baseURL, await resolveApiKey(ctx.integration, next.providerID), { signal }),
        onChange: setSnapshot,
      })
      poller = current
      setSnapshot(current.snapshot())
      current.start()
    } else {
      setSnapshot(emptySnapshot("unconfigured"))
    }

    if (pricedProviderID !== next?.providerID) {
      pricedProviderID = next?.providerID
      if (!initial) await ctx.model.reload()
    }
  }

  const detect = (initial = false) => {
    detection = detection.then(() => applyDetection(initial)).catch(() => {})
    return detection
  }

  // const pricing = await ctx.model.transform((editor) => zeroMeridianPrices(editor, pricedProviderID))

  await detect(true)

  void (async () => {
    for await (const event of ctx.event.subscribe({ signal: abort.signal })) {
      if (REFRESH_EVENTS.has(event.type)) void poller?.refresh()
      else if (DETECT_EVENTS.has(event.type)) void detect()
    }
  })().catch(() => {})

  return async () => {
    abort.abort()
    poller?.stop()
    poller = undefined
    await Promise.allSettled([
      rpc.dispose(),
      // pricing.dispose()
    ])
  }
}

const plugin: ServerPlugin = { id: "claude-usage", setup }

export default plugin
