import type { IntegrationLookup } from "./meridian.js"
import type { ClaudeUsage, Snapshot } from "./rpc.js"

export interface Registration {
  dispose(): Promise<void>
}

export interface CostTier {
  input: number
  output: number
  cache: { read: number; write: number }
  [key: string]: unknown
}

export interface ModelDraft {
  cost: CostTier[]
}

export interface ModelEditor {
  list(providerID?: string): readonly { providerID: string; id: string; cost: readonly CostTier[] }[]
  update(providerID: string, modelID: string, update: (model: ModelDraft) => void): void
}

export interface HostEvent {
  type: string
}

/** The subset of the OpenCode V2 plugin context this plugin uses. */
export interface HostContext {
  rpc: {
    register(
      definition: typeof ClaudeUsage,
      handlers: { get: () => Promise<Snapshot> },
    ): Promise<Registration & { events: { emit(name: "updated", data: Snapshot): Promise<void> } }>
  }
  event: { subscribe(options?: { signal?: AbortSignal }): AsyncIterable<HostEvent> }
  integration: IntegrationLookup
  provider: { get(input: { providerID: string }): Promise<unknown> }
  model: {
    transform(callback: (editor: ModelEditor) => void): Promise<Registration>
    reload(): Promise<void>
  }
}

export interface ServerPlugin {
  readonly id: string
  readonly setup: (context: HostContext) => Promise<() => Promise<void>>
}
