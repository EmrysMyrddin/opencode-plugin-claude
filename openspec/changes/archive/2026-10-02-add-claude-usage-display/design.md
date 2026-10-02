# Design

## Context

See proposal.md for motivation; requirements are in `specs/usage-quota`, `specs/subscription-pricing`, and `specs/usage-display`.

Current state, observed on this machine (OpenCode v2.0.16, Meridian 1.77.1):

- The repository is empty apart from OpenSpec scaffolding; this change creates the whole package.
- `~/.config/opencode/opencode.json` sets `provider.anthropic.options.baseURL` to `http://localhost:3456` and loads Meridian's own V2 plugin (`/usr/lib/node_modules/@rynfar/meridian/dist/meridian-v2`). The `anthropic` integration holds one stored credential connection. Meridian runs with `MERIDIAN_API_KEY` set, so its routes reject unauthenticated requests with HTTP 401.
- Meridian serves `GET /v1/usage/quota` (and `/v1/usage/quota/all`). The response is `{ profile, buckets[], extraUsage, sources: { oauth: { fetchedAt } | null, sdk: { entryCount } }, asOf }`. Each bucket is `{ type, status, utilization (0..1 | null), resetsAt (epoch ms | null), isUsingOverage, overageStatus, ... , observedAt }`. Meridian merges Anthropic's OAuth usage endpoint with the Agent SDK's rate-limit events, caches the upstream call for 30 s per profile, and backs off after upstream 429s.
- Meridian's own plugin identifies a Meridian provider as either `meridian`, or `anthropic` with a loopback base URL. It reads the base URL from `provider.get(...).settings.baseURL`.
- The built-in TUI shows session cost in two internal TUI plugins, both gated on `session.cost(id) > 0`:
  - `opencode.prompt.footer`, appended to `prompt.footer`: `… · <tokens> (<pct>) · $x.xx · ctrl+p commands`.
  - `opencode.sidebar.context`, appended to `sidebar.content`: `Context / N tokens / N% used / $x.xx spent`.
- Session cost is stored server-side in `session.info.cost`, accumulated per step from the model's prices when the response arrives. The TUI only reads it.
- The prompt footer row lays out `prompt.footer.status` on the left (it grows, and already hosts the running spinner and `/btw`) followed by the `prompt.footer` contributions on the right.

## Goals / Non-Goals

**Goals:**
- Use public V2 plugin APIs only. Don't depend on internal TUI plugin code or IDs.
- Run a single poller per OpenCode server, regardless of how many TUIs are attached.
- Need no plugin options for the setup on this machine.

**Non-Goals:**
- Placing the indicator exactly where the `$` used to be. That would mean replacing `prompt.footer` and re-implementing the built-in footer.
- Selecting a Meridian profile. The plugin always shows Meridian's active profile, which is what `/v1/usage/quota` returns without a `profile` query.
- Calling Anthropic's OAuth usage endpoint directly, or reading `~/.claude/.credentials.json`.

## Decisions

### 1. One package with a server entry and a TUI entry

```
package.json      exports "." -> src/index.ts, "./tui" -> src/tui.tsx, "./rpc" -> src/rpc.ts
src/rpc.ts        Rpc.define({ id: "claude-usage", methods: { get }, events: { updated } }) + snapshot types
src/meridian.ts   provider detection, URL building, key resolution, response parsing (pure where possible)
src/poller.ts     refresh scheduling, in-flight sharing, timeout, last-good retention, change detection
src/index.ts      Plugin.define: wires detection, pricing transform, poller, RPC, event subscription
src/format.ts     labels, percentages, reset times, severity, footer composition (pure)
src/tui.tsx       Plugin.define (tui): RPC client, snapshot signal, footer + sidebar slots
```

Load it with a path entry in the global `plugins` list. OpenCode picks up the `./tui` export automatically when the package is loaded as a server plugin.

*Alternative:* a TUI-only plugin that fetches Meridian itself. Rejected for three reasons. The TUI context has no clean access to the provider credential. Each attached TUI would poll separately. And the cost change needs a server plugin anyway.

### 2. The server owns fetching, and the TUI gets data over plugin RPC

