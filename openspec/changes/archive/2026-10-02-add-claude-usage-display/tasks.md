# Tasks

## 1. Package scaffolding

- [x] 1.1 Create `package.json` (ESM, `exports` for `.` → `src/index.ts`, `./tui` → `src/tui.tsx`, `./rpc` → `src/rpc.ts`; dependency `@opencode-ai/plugin`; peer dependencies `@opentui/core`, `@opentui/solid`, `solid-js`; dev dependencies `typescript` and `vitest`; scripts `test` and `typecheck`) and `tsconfig.json` with Solid JSX settings for OpenTUI. Verify `npm install` succeeds and `@opencode-ai/plugin` resolves
- [x] 1.2 Add a `.gitignore` for `node_modules` and verify `git status` no longer lists it

## 2. Snapshot model and RPC contract

- [x] 2.1 In `src/rpc.ts`, define the snapshot types (state, windows, extra usage, read time, error reason) and `Rpc.define({ id: "claude-usage" })` with a `get` method and an `updated` event using JSON Schema. Verify `npm run typecheck` passes
- [x] 2.2 Add a test that validates a sample `ok` snapshot and a sample `error` snapshot against the RPC output schema, and verify it passes with `npm test`

## 3. Meridian client (`usage-quota`)

- [x] 3.1 Implement Meridian detection in `src/meridian.ts` (`meridian` with any http(s) base URL first, then `anthropic` with a loopback host; base URL from `settings.baseURL`) and quota URL building (handles a trailing `/v1`, a trailing slash, query, and hash). Verify with unit tests covering localhost, 127.0.0.1, [::1], a public host, a missing base URL, and `.../v1` base URLs
- [x] 3.2 Implement the credential lookup through `integration.connection.active` and `resolve`, which returns a key string or undefined. Handle both a bare-string and a structured credential (design open question). Verify with unit tests using a stubbed context, including "no connection"
- [x] 3.3 Implement `fetchQuota(baseURL, key, signal)`, which sends `x-api-key` and `Authorization: Bearer` when a key exists, times out after 10 s, and maps failures to `unreachable`, `timeout`, `unauthorized`, `http_<status>`, and `invalid_response`. Verify with unit tests using a stubbed `fetch`, and assert that no error or result contains the key
- [x] 3.4 Implement response parsing into windows, extra usage, and `readAt` (oauth `fetchedAt` → newest `observedAt` → response time), with `no_data` when there are no buckets. Verify with unit tests built from the response shape in design.md
- [x] 3.5 Against the running Meridian, call `/v1/usage/quota` with the configured key and record whether `extraUsage.usedCredits` and `monthlyLimit` are in cents or currency units. Adjust parsing to produce currency units and add a test for that conversion. Note the finding in design.md under Open Questions, marked resolved

## 4. Poller (`usage-quota`)

- [x] 4.1 Implement `src/poller.ts`: refresh on demand with a shared in-flight promise, a 60 s unref'd interval, retention of the last good data on failure with state `error` and a reason, error cleared on success, and an `onChange` callback that fires only when the snapshot changes. Verify with unit tests using fake timers for: a single request under concurrent triggers, last-good retention, recovery, and no change notification for identical results
- [x] 4.2 Ensure `stop()` clears the interval and aborts an in-flight request. Verify with a unit test that no fetch happens after `stop()`

## 5. Server plugin wiring (`usage-quota`, `subscription-pricing`)

- [x] 5.1 In `src/index.ts`, define the server plugin: detect Meridian at setup, register the `claude-usage` RPC (`get` returns the current snapshot, the poller's `onChange` emits `updated`), and start the poller only when Meridian is detected, otherwise report `unconfigured`. Verify with a unit test using a stubbed plugin context
- [x] 5.2 Subscribe to `ctx.event.subscribe`, refreshing on `session.execution.succeeded`, `.failed`, and `.interrupted`, and re-running detection on `provider.updated` and `catalog.updated`. The cleanup aborts the subscription and stops the poller. Verify with a unit test feeding events through a stubbed async iterable
- [x] 5.3 Register the `ctx.model.transform` that zeroes every cost tier of the detected Meridian provider's models (`input`, `output`, `cache.read`, `cache.write`), leaves other providers untouched, and calls `ctx.model.reload()` when detection changes. Verify with a unit test against a stubbed editor holding Meridian and non-Meridian models

## 6. Formatting (`usage-display`)

- [x] 6.1 Implement in `src/format.ts`: window labels, percentage rounding with `?` for unknown, reset time formatting (`HH:MM` for today, otherwise `Ddd HH:MM`, local 24 h), and severity (muted, warning, error). Verify with unit tests for each scenario under "Window labels and value formatting" and "Severity colors", using a fixed clock and time zone
- [x] 6.2 Implement footer composition: the `5h <pct> (<reset>)` segment, escalation segments for other windows at or above 80% or `rejected`, the `extra <used>/<limit>` segment when a window is rejected and extra usage is enabled, and hiding for `unconfigured` or no data ever received. Verify with unit tests matching every footer scenario in `specs/usage-display/spec.md`
- [x] 6.3 Implement sidebar composition: window ordering (5h, 7d, then the rest), rows with a width-fitted usage bar and `(<reset>)`, the `extra off` and `extra <used>/<limit>` line, `as of HH:MM` when in error with data or when data is more than 5 minutes old, and `unavailable (<reason>)` when no data was ever received. Verify with unit tests matching the sidebar and degraded-state scenarios

## 7. TUI plugin (`usage-display`)

- [x] 7.1 In `src/tui.tsx`, define the TUI plugin: create the RPC client from `context.client.rpc`, load the snapshot with `get` on setup, replace a Solid signal on each `updated` event, and unsubscribe in the cleanup. Verify with `npm run typecheck`
- [x] 7.2 Append the footer indicator to `prompt.footer.status`: one `<text>` with a `<span>` per segment, colored with `theme.text.muted`, `theme.text.feedback.warning.base`, or `theme.text.feedback.error.base` (falling back to the newer `subdued`/`default` names), with `wrapMode="none"` and `flexShrink={0}`, rendering nothing when the formatter says to hide. Verify with `npm run typecheck`
- [x] 7.3 Append the `Claude usage` block to `sidebar.content` (bold header, rows colored by severity, degraded lines muted, block width measured and passed to the formatter), rendering nothing for `unconfigured`. Verify with `npm run typecheck`

## 8. Documentation and installation

- [x] 8.1 Write `README.md` covering what the plugin shows, the requirement that Claude goes through Meridian, the zero-pricing side effect and how to roll it back, and the installation entry for `plugins` in `~/.config/opencode/opencode.json`. Verify that the documented config snippet is valid JSONC and points to this repository's path
- [x] 8.2 Add the plugin path to `plugins` in `~/.config/opencode/opencode.json` (after asking the user), keeping the Meridian entry, then run `opencode service restart` and `opencode service status`. Verify the plugin is listed as active in the TUI `/plugins` dialog for both the server and TUI runtimes

## 9. End-to-end check

- [x] 9.1 In the TUI, open a session on a Claude model and send one prompt. Verify that the footer shows `5h NN% (HH:MM)` matching Meridian's `/v1/usage/quota`, that the sidebar lists all windows with bars filling the available width plus the extra line, that no `$` appears for the new session, and that the values update after the turn without user action
- [x] 9.2 Stop Meridian briefly. Verify that the sidebar shows the last data with `as of HH:MM` and `unreachable`, and that after restarting Meridian it recovers within 60 s or on the next turn
