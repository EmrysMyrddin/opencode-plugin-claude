# Proposal

## Why

OpenCode is used here with Claude only through the Meridian proxy, which bills against a Claude subscription. The TUI still shows a per-session dollar cost computed from API list prices, which says nothing about what actually limits work: the subscription's 5-hour and weekly rate-limit windows. Today the only way to see those is to leave OpenCode (Claude Code's statusline, claude.ai, or Meridian's dashboard).

## What Changes

- New OpenCode V2 plugin package in this repository, exposing a server entry (`.`) and a TUI entry (`./tui`).
- The server plugin locates Meridian from the configured `anthropic` (or `meridian`) provider, polls Meridian's `GET /v1/usage/quota`, and publishes the latest snapshot to clients through a plugin RPC (`get` method and `updated` event).
- The server plugin sets the price of models served through Meridian to zero, so OpenCode's built-in `$` session cost no longer appears for new usage on those models.
- The TUI plugin shows a compact indicator in the prompt footer status area: the 5-hour utilization and its reset time (e.g. `5h 42% (18:30)`), escalating to include any other window that reaches the warning threshold, and extra-usage spend when overage is active.
- The TUI plugin adds a "Claude usage" block to the session sidebar listing every reported window with utilization and reset time, extra-usage state, and freshness/error state.
- Non-goals: support for Claude setups without Meridian, multi-profile selection UI, notifications/toasts, and reproducing the built-in footer to put the indicator exactly where the `$` used to be.

## Capabilities

### New Capabilities
- `usage-quota`: Discovering Meridian, polling its quota endpoint, normalizing the snapshot (windows, extra usage, freshness, errors), and serving it to clients via RPC.
- `subscription-pricing`: Zeroing model cost for Meridian-served models so OpenCode stops reporting API-equivalent dollar spend for them.
- `usage-display`: Rendering the quota snapshot in the TUI prompt footer status area and the session sidebar, including thresholds, escalation, and degraded states.

### Modified Capabilities
<!-- None: the project has no existing specs. -->

## Impact

- New code: `package.json`, `src/index.ts` (server plugin), `src/tui.tsx` (TUI plugin), a shared RPC definition and snapshot types, plus tests.
- Dependencies: `@opencode/plugin`; peer dependencies `@opentui/core`, `@opentui/solid`, `solid-js` for the TUI entry.
- User configuration: one path entry added to `plugins` in `~/.config/opencode/opencode.json`, next to the existing Meridian plugin.
- Runtime: one additional request to the local Meridian proxy roughly every 60 seconds and after each finished turn. Meridian already caches its upstream call for 30 seconds.
- Behavior change visible to the user: sessions on Meridian-served models no longer accumulate a dollar cost; sessions created before installing the plugin keep their recorded cost.
