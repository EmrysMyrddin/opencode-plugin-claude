# Claude usage for OpenCode

An OpenCode V2 plugin that shows your Claude subscription's rate-limit usage in the TUI: a compact indicator next to the prompt and a `Claude usage` block in the session sidebar.

- **Footer**: `5h 42% (18:30)`, plus a segment for any other window at or above 80% or rejected, and `extra $x/$y` when a window is rejected and extra usage is enabled.
- **Sidebar**: every window (`5h`, `7d`, then the rest) as `5h ███░┃░░░ 42% (18:30)` with a pace marker (`┃`) at the elapsed-time position; fill past the marker means usage is ahead of an even pace, and cells after it show time left before reset. The marker is hidden when the reset time is unknown or has passed. An `extra off` / `extra $a/$b` line appears when extra usage is enabled or disabled. Before any data arrives it shows `loading`, then `unavailable (<reason>)` on failure; stale data appends `as of HH:MM · <reason>`.
- **Colors**: muted below 80%, warning from 80%, error at 100% or when a window is `rejected`.

## Requirements

Claude must go through [Meridian](https://github.com/rynfar/meridian). The plugin treats Claude as configured through Meridian when either:

1. a `meridian` provider has an http(s) base URL, or
2. the `anthropic` provider has a loopback base URL (`localhost`, `127.0.0.1`, `[::1]`).

Otherwise it reports `unconfigured` and shows nothing. The API key is read from the provider's active connection and sent only to Meridian's `GET /v1/usage/quota`.

## How it works

- **Server plugin** (`src/index.ts`): polls Meridian every 60 s and after each finished, failed or interrupted turn, and exposes the result through the `claude-usage` plugin RPC. The last good data is kept when a refresh fails.
- **TUI plugin** (`src/tui.tsx`): reads the snapshot through the RPC and renders the footer and sidebar.

### Side effect: model prices are set to zero

To hide OpenCode's built-in `$` cost (meaningless on a subscription), the server plugin zeroes every cost tier of the detected Meridian provider's models through `model.transform`. Roll back by removing the plugin from `plugins` and running `opencode service restart`. Costs already recorded for past turns are not rewritten.

## Installation

Add the repository path to `plugins` in `~/.config/opencode/opencode.json` (JSONC, trailing commas allowed), keeping any existing entries:

```jsonc
{
  "plugins": [
    "/usr/lib/node_modules/@rynfar/meridian/dist/meridian-v2",
    "/home/valentin/Dev/tools/opencode-claude-plugin"
  ]
}
```

Install dependencies once, then restart the service:

```bash
npm install
opencode service restart
opencode service status
```

The plugin should appear as active in the TUI `/plugins` dialog for both the server and TUI runtimes.

## Troubleshooting

- **Nothing shown**: check that `provider.anthropic.options.baseURL` is a loopback URL (or that a `meridian` provider exists) and that Meridian is running.
- **`unavailable (unauthorized)`**: Meridian rejected the stored key.
- **`$` still shown**: start a new turn; prices are reloaded when the plugin detects Meridian. Another plugin may be overriding the same prices.

## Development

OpenCode loads a local plugin directory by file name, not through `package.json` `exports`. It looks for `index.ts` (server), `tui.tsx` and `rpc.ts` at the repository root, which re-export from `src/`. The TUI code imports only types from `@opencode-ai/plugin`, because the host supplies its own `solid-js` and `@opentui/solid` modules at runtime.

```bash
npm test
npm run typecheck
```

Extra-usage amounts are assumed to be in minor units (cents) as returned by Anthropic and are divided by 100. This could not be confirmed against an account with extra usage enabled.
