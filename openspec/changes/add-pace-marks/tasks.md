# Tasks

## 1. Bar model and marker (`format.ts`)

- [x] 1.1 Add the window-length table (`five_hour` 5 h; `seven_day`, `seven_day_opus`, `seven_day_sonnet` 7 d) and a marker-cell function: `elapsed` clamped to 0..1, cell `min(round(elapsed × width), width - 1)`, no marker for an unknown length, a null `resetsAt`, or `resetsAt <= now`. Verify with unit tests for a cell in the middle, a clamp at the first and last cell, a reset that has passed, a null reset, and an unknown type
- [x] 1.2 Change `sidebarRows` to return `{ severity, runs }` rows with `plain`, `fill`, `marker`, and `markerOnFill` runs, merging adjacent cells of the same kind. Non-window rows (extra, as of, loading, unavailable) become one `plain` run. Keep the existing alignment and width rules. Verify `npm run typecheck` passes
- [x] 1.3 Update `src/format.test.ts`: add a helper that writes a row in the spec notation (`█ ░ ┃ ╋`), move the existing sidebar tests to it with a fixed `now`, and add tests for every scenario in the "Sidebar usage block" requirement of `specs/usage-display/spec.md` (full snapshot, fitted width, out-of-range, ahead of pace, near the end, reset passed, unknown length, marker follows the clock). Verify `npm test` passes

## 2. Rendering (`tui.tsx`)

- [x] 2.1 Add a `panelColor` helper (`background.base`, then `background.default`) and render each window row as one `<text wrapMode="none">` with a `<span>` per run, styled as in design.md Decision 4, including the `█` and base-text fallbacks. Verify `npm run typecheck` passes
- [x] 2.2 Update the sidebar description in `README.md` to the current row format and describe the elapsed-time marker and what fill past it means. Verify the README matches the rows `format.ts` produces for the full-snapshot scenario

## 3. End-to-end check

- [ ] 3.1 Restart the service with `opencode service restart` and open a session. Verify that the 5h and 7d bars show the marker at the elapsed position matching `meridian status` (the `pace` marker for 7d), that a marker on a used cell shows as a notch in the fill and stays readable against the sidebar background, that warning or error rows keep their color, and that the marker moves after a few minutes without a new turn
