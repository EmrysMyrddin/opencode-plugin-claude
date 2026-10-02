/** @jsxImportSource @opentui/solid */
import type { Plugin } from "@opencode-ai/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import { footerSegments, sidebarRows, type Severity } from "./format.js"
import { ClaudeUsage, emptySnapshot, parseSnapshot, type Snapshot } from "./rpc.js"

const CLOCK_TICK_MS = 30_000

type Tone = { base?: unknown; default?: unknown }
type ThemeShape = {
  text?: {
    base?: unknown
    default?: unknown
    muted?: unknown
    subdued?: unknown
    feedback?: Record<string, Tone | undefined>
  }
}

interface ViewProps {
  theme: unknown
  snapshot: () => Snapshot
  now: () => number
}

// Released hosts name tokens text.base/muted/feedback.<kind>.base; newer builds renamed them to default/subdued.
function severityColor(theme: unknown, severity: Severity): any {
  const text = (theme as ThemeShape).text
  if (!text) return undefined
  if (severity === "muted") return text.muted ?? text.subdued
  const tone = text.feedback?.[severity]
  return tone?.base ?? tone?.default
}

function baseColor(theme: unknown): any {
  const text = (theme as ThemeShape).text
  return text?.base ?? text?.default
}

function Footer(props: ViewProps) {
  const segments = () => footerSegments(props.snapshot(), { now: props.now() })
  return (
    <Show when={segments()}>
      {(list) => (
        <text wrapMode="none" flexShrink={0}>
          <For each={list()}>
            {(segment) => <span style={{ fg: severityColor(props.theme, segment.severity) }}>{segment.text}</span>}
          </For>
        </text>
      )}
    </Show>
  )
}

function Sidebar(props: ViewProps) {
  const [width, setWidth] = createSignal<number>()
  const rows = () => sidebarRows(props.snapshot(), { now: props.now(), width: width() })
  return (
    <Show when={rows()}>
      {(list) => (
        <box
          flexDirection="column"
          flexShrink={0}
          width="100%"
          ref={(box: { width: number }) => setWidth(box.width || undefined)}
          onSizeChange={function (this: { width: number }) {
            setWidth(this.width || undefined)
          }}
        >
          <text fg={baseColor(props.theme)}>
            <b>Claude usage</b>
          </text>
          <For each={list()}>
            {(row) => (
              <text wrapMode="none" fg={severityColor(props.theme, row.severity)}>
                {row.text}
              </text>
            )}
          </For>
        </box>
      )}
    </Show>
  )
}

// Only type imports from @opencode-ai/plugin: the host injects its own runtime modules for TUI plugins.
const plugin: Plugin.Definition = {
  id: "claude-usage",
  setup(context) {
    const rpc = context.client.rpc(ClaudeUsage)
    const [snapshot, setSnapshot] = createSignal<Snapshot>(emptySnapshot("unconfigured"))
    const [now, setNow] = createSignal(Date.now())

    const abort = new AbortController()
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
    timer.unref?.()

    const accept = (value: unknown) => {
      const parsed = parseSnapshot(value)
      if (parsed) setSnapshot(parsed)
    }

    const unsubscribe = rpc.events.on("updated", (event) => accept(event.data), { signal: abort.signal })
    // The server may not have registered the RPC yet; stay hidden until an update arrives.
    void rpc.get({}, { signal: abort.signal }).then(accept, () => undefined)

    const view = { theme: context.theme, snapshot, now }
    const disposeFooter = context.ui.slot({
      append: "prompt.footer.status",
      render: () => <Footer {...view} />,
    })
    const disposeSidebar = context.ui.slot({
      append: "sidebar.content",
      render: () => <Sidebar {...view} />,
    })

    return () => {
      abort.abort()
      clearInterval(timer)
      unsubscribe()
      disposeFooter()
      disposeSidebar()
    }
  },
}

export default plugin