The server plugin registers the `claude-usage` RPC. `get` returns the current snapshot. The `updated` event carries the full snapshot, which keeps the TUI stateless: it calls `get` on setup, then replaces its signal on each event. Change detection compares a stable serialization of the snapshot without `asOf`, so the 60-second poll doesn't emit events when nothing changed.

*Alternative:* the TUI polls `get` on its own timer. Rejected because the event gives instant updates after a turn at no extra cost.

### 3. Meridian discovery mirrors Meridian's own plugin

Check `meridian` first, using any `http(s)` base URL, then `anthropic` with a loopback host. Read the base URL through `ctx.provider.get({ providerID })`, taking `settings.baseURL`. Build the quota URL the way Meridian builds its models URL: strip the query and hash, ensure a trailing `/`, then append `usage/quota` if the path already ends in `v1/`, or `v1/usage/quota` otherwise.

Re-run detection when a `provider.updated` or `catalog.updated` event arrives, because provider settings can resolve after plugin setup. Meridian's plugin polls for the same reason.

### 4. Authenticate with the stored integration credential

The key comes from `ctx.integration.connection.active(providerID)` then `ctx.integration.connection.resolve(connection)`. Send it both as `x-api-key` and as `Authorization: Bearer`, which are the two forms Meridian's `requireAuth` accepts. Resolve the credential on every refresh instead of caching it, so key rotation takes effect without a restart. If there is no connection or the credential can't be resolved, send no credentials. Meridian without `MERIDIAN_API_KEY` still works, and with a key it produces the specified `unauthorized` state.

*Alternative:* a plugin option or `MERIDIAN_API_KEY` in OpenCode's environment. Rejected as the default because the key is already stored in OpenCode. A fallback can be added later without changing the specs.

### 5. Normalize Meridian's response into the snapshot

- `windows`: every bucket with a string `type`, keeping `utilization`, `resetsAt`, and `status`.
- `extraUsage`: `{ isEnabled, usedCredits, monthlyLimit, currency }` when present.
- `readAt`: `sources.oauth.fetchedAt` when present, otherwise the newest `observedAt`, otherwise the response time.
- Zero buckets → state `error`, reason `no_data`.
- Error reasons by failure: connection refused or DNS → `unreachable`, abort after 10 s → `timeout`, 401 → `unauthorized`, any other non-2xx → `http_<status>`, JSON or shape mismatch → `invalid_response`.

Validate shape by hand, with type guards in the style of `isRecord`, instead of a schema library. The payload is small, and this avoids a dependency.

### 6. Refresh scheduling

The poller keeps an in-flight promise that concurrent triggers share. The triggers are:
- setup
- a 60-second `setInterval`, unref'd
- `session.execution.succeeded`, `session.execution.failed`, and `session.execution.interrupted`, read from `ctx.event.subscribe`

Cleanup aborts the event subscription, clears the interval, and aborts any in-flight fetch. There is no client-side backoff, because Meridian already rate-limits its upstream and a localhost request every 60 s is cheap.

### 7. Hide the `$` by pricing Meridian models at zero

Register `ctx.model.transform` to replace the `cost` array of every model whose `providerID` is the detected Meridian provider, setting each tier to `{ ...tier, input: 0, output: 0, cache: { read: 0, write: 0 } }`. If the array is empty, leave it unchanged, since it already prices at zero. The transform reads the detected provider ID from a variable that it captures. When detection changes, update that variable and call `ctx.model.reload()`.

The built-in footer and sidebar then hide `$` on their own, because their condition is `cost > 0`. Disposing the registration on unload restores the prices, which is the transform system's documented behavior.

*Alternatives:* replace the `prompt.footer` slot, or deactivate `opencode.prompt.footer` and `opencode.sidebar.context` and re-implement them. Rejected: both copy internal code that changes between releases, and `replace` also removes other plugins' footer contributions.

### 8. TUI rendering

