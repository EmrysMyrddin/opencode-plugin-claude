import { describe, expect, it, vi } from "vitest"
import {
  buildQuotaURL,
  detectMeridian,
  fetchQuota,
  parseQuota,
  resolveApiKey,
  type IntegrationLookup,
} from "./meridian.js"

const provider = (baseURL?: string) => ({ settings: baseURL === undefined ? {} : { baseURL } })
const lookup = (providers: Record<string, unknown>) => async (id: string) => providers[id]

describe("detectMeridian", () => {
  it.each(["http://localhost:3456", "http://127.0.0.1:3456", "http://[::1]:3456", "http://localhost:3456/v1"])(
    "treats anthropic at %s as Meridian",
    async (baseURL) => {
      expect(await detectMeridian(lookup({ anthropic: provider(baseURL) }))).toEqual({
        providerID: "anthropic",
        baseURL,
      })
    },
  )

  it("ignores anthropic on a public host or without a base URL", async () => {
    expect(await detectMeridian(lookup({ anthropic: provider("https://api.anthropic.com") }))).toBeUndefined()
    expect(await detectMeridian(lookup({ anthropic: provider() }))).toBeUndefined()
    expect(await detectMeridian(lookup({}))).toBeUndefined()
  })

  it("does not match a loopback name that is only part of another host", async () => {
    expect(await detectMeridian(lookup({ anthropic: provider("https://localhost.evil.example") }))).toBeUndefined()
  })

  it("accepts a meridian provider on any http(s) host and prefers it", async () => {
    const result = await detectMeridian(
      lookup({ meridian: provider("https://meridian.example.com"), anthropic: provider("http://localhost:3456") }),
    )
    expect(result).toEqual({ providerID: "meridian", baseURL: "https://meridian.example.com" })
  })

  it("rejects non-http meridian URLs and falls through", async () => {
    const result = await detectMeridian(
      lookup({ meridian: provider("ftp://x"), anthropic: provider("http://localhost:3456") }),
    )
    expect(result?.providerID).toBe("anthropic")
  })

  it("reads settings from a wrapped { data } response and survives lookup failures", async () => {
    expect(
      await detectMeridian(lookup({ anthropic: { data: provider("http://localhost:3456") } })),
    ).toMatchObject({ providerID: "anthropic" })
    const throwing = async () => {
      throw new Error("provider not found")
    }
    expect(await detectMeridian(throwing)).toBeUndefined()
  })
})

describe("buildQuotaURL", () => {
  it.each([
    ["http://localhost:3456", "http://localhost:3456/v1/usage/quota"],
    ["http://localhost:3456/", "http://localhost:3456/v1/usage/quota"],
    ["http://localhost:3456/v1", "http://localhost:3456/v1/usage/quota"],
    ["http://localhost:3456/v1/", "http://localhost:3456/v1/usage/quota"],
    ["http://127.0.0.1:3456?x=1#frag", "http://127.0.0.1:3456/v1/usage/quota"],
    ["http://[::1]:3456/v1?x=1", "http://[::1]:3456/v1/usage/quota"],
    ["https://proxy.example.com/meridian", "https://proxy.example.com/meridian/v1/usage/quota"],
  ])("%s -> %s", (input, expected) => {
    expect(buildQuotaURL(input)).toBe(expected)
  })
})

