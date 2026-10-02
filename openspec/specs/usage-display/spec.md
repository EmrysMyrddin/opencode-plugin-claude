# usage-display Specification

## Purpose

Shows the Claude subscription's rate-limit usage inside the OpenCode TUI: a compact indicator next to the prompt and a detailed block in the session sidebar.

## Requirements

### Requirement: Window labels and value formatting
The TUI SHALL label windows as `5h` for `five_hour`, `7d` for `seven_day`, `7d opus` for `seven_day_opus`, `7d sonnet` for `seven_day_sonnet`, and with the raw window type otherwise. Utilization SHALL be shown as a whole percentage rounded to the nearest integer, or `?` when unknown. A reset time SHALL be shown as `HH:MM` in local 24-hour time when it falls on the current local day, and as a three-letter weekday followed by `HH:MM` otherwise.

#### Scenario: Reset later today
- **WHEN** the 5-hour window resets today at 18:30 local time and its utilization is 0.424
- **THEN** it is shown as `5h 42%` with reset `18:30`

#### Scenario: Reset on another day
- **WHEN** the weekly window resets next Tuesday at 09:00 local time
- **THEN** its reset is shown as `Tue 09:00`

### Requirement: Severity colors
Each displayed window SHALL use the theme's muted text color below 80% utilization, the warning color from 80% up to but excluding 100%, and the error color at 100% or more or when the window's status is `rejected`.

#### Scenario: Near the limit
- **WHEN** a window's utilization is 0.85 and its status is `allowed_warning`
- **THEN** that window is displayed in the warning color

#### Scenario: Limit reached
- **WHEN** a window's status is `rejected`
- **THEN** that window is displayed in the error color regardless of its utilization value

### Requirement: Prompt footer indicator
The TUI SHALL show an indicator in the prompt footer status area containing the 5-hour window as `5h <percent> (<reset>)`, omitting the parenthesized reset when the reset time is unknown. Any other window at or above 80% utilization, or with status `rejected`, SHALL be appended after a ` · ` separator as `<label> <percent>`. The indicator SHALL NOT be shown when the snapshot state is `unconfigured` or when no window data has ever been received.

#### Scenario: Normal usage
- **WHEN** the 5-hour window is at 42% resetting at 18:30 and the weekly window is at 18%
- **THEN** the footer indicator reads `5h 42% (18:30)`

#### Scenario: Weekly window close to its limit
- **WHEN** the 5-hour window is at 10% resetting at 18:30 and the weekly window is at 96%
- **THEN** the footer indicator reads `5h 10% (18:30) · 7d 96%`, with `7d 96%` in the warning color

#### Scenario: No Meridian
- **WHEN** the snapshot state is `unconfigured`
- **THEN** no indicator is added to the prompt footer

### Requirement: Extra usage in the footer
When extra usage is enabled and any window has status `rejected`, the footer indicator SHALL append `extra <used>/<limit>` formatted in the reported currency, so that spend beyond the subscription is visible.

#### Scenario: Overage active
- **WHEN** the 5-hour window is `rejected`, extra usage is enabled, 3.20 USD has been used out of a 50 USD monthly limit
- **THEN** the footer indicator reads `5h 100% (18:30) · extra $3.20/$50.00`

### Requirement: Sidebar usage block
The TUI SHALL add a `Claude usage` block to the session sidebar listing every window in the snapshot, in the order 5h, 7d, then the remaining windows, each with its label, a usage bar (`█` for used cells, `░` for remaining cells), its percentage, and `(<reset>)` when known, using the same reset format as the footer. When the sidebar width is known, the bars SHALL stretch to fill it, with labels and percentages padded so that all bars are aligned, and SHALL never be narrower than 4 cells; before the width is known, bars SHALL be 8 cells wide. The block SHALL include an extra-usage line showing `extra off` when extra usage is disabled, or `extra <used>/<limit>` when enabled. The block SHALL NOT be shown when the snapshot state is `unconfigured`.

#### Scenario: Full snapshot
- **WHEN** the snapshot has 5h at 42% resetting 18:30, 7d at 18% resetting Tue 09:00, and extra usage disabled
- **THEN** the sidebar block lists `5h ███░░░░░ 42% (18:30)`, `7d █░░░░░░░ 18% (Tue 09:00)`, and `extra off`

#### Scenario: Bar fits the sidebar width
- **WHEN** the sidebar is 36 columns wide and the snapshot has 5h at 50% resetting 18:30 and 7d opus at 100% resetting Tue 09:00
- **THEN** the rows read `5h      ██████░░░░░ 50% (18:30)` and `7d opus ███████████ 100% (Tue 09:00)`

#### Scenario: Out-of-range utilization
- **WHEN** the 5h utilization is 1.2 and the 7d utilization is unknown
- **THEN** the 5h bar is full with `120%` and the 7d bar is empty with `?`

### Requirement: Degraded states
When the snapshot state is `error` and window data from an earlier refresh exists, the sidebar block SHALL keep showing that data in the muted color together with `as of <HH:MM>` from the snapshot's read time and the error reason, and the footer indicator SHALL keep showing the last values. When the state is `error` and no window data was ever received, the footer indicator SHALL be hidden and the sidebar block SHALL show `unavailable (<reason>)`. When the read time is more than 5 minutes old, the sidebar SHALL show `as of <HH:MM>` even without an error.

#### Scenario: Meridian stopped after working
- **WHEN** the snapshot state is `error` with reason `unreachable` and data read at 14:05 exists
- **THEN** the sidebar shows the 14:05 data muted with `as of 14:05` and `unreachable`

#### Scenario: Meridian never reachable
- **WHEN** the snapshot state is `error` with reason `unauthorized` and no data was ever read
- **THEN** the footer shows no indicator and the sidebar shows `unavailable (unauthorized)`

### Requirement: Live updates
The footer indicator and sidebar block SHALL reflect a new snapshot as soon as the TUI receives it, without user action, and SHALL load the current snapshot when the TUI starts.

#### Scenario: Turn finishes
- **WHEN** the server publishes an updated snapshot after a turn completes
- **THEN** the footer and sidebar show the new values without the user navigating or reopening anything