- Snapshot state lives in a Solid signal. Setup calls `client.rpc(ClaudeUsage).get()`, and `events.on("updated")` replaces the signal. The unsubscribe goes in the plugin cleanup.
- **Footer:** `ui.slot({ append: "prompt.footer.status", render })`. The render returns `null` when the spec says to hide the indicator. Otherwise it returns a single `<text>` with one `<span>` per segment, colored by severity, and `wrapMode="none"` and `flexShrink={0}`, matching the built-in `/btw` contribution.
- **Sidebar:** `ui.slot({ append: "sidebar.content", render })`, with a bold `Claude usage` header like the built-in `Context` block. Window rows are sorted 5h, 7d, then the rest in Meridian's order. The block box is `width="100%"`; its measured width (`ref` plus `onSizeChange`) is passed to `sidebarRows` as `FormatContext.width`. `format.ts` sizes the bar to the columns left after the widest label and the widest percentage-and-reset text, and rows render with `wrapMode="none"`.
- **Colors:** `theme.text.muted` for normal values, `theme.text.feedback.warning.base` for the warning band, and `theme.text.feedback.error.base` for the error band. The built-in MCP sidebar uses the same tokens.
- **Currency:** formatted with `Intl.NumberFormat(undefined, { style: "currency", currency })`, defaulting to `USD` when Meridian doesn't report a currency.
- All formatting lives in `format.ts`, which is pure and unit-tested against the spec scenarios.

## Risks / Trade-offs

- [`/v1/usage/quota` is Meridian-internal and could change shape] → Strict parsing that degrades to `invalid_response` instead of throwing. The sidebar shows the reason, so a break is visible, not silent.
- [Anthropic's OAuth usage endpoint is undocumented] → Meridian absorbs this. The plugin only depends on Meridian's normalized buckets.
- [Zero pricing removes the "API-equivalent value" signal for all future sessions on Meridian models] → Accepted by the user. Disabling the plugin restores the prices for new turns.
- [Extra usage costs real money while OpenCode shows no `$`] → The footer escalates to show `extra used/limit` when a window is rejected and extra usage is enabled (see specs).
- [The plugin runs before the provider settings resolve, so detection misses Meridian] → Detection re-runs on provider and catalog events (Decision 3).
- [Indicator placement on the left of the footer may feel wrong in daily use] → Accepted for now and to be revisited after use. Moving it doesn't change the server side.
- [`@opencode/plugin` package naming] → Meridian's bundle imports `@opencode-ai/plugin`, but the V2 docs name `@opencode/plugin`. Follow the docs, and confirm the package resolves when installing.

## Migration Plan

1. Install dependencies and run the unit tests.
2. Add the repository path to `plugins` in `~/.config/opencode/opencode.json`, keeping the Meridian entry.
3. Restart the background service with `opencode service restart`, then reopen the TUI.
4. Verify the indicator in the prompt footer and the sidebar block, and verify that a new turn on a Claude model adds no `$`.

Rollback: remove the plugin entry and restart the service. Prices for new turns go back to the originals. Sessions created while the plugin was active keep a cost of zero for those turns.

## Open Questions

- ~~What unit does Meridian use for `extraUsage.usedCredits` and `monthlyLimit`?~~ Partially resolved: the live `/v1/usage/quota` response has `extraUsage` `{isEnabled:false, monthlyLimit:0, usedCredits:0, utilization:null, currency:"USD"}` because extra usage is disabled on this account, so the unit cannot be observed. Meridian passes Anthropic's values through, which are minor units, so `meridian.ts` divides by 100 (`EXTRA_USAGE_MINOR_UNIT_DIVISOR`) and a test covers the conversion. Re-check if an account with extra usage enabled becomes available.
- ~~Does `ctx.integration.connection.resolve` return a bare string or a structured credential?~~ Resolved: a structured value `{type:"key", key}` (or an OAuth credential). `resolveApiKey` extracts the key from either shape and also tolerates a bare string.
- ~~`@opencode/plugin` package naming~~ Resolved: the package is `@opencode-ai/plugin` (published as `@opencode-ai/plugin@beta`; no stable 2.x types exist). The server plugin uses its own structural host types in `src/host.ts`.
- Theme token names differ between the installed 2.0.16 runtime (`text.base`, `text.muted`, `text.feedback.<kind>.base`) and the beta types (`text.default`, `text.subdued`, `text.feedback.<kind>.default`). The TUI picks whichever exists at runtime.