describe("resolveApiKey", () => {
  const integration = (active: unknown, resolved: unknown): IntegrationLookup => ({
    connection: { active: async () => active, resolve: async () => resolved },
  })

  it("returns the key of a structured key credential", async () => {
    expect(await resolveApiKey(integration({ type: "credential" }, { type: "key", key: "k-1" }), "anthropic")).toBe(
      "k-1",
    )
  })

  it("accepts a bare string credential", async () => {
    expect(await resolveApiKey(integration({}, "k-2"), "anthropic")).toBe("k-2")
  })

  it("returns undefined without a connection, for oauth credentials, and on errors", async () => {
    expect(await resolveApiKey(integration(undefined, undefined), "anthropic")).toBeUndefined()
    expect(
      await resolveApiKey(integration({}, { type: "oauth", access: "a", refresh: "r", expires: 1 }), "anthropic"),
    ).toBeUndefined()
    expect(await resolveApiKey(integration({}, undefined), "anthropic")).toBeUndefined()
    const failing: IntegrationLookup = {
      connection: {
        active: async () => {
          throw new Error("boom")
        },
        resolve: async () => undefined,
      },
    }
    expect(await resolveApiKey(failing, "anthropic")).toBeUndefined()
  })

  it("asks for the connection of the given provider", async () => {
    const active = vi.fn(async () => undefined)
    await resolveApiKey({ connection: { active, resolve: async () => undefined } }, "meridian")
    expect(active).toHaveBeenCalledWith("meridian")
  })
})

const liveShape = {
  profile: null,
  buckets: [
    {
      type: "five_hour",
      status: "allowed",
      utilization: 0.28,
      resetsAt: 1790947799811,
      isUsingOverage: false,
      observedAt: 1790945840931,
    },
    { type: "seven_day", status: "allowed", utilization: 0.07, resetsAt: 1791439199811, observedAt: 1790945900000 },
  ],
  extraUsage: { isEnabled: false, monthlyLimit: 0, usedCredits: 0, utilization: null, currency: "USD" },
  sources: { oauth: { fetchedAt: 1790945840931 }, sdk: { entryCount: 1 } },
  asOf: 1790945840931,
}

