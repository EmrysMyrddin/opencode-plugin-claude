# Proposal

## Why

The sidebar shows how much of each rate-limit window has been used, but not whether that usage is fast or slow for the time already spent in the window. 10% of the weekly window is fine on day 2 and worrying on day 1. Meridian's `meridian status` answers this with a pace line. A marker on the existing bars gives the same quick read, and also shows when the window resets, without adding lines to a narrow sidebar.

## What Changes

- Each sidebar usage bar for a window of known length (`five_hour`: 5 hours; `seven_day`, `seven_day_opus`, `seven_day_sonnet`: 7 days) gets a marker at the cell for the fraction of the window that has elapsed. Fill past the marker means usage is ahead of an even pace; the cells after the marker show the time left before reset.
- The marker is hidden when the reset time is unknown or has already passed, and for windows of unknown length.
- Used cells are drawn as a background color instead of a `█` glyph, so a cell can be both used and marked. A marker on a used cell looks like a notch cut into the fill. When the fill color cannot be resolved from the theme, used cells fall back to `█`.
- The footer indicator, the snapshot, the RPC contract, and polling do not change. No new rows or text are added to the sidebar.

## Capabilities

### New Capabilities
<!-- None. -->

### Modified Capabilities
- `usage-display`: The "Sidebar usage block" requirement changes how bars are drawn (background-colored fill, elapsed-time marker) and adds scenarios for marker placement and hiding.

## Impact

- Code: `src/format.ts` (window lengths, marker computation, sidebar rows described as styled bar runs instead of one string), `src/tui.tsx` (render each bar run as a `<span>` with `fg`/`bg`, resolve the background color token), and `src/format.test.ts`.
- The sidebar redraws the marker on the TUI's existing 30-second clock tick. No extra requests to Meridian.
- Docs: the sidebar description in `README.md`.
- No dependency, configuration, or server-side change.
