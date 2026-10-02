import type { ErrorReason, ExtraUsage, UsageWindow } from "./rpc.js"

export interface MeridianTarget {
  providerID: "meridian" | "anthropic"
  baseURL: string
}

export interface Quota {
  windows: UsageWindow[]
  extraUsage: ExtraUsage | null
  readAt: number
}

export type QuotaResult = { ok: true; quota: Quota } | { ok: false; reason: ErrorReason | "aborted" }

export interface IntegrationLookup {
  connection: {
    active(integrationID: string): Promise<unknown>
    resolve(connection: any): Promise<unknown>
  }
}

export const QUOTA_TIMEOUT_MS = 10_000

// Anthropic reports extra-usage amounts in minor units (cents); Meridian passes them through unchanged.
export const EXTRA_USAGE_MINOR_UNIT_DIVISOR = 100

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseURL(value: unknown): URL | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}

function isLoopback(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"
}

function baseURLOf(provider: unknown): string | undefined {
  if (!isRecord(provider)) return undefined
  const info = isRecord(provider.data) ? provider.data : provider
  if (!isRecord(info.settings)) return undefined
  const baseURL = info.settings.baseURL
  return typeof baseURL === "string" ? baseURL : undefined
}

export async function detectMeridian(
  getProvider: (providerID: string) => Promise<unknown>,
): Promise<MeridianTarget | undefined> {
  const read = async (providerID: string) => {
    try {
      return baseURLOf(await getProvider(providerID))
    } catch {
      return undefined
    }
  }

  const meridian = await read("meridian")
  if (parseURL(meridian)) return { providerID: "meridian", baseURL: meridian! }

  const anthropic = await read("anthropic")
  const url = parseURL(anthropic)
  if (url && isLoopback(url)) return { providerID: "anthropic", baseURL: anthropic! }

  return undefined
}

export function buildQuotaURL(baseURL: string): string {
  const url = new URL(baseURL)
  url.search = ""
  url.hash = ""
  if (!url.pathname.endsWith("/")) url.pathname += "/"
  const endpoint = /(?:^|\/)v1\/$/.test(url.pathname) ? "usage/quota" : "v1/usage/quota"
  return new URL(endpoint, url).toString()
}

export async function resolveApiKey(
  integration: IntegrationLookup,
  providerID: string,
): Promise<string | undefined> {
  try {
    const connection = await integration.connection.active(providerID)
    if (!connection) return undefined
    const credential = await integration.connection.resolve(connection)
    if (typeof credential === "string") return credential || undefined
    if (isRecord(credential) && credential.type === "key" && typeof credential.key === "string") {
      return credential.key || undefined
    }
    return undefined
  } catch {
    return undefined
  }
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function parseQuota(
  data: unknown,
  now: number = Date.now(),
): { ok: true; quota: Quota } | { ok: false; reason: "invalid_response" | "no_data" } {
  if (!isRecord(data) || !Array.isArray(data.buckets)) return { ok: false, reason: "invalid_response" }

  const windows: UsageWindow[] = []
  let newestObserved: number | undefined
  for (const bucket of data.buckets) {
    if (!isRecord(bucket) || typeof bucket.type !== "string" || bucket.type.length === 0) continue
    windows.push({
      type: bucket.type,
      status: typeof bucket.status === "string" ? bucket.status : "allowed",
      utilization: finite(bucket.utilization) ?? null,
      resetsAt: finite(bucket.resetsAt) ?? null,
    })
    const observed = finite(bucket.observedAt)
    if (observed !== undefined && (newestObserved === undefined || observed > newestObserved)) {
      newestObserved = observed
    }
  }
  if (windows.length === 0) return { ok: false, reason: "no_data" }

  let extraUsage: ExtraUsage | null = null
  if (isRecord(data.extraUsage)) {
    const extra = data.extraUsage
    extraUsage = {
      isEnabled: extra.isEnabled === true,
      used: (finite(extra.usedCredits) ?? 0) / EXTRA_USAGE_MINOR_UNIT_DIVISOR,
      limit: (finite(extra.monthlyLimit) ?? 0) / EXTRA_USAGE_MINOR_UNIT_DIVISOR,
      currency: typeof extra.currency === "string" && extra.currency ? extra.currency : "USD",
    }
  }

  const oauthFetchedAt =
    isRecord(data.sources) && isRecord(data.sources.oauth) ? finite(data.sources.oauth.fetchedAt) : undefined

  return { ok: true, quota: { windows, extraUsage, readAt: oauthFetchedAt ?? newestObserved ?? now } }
}

export interface FetchQuotaOptions {
  signal?: AbortSignal
  timeoutMs?: number
  fetch?: typeof fetch
  now?: () => number
}

export async function fetchQuota(
  baseURL: string,
  apiKey: string | undefined,
  options: FetchQuotaOptions = {},
): Promise<QuotaResult> {
  const { signal, timeoutMs = QUOTA_TIMEOUT_MS, fetch: fetchImpl = globalThis.fetch, now = Date.now } = options
  if (signal?.aborted) return { ok: false, reason: "aborted" }

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort, { once: true })

  const headers: Record<string, string> = { accept: "application/json" }
  if (apiKey) {
    headers["x-api-key"] = apiKey
    headers["authorization"] = `Bearer ${apiKey}`
  }

  const failure = (): QuotaResult => {
    if (signal?.aborted) return { ok: false, reason: "aborted" }
    return { ok: false, reason: timedOut ? "timeout" : "unreachable" }
  }

  try {
    let response: Response
    try {
      response = await fetchImpl(buildQuotaURL(baseURL), { method: "GET", headers, signal: controller.signal })
    } catch {
      return failure()
    }

    if (response.status === 401) return { ok: false, reason: "unauthorized" }
    if (!response.ok) return { ok: false, reason: `http_${response.status}` }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      return controller.signal.aborted ? failure() : { ok: false, reason: "invalid_response" }
    }
    return parseQuota(body, now())
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
}