describe("parseQuota", () => {
  it("parses windows, extra usage and the oauth read time", () => {
    const result = parseQuota(liveShape, 5)
    expect(result).toEqual({
      ok: true,
      quota: {
        windows: [
          { type: "five_hour", status: "allowed", utilization: 0.28, resetsAt: 1790947799811 },
          { type: "seven_day", status: "allowed", utilization: 0.07, resetsAt: 1791439199811 },
        ],
        extraUsage: { isEnabled: false, used: 0, limit: 0, currency: "USD" },
        readAt: 1790945840931,
      },
    })
  })

  it("falls back to the newest observedAt, then to the response time", () => {
    const noOauth = { ...liveShape, sources: { oauth: null, sdk: { entryCount: 1 } } }
    expect(parseQuota(noOauth, 5)).toMatchObject({ ok: true, quota: { readAt: 1790945900000 } })
    const noObserved = {
      buckets: [{ type: "five_hour", status: "allowed", utilization: 0.1, resetsAt: null }],
    }
    expect(parseQuota(noObserved, 77)).toMatchObject({ ok: true, quota: { readAt: 77, extraUsage: null } })
  })

  it("converts extra usage from minor units to currency units", () => {
    const result = parseQuota(
      { ...liveShape, extraUsage: { isEnabled: true, monthlyLimit: 5000, usedCredits: 320, currency: "EUR" } },
      5,
    )
    expect(result).toMatchObject({ ok: true, quota: { extraUsage: { isEnabled: true, used: 3.2, limit: 50, currency: "EUR" } } })
  })

  it("defaults the currency to USD", () => {
    const result = parseQuota({ ...liveShape, extraUsage: { isEnabled: true, monthlyLimit: 100, usedCredits: 1 } }, 5)
    expect(result).toMatchObject({ ok: true, quota: { extraUsage: { currency: "USD" } } })
  })

  it("keeps null for unknown utilization and reset, and skips malformed buckets", () => {
    const result = parseQuota(
      { buckets: [{ type: "five_hour", utilization: null, resetsAt: null }, null, { status: "x" }, { type: 3 }] },
      5,
    )
    expect(result).toMatchObject({
      ok: true,
      quota: { windows: [{ type: "five_hour", status: "allowed", utilization: null, resetsAt: null }] },
    })
  })

  it("reports no_data when there are no usable buckets", () => {
    expect(parseQuota({ buckets: [] }, 5)).toEqual({ ok: false, reason: "no_data" })
    expect(parseQuota({ buckets: [{ nope: true }] }, 5)).toEqual({ ok: false, reason: "no_data" })
  })

  it("reports invalid_response for other shapes", () => {
    expect(parseQuota(null, 5)).toEqual({ ok: false, reason: "invalid_response" })
    expect(parseQuota([], 5)).toEqual({ ok: false, reason: "invalid_response" })
    expect(parseQuota({ buckets: "x" }, 5)).toEqual({ ok: false, reason: "invalid_response" })
  })
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

describe("fetchQuota", () => {
  const KEY = "sk-secret-key-123"

  it("requests the quota URL with both auth headers", async () => {
    const stub = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json(liveShape))
    const result = await fetchQuota("http://localhost:3456", KEY, { fetch: stub as typeof fetch })
    expect(result.ok).toBe(true)
    const [url, init] = stub.mock.calls[0]
    expect(url).toBe("http://localhost:3456/v1/usage/quota")
    const headers = init?.headers as Record<string, string>
    expect(headers["x-api-key"]).toBe(KEY)
    expect(headers["authorization"]).toBe(`Bearer ${KEY}`)
  })

  it("sends no credentials without a key", async () => {
    const stub = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json(liveShape))
    await fetchQuota("http://localhost:3456", undefined, { fetch: stub as typeof fetch })
    const headers = stub.mock.calls[0][1]?.headers as Record<string, string>
    expect(headers["x-api-key"]).toBeUndefined()
    expect(headers["authorization"]).toBeUndefined()
  })

  it("maps 401 to unauthorized without leaking the key", async () => {
    const result = await fetchQuota("http://localhost:3456", KEY, {
      fetch: (async () => new Response(`bad key ${KEY}`, { status: 401 })) as typeof fetch,
    })
    expect(result).toEqual({ ok: false, reason: "unauthorized" })
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it("maps other statuses to http_<status>", async () => {
    const result = await fetchQuota("http://localhost:3456", KEY, {
      fetch: (async () => new Response("", { status: 503 })) as typeof fetch,
    })
    expect(result).toEqual({ ok: false, reason: "http_503" })
  })

  it("maps connection errors to unreachable without leaking the key", async () => {
    const result = await fetchQuota("http://localhost:3456", KEY, {
      fetch: (async () => {
        throw new TypeError(`fetch failed for key ${KEY}`)
      }) as typeof fetch,
    })
    expect(result).toEqual({ ok: false, reason: "unreachable" })
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it("maps an unparseable body and a bad shape to invalid_response", async () => {
    expect(
      await fetchQuota("http://localhost:3456", KEY, { fetch: (async () => new Response("<html>")) as typeof fetch }),
    ).toEqual({ ok: false, reason: "invalid_response" })
    expect(
      await fetchQuota("http://localhost:3456", KEY, { fetch: (async () => json({ nope: 1 })) as typeof fetch }),
    ).toEqual({ ok: false, reason: "invalid_response" })
  })

  it("reports no_data for an empty bucket list", async () => {
    expect(
      await fetchQuota("http://localhost:3456", KEY, { fetch: (async () => json({ buckets: [] })) as typeof fetch }),
    ).toEqual({ ok: false, reason: "no_data" })
  })

  const hanging = ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
    })) as typeof fetch

  it("times out", async () => {
    const result = await fetchQuota("http://localhost:3456", KEY, { fetch: hanging, timeoutMs: 20 })
    expect(result).toEqual({ ok: false, reason: "timeout" })
  })

  it("reports aborted when the caller's signal fires", async () => {
    const controller = new AbortController()
    const pending = fetchQuota("http://localhost:3456", KEY, { fetch: hanging, signal: controller.signal })
    controller.abort()
    expect(await pending).toEqual({ ok: false, reason: "aborted" })
  })

  it("does not call fetch when already aborted", async () => {
    const stub = vi.fn()
    const controller = new AbortController()
    controller.abort()
    const result = await fetchQuota("http://localhost:3456", KEY, { fetch: stub, signal: controller.signal })
    expect(result).toEqual({ ok: false, reason: "aborted" })
    expect(stub).not.toHaveBeenCalled()
  })
})
