# Spec Delta

## MODIFIED Requirements

### Requirement: Sidebar usage block
The TUI SHALL add a `Claude usage` block to the session sidebar listing every window in the snapshot, in the order 5h, 7d, then the remaining windows, each with its label, a usage bar, its percentage, and `(<reset>)` when known, using the same reset format as the footer. When the sidebar width is known, the bars SHALL stretch to fill it, with labels and percentages padded so that all bars are aligned, and SHALL never be narrower than 4 cells; before the width is known, bars SHALL be 8 cells wide. A bar of N cells SHALL show `round(utilization × N)` used cells, clamped to 0..N, and no used cells when the utilization is unknown. Used cells SHALL be drawn as the row's color in the background; when the theme does not provide that color, used cells SHALL be drawn as `█` in the default text color instead. Unused cells SHALL be drawn as `░` in the row's color.

For windows of known length (`five_hour`: 5 hours; `seven_day`, `seven_day_opus`, `seven_day_sonnet`: 7 days), the bar SHALL show an elapsed-time marker `┃` in the cell at index `round(elapsed × N)`, clamped to 0..N−1. `elapsed` is the fraction of the window between its start (reset time minus window length) and the current time, clamped to 0..1. The marker replaces the cell's glyph but does not change whether the cell counts as used. On an unused cell the marker SHALL be drawn in the theme's base text color. On a used cell it SHALL be drawn in the panel background color over the row-colored background, or in the base text color when either color is not available. The marker SHALL NOT be shown when the reset time is unknown, when the reset time is at or before the current time, or for windows of unknown length. The marker SHALL move as time passes, at least once per minute, without waiting for a new snapshot.

The block SHALL include an extra-usage line showing `extra off` when extra usage is disabled, or `extra <used>/<limit>` when enabled. The block SHALL NOT be shown when the snapshot state is `unconfigured`.

In the scenarios below, bars are written with `█` for a used cell, `░` for an unused cell, `┃` for a marker on an unused cell, and `╋` for a marker on a used cell. Times are local, and the current time is Friday 16:00 unless stated otherwise.

#### Scenario: Full snapshot
- **WHEN** the snapshot has 5h at 42% resetting 18:30, 7d at 18% resetting Tue 09:00, and extra usage disabled
- **THEN** the sidebar block lists `5h ███░┃░░░ 42% (18:30)`, `7d █░░░┃░░░ 18% (Tue 09:00)`, and `extra off`

#### Scenario: Bar fits the sidebar width
- **WHEN** the sidebar is 36 columns wide and the snapshot has 5h at 50% resetting 18:30 and 7d opus at 100% resetting Tue 09:00
- **THEN** the rows read `5h      ██████┃░░░░ 50% (18:30)` and `7d opus █████╋█████ 100% (Tue 09:00)`

#### Scenario: Out-of-range utilization
- **WHEN** the 5h utilization is 1.2 and the 7d utilization is unknown, and neither reset time is known
- **THEN** the 5h bar is full with `120%` and the 7d bar is empty with `?`, and neither bar has a marker

#### Scenario: Usage ahead of pace
- **WHEN** the 5h window is at 90% resetting at 18:30, half of the window having elapsed
- **THEN** the row reads `5h ████╋██░ 90% (18:30)`, the marker showing as a notch inside the fill

#### Scenario: Marker near the end of the window
- **WHEN** the 5h window is at 10% resetting at 16:10
- **THEN** the row reads `5h █░░░░░░┃ 10% (16:10)`, the marker staying on the last cell

#### Scenario: Reset time already passed
- **WHEN** the 5h window is at 40% with a reset time of 15:00, before the current time
- **THEN** the row reads `5h ███░░░░░ 40% (15:00)` with no marker

#### Scenario: Window of unknown length
- **WHEN** the snapshot has a `monthly_thing` window at 25% resetting Tue 09:00
- **THEN** its row reads `monthly_thing ██░░░░░░ 25% (Tue 09:00)` with no marker

#### Scenario: Marker follows the clock
- **WHEN** the 5h window resets at 18:30 and no new snapshot arrives between 14:00 and 16:00
- **THEN** the marker moves from the cell for 10% elapsed to the cell for 50% elapsed

#### Scenario: Colors of a warning row
- **WHEN** the 5h window is at 85% with status `allowed_warning`
- **THEN** its used cells have the warning color as background, its unused cells, label, and percentage are in the warning color, a marker on an unused cell is in the base text color, and a marker on a used cell is in the panel background color

#### Scenario: Fill color unavailable
- **WHEN** the theme provides no color for the row's severity
- **THEN** used cells are drawn as `█` in the default text color, so the usage remains visible
