# Design

## Context

See proposal.md for motivation; requirements are in `specs/usage-display`.

Current state:

- `sidebarRows(snapshot, ctx)` in `src/format.ts` returns `Segment[]`, one `{ text, severity }` per row. A window row is a single string such as `5h ███░░░░░ 42% (18:30)`, and `src/tui.tsx` renders each row as one `<text>` colored by severity. Every character of the row, including `░`, takes the row color.
- `FormatContext` already carries `now`, which `tui.tsx` refreshes from a 30-second clock tick. Reset times re-render on that tick, so a time-based marker can use it too.
- Meridian's `meridian status` computes its weekly pace locally from `utilization` and `resetsAt` (`computeWeeklyPace` in its CLI bundle). The window start is `resetsAt - 7d`, and its bar marker sits at `min(round(expectedPct / 100 × width), width - 1)`, taking precedence over the fill. The quota endpoint carries no pace data.
- OpenTUI `<span>` accepts `bg` as well as `fg`. The installed runtime (OpenCode 2.0.16) names the panel background `theme.background.base`, and the beta types name it `theme.background.default`. This is the same split already handled for text tokens (`base`/`default`, `muted`/`subdued`).

## Goals / Non-Goals

**Goals:**
- Keep all layout and marker math in `format.ts`, pure and unit-tested with the scenario notation (`█ ░ ┃ ╋`).
- Leave `tui.tsx` with styling only: choosing glyphs and colors per run from the theme.

**Non-Goals:**
- Pace in the footer, a pace percentage, or a run-out projection.
- A marker for windows whose length isn't known from their type.
- Changes to the snapshot, the RPC, or the server plugin.

## Decisions

### 1. Window lengths come from the window type

`format.ts` gets a table: `five_hour` → 5 h, and `seven_day`, `seven_day_opus`, `seven_day_sonnet` → 7 d. The window start is `resetsAt - length`. This matches Meridian's calculation and Anthropic's behavior: the 5-hour window starts with the first request and resets 5 hours later, so `resetsAt - 5h` is its real start.

*Alternative:* have the server plugin compute the elapsed fraction and add it to the snapshot. Rejected: it depends only on the clock and fields the TUI already has, it would go stale between polls, and it would change the RPC schema for no gain.

### 2. Marker placement follows Meridian

`elapsed = clamp((now - (resetsAt - length)) / length, 0, 1)` and `cell = min(round(elapsed × width), width - 1)`. No marker when `resetsAt` is null, when `resetsAt <= now`, or when the length is unknown. The used-cell count stays `round(utilization × width)` clamped to `0..width`, as today. The marker is placed independently and only changes how its cell is drawn.

Hiding the marker after the reset time avoids a marker pinned to the last cell on stale data, which would suggest the reset is imminent when it has already happened.

### 3. Sidebar rows become runs

The row type changes from one string to a list of runs:

```
SidebarRow = { severity: Severity, runs: Run[] }
Run        = { text: string, kind: "plain" | "fill" | "marker" | "markerOnFill" }

"5h ███░┃░░░ 42% (18:30)"  ->
  plain "5h " | fill "███" | plain "░" | marker "┃" | plain "░░░ 42% (18:30)"
```

`format.ts` writes fill runs as `█` and markers as `┃`, so a row reads correctly when its texts are joined. The extra-usage, as-of, loading, and unavailable rows are one `plain` run. Consecutive cells of the same kind are merged into one run, which keeps the number of spans small (at most five for a window row).

Tests turn a row into the scenario notation with a small helper that maps `markerOnFill` to `╋` and joins the other runs' text. Existing sidebar tests switch to that helper and to a fixed `now` where the expected rows change.

*Alternative:* keep `Segment` rows and have `tui.tsx` parse the bar out of the string. Rejected: fragile, and it moves layout knowledge into the untested TUI file.

### 4. TUI styling per run

| Run kind | Row color available | Rendered as |
|---|---|---|
| `plain` | - | text, `fg` = row color |
| `fill` | yes | spaces, `bg` = row color |
| `fill` | no | `█`, default `fg` |
| `marker` | - | `┃`, `fg` = base text |
| `markerOnFill` | yes, and panel background resolved | `┃`, `fg` = panel background, `bg` = row color |
| `markerOnFill` | otherwise | `┃`, `fg` = base text |

The panel background resolves as `theme.background.base ?? theme.background.default`, in a `panelColor` helper next to `baseColor` and `severityColor`. Each window row is one `<text wrapMode="none">` with a `<span>` per run. The sidebar box keeps its width measurement.

Unused cells keep the row color, as today, so warning and error rows keep their color across the whole bar.

*Alternative:* keep `█` for fill and use `bg` only on the marker cell when it lands on the fill. Rejected: same multi-span rows, but a background-filled cell next to `█` glyphs can show line gaps in some fonts, so the notch cell would look different from the fill around it.

### 5. No new timer

The 30-second `now` tick already re-renders the sidebar, which satisfies "at least once per minute". On a 36-column sidebar the 5-hour bar has about 15 cells, about 20 minutes each, so the tick is more than enough.

## Risks / Trade-offs

- [The sidebar may sit on a surface other than `background.base`, for example a raised one] → The notch then has a slightly different shade from the panel, but it is still clearly different from the fill. Check visually in the end-to-end task, and switch the token if it looks wrong.
- [Copying the sidebar text loses the fill, since used cells are spaces] → Accepted. The percentage stays in the text.
- [Bars are 8 cells before the width is measured, so each cell covers 12.5%] → This lasts only for the first frame. After that the bar uses the full sidebar width.
- [A future window type, or a change to a window's length, gets a wrong or missing marker] → Unknown types get no marker. The length table is one place to update.
- [Theme without a severity color] → Fill falls back to `█` (Decision 4), so usage stays visible.
