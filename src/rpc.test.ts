import Ajv from "ajv"
import { describe, expect, it } from "vitest"
import { ClaudeUsage, emptySnapshot, parseSnapshot, type Snapshot } from "./rpc.js"

const ajv = new Ajv({ strict: false })
const validateOutput = ajv.compile(ClaudeUsage.methods.get.output as object)
const validateEvent = ajv.compile(ClaudeUsage.events.updated.schema as object)

const ok: Snapshot = {
  state: "ok",
  windows: [
    { type: "five_hour", status: "allowed", utilization: 0.42, resetsAt: 1790947799811 },
    { type: "seven_day", status: "allowed_warning", utilization: null, resetsAt: null },
  ],
  extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "USD" },
  readAt: 1790945840931,
  error: null,
}

const error: Snapshot = { ...ok, state: "error", error: "http_503" }

describe("claude-usage RPC", () => {
  it("is registered under the claude-usage id with get and updated", () => {
    expect(ClaudeUsage.id).toBe("claude-usage")
    expect(Object.keys(ClaudeUsage.methods)).toEqual(["get"])
    expect(Object.keys(ClaudeUsage.events)).toEqual(["updated"])
  })

  it("accepts an ok snapshot", () => {
    expect(validateOutput(ok)).toBe(true)
    expect(validateEvent(ok)).toBe(true)
  })

  it("accepts an error snapshot that keeps last-known data", () => {
    expect(validateOutput(error)).toBe(true)
  })

  it("accepts unconfigured, loading and a snapshot without extra usage", () => {
    expect(validateOutput(emptySnapshot("unconfigured"))).toBe(true)
    expect(validateOutput(emptySnapshot("loading"))).toBe(true)
    expect(validateOutput({ ...ok, extraUsage: null })).toBe(true)
  })

  it("rejects shapes that break the contract", () => {
    expect(validateOutput({ ...ok, state: "weird" })).toBe(false)
    expect(validateOutput({ ...ok, windows: [{ type: "five_hour" }] })).toBe(false)
    expect(validateOutput({ ...ok, readAt: "now" })).toBe(false)
    expect(validateOutput({ ...ok, apiKey: "secret" })).toBe(false)
  })

  it("parseSnapshot narrows valid values and rejects others", () => {
    expect(parseSnapshot(ok)).toEqual(ok)
    expect(parseSnapshot(null)).toBeUndefined()
    expect(parseSnapshot({ state: "ok" })).toBeUndefined()
    expect(parseSnapshot({ state: "nope", windows: [] })).toBeUndefined()
  })
})
