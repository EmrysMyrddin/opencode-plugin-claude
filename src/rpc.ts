import { Rpc } from "@opencode-ai/plugin/rpc"

export type SnapshotState = "unconfigured" | "loading" | "ok" | "error"

export type ErrorReason =
  | "unreachable"
  | "timeout"
  | "unauthorized"
  | "invalid_response"
  | "no_data"
  | `http_${number}`

export interface UsageWindow {
  type: string
  status: string
  utilization: number | null
  resetsAt: number | null
}

export interface ExtraUsage {
  isEnabled: boolean
  used: number
  limit: number
  currency: string
}

export interface Snapshot {
  state: SnapshotState
  windows: UsageWindow[]
  extraUsage: ExtraUsage | null
  readAt: number | null
  error: string | null
}

const nullableNumber = { type: ["number", "null"] } as const

export const snapshotSchema = {
  type: "object",
  properties: {
    state: { type: "string", enum: ["unconfigured", "loading", "ok", "error"] },
    windows: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string" },
          status: { type: "string" },
          utilization: nullableNumber,
          resetsAt: nullableNumber,
        },
        required: ["type", "status", "utilization", "resetsAt"],
        additionalProperties: false,
      },
    },
    extraUsage: {
      type: ["object", "null"],
      properties: {
        isEnabled: { type: "boolean" },
        used: { type: "number" },
        limit: { type: "number" },
        currency: { type: "string" },
      },
      required: ["isEnabled", "used", "limit", "currency"],
      additionalProperties: false,
    },
    readAt: nullableNumber,
    error: { type: ["string", "null"] },
  },
  required: ["state", "windows", "extraUsage", "readAt", "error"],
  additionalProperties: false,
} as const

export const ClaudeUsage = Rpc.define({
  id: "claude-usage",
  methods: {
    get: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: snapshotSchema,
    },
  },
  events: {
    updated: { schema: snapshotSchema },
  },
})

const STATES: readonly unknown[] = ["unconfigured", "loading", "ok", "error"]

export function parseSnapshot(value: unknown): Snapshot | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const v = value as Record<string, unknown>
  if (!STATES.includes(v.state) || !Array.isArray(v.windows)) return undefined
  return value as Snapshot
}

export function emptySnapshot(state: SnapshotState, error: string | null = null): Snapshot {
  return { state, windows: [], extraUsage: null, readAt: null, error }
}
