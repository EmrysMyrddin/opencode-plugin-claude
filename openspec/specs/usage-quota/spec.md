# usage-quota Specification

## Purpose

Keeps an up-to-date snapshot of the Claude subscription's rate-limit usage, read from the local Meridian proxy, and makes it available to OpenCode clients.

## Requirements

### Requirement: Meridian discovery
The server plugin SHALL treat a provider as Meridian when it is the `meridian` provider with an `http` or `https` base URL, or the `anthropic` provider with a base URL whose host is `localhost`, `127.0.0.1`, or `[::1]`. When no provider qualifies, the plugin SHALL perform no network requests and SHALL report the snapshot state as `unconfigured`.

#### Scenario: Anthropic provider pointed at a local proxy
- **WHEN** the `anthropic` provider's base URL is `http://localhost:3456`
- **THEN** the plugin uses `http://localhost:3456` as the Meridian base URL

#### Scenario: Anthropic provider pointed at the public API
- **WHEN** the `anthropic` provider has no base URL or a base URL on a non-local host, and no `meridian` provider is configured
- **THEN** the plugin makes no quota requests and reports the state `unconfigured`

### Requirement: Authenticated quota requests
The plugin SHALL request `GET <base URL>/v1/usage/quota` and SHALL authenticate with the API key OpenCode holds for the selected provider. When OpenCode holds no key for that provider, the plugin SHALL send the request without credentials. The key SHALL NOT appear in the snapshot, in RPC responses or events, or in logs.

#### Scenario: Meridian requires a key
- **WHEN** Meridian is configured with an API key and OpenCode holds that key for the provider
- **THEN** the quota request succeeds and produces a snapshot

#### Scenario: Key rejected
- **WHEN** Meridian answers the quota request with HTTP 401
- **THEN** the snapshot reports the error reason `unauthorized` and no key material is included in it

### Requirement: Refresh schedule
The plugin SHALL refresh the snapshot once when it starts, every 60 seconds while it is loaded, and whenever a session finishes executing. Refreshes requested while one is in flight SHALL share that request instead of starting another. Each request SHALL time out after 10 seconds. Polling SHALL stop when the plugin unloads.

#### Scenario: Turn completes
- **WHEN** a session execution succeeds, fails, or is interrupted
- **THEN** the plugin refreshes the snapshot without waiting for the next 60-second tick

#### Scenario: Concurrent triggers
- **WHEN** a turn completes while a periodic refresh is still in flight
- **THEN** only one request is sent to Meridian

### Requirement: Snapshot content
A snapshot SHALL contain a state (`unconfigured`, `loading`, `ok`, or `error`), the list of rate-limit windows reported by Meridian, the extra-usage information when Meridian reports it, the time the data was read, and an error reason when the latest refresh failed. Each window SHALL carry its type (such as `five_hour` or `seven_day`), its utilization as a fraction from 0 to 1 or null when unknown, its reset time in epoch milliseconds or null, and its status (`allowed`, `allowed_warning`, or `rejected`).

#### Scenario: Successful refresh
- **WHEN** Meridian returns buckets for `five_hour` and `seven_day`
- **THEN** the snapshot state is `ok` and it contains both windows with their utilization, reset time, and status

#### Scenario: Meridian has no data yet
- **WHEN** Meridian answers successfully but reports no buckets
- **THEN** the snapshot state is `error` with reason `no_data`

### Requirement: Failure keeps last known data
When a refresh fails (connection refused, timeout, non-success HTTP status, or an unparseable body), the plugin SHALL keep the windows and extra usage from the last successful refresh, keep that refresh's read time, set the state to `error`, and record a reason (`unreachable`, `timeout`, `unauthorized`, `http_<status>`, or `invalid_response`). The next successful refresh SHALL clear the error.

#### Scenario: Meridian stops
- **WHEN** a refresh fails because the connection is refused after an earlier successful refresh
- **THEN** the snapshot keeps the earlier windows and read time, and reports state `error` with reason `unreachable`

#### Scenario: Recovery
- **WHEN** a refresh succeeds after a failed one
- **THEN** the snapshot state is `ok` and no error reason is reported

### Requirement: Snapshot access over RPC
The plugin SHALL expose an RPC with a `get` method that returns the current snapshot, and an `updated` event emitted with the new snapshot whenever its content changes. The event SHALL NOT be emitted when a refresh produces a snapshot identical to the previous one.

#### Scenario: Client starts after the plugin
- **WHEN** a TUI connects after the plugin has already refreshed
- **THEN** calling `get` returns the latest snapshot immediately, without waiting for a new refresh

#### Scenario: Usage changes
- **WHEN** a refresh produces a different utilization for any window
- **THEN** subscribers receive an `updated` event containing the new snapshot
