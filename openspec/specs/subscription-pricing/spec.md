# subscription-pricing Specification

## Purpose

Stops OpenCode from reporting API-list-price dollar spend for models that are billed through the Claude subscription via Meridian.

## Requirements

### Requirement: Zero price for Meridian-served models
While the plugin is loaded and a Meridian provider is detected (as defined by the `usage-quota` capability), every model of that provider SHALL have zero input, output, cache-read, and cache-write prices in every pricing tier. Models of other providers SHALL keep their prices unchanged.

#### Scenario: New turn on a Meridian model
- **WHEN** a session completes a turn on a model of the Meridian provider
- **THEN** the session's recorded cost does not increase, and OpenCode's built-in dollar indicator stays hidden for a session with no other cost

#### Scenario: Other provider
- **WHEN** a session completes a turn on a model of a provider that is not Meridian
- **THEN** the cost is computed from that model's configured prices as before

#### Scenario: Meridian not detected
- **WHEN** no provider qualifies as Meridian
- **THEN** no model prices are changed

### Requirement: Existing cost is preserved
The plugin SHALL NOT modify cost already recorded on existing sessions.

#### Scenario: Session from before installation
- **WHEN** a session accumulated a cost before the plugin was installed
- **THEN** that session still shows the cost it had already accumulated

### Requirement: Unloading restores prices
When the plugin unloads, the models SHALL return to the prices they would have without the plugin.

#### Scenario: Plugin disabled
- **WHEN** the plugin is removed from the configuration and OpenCode reloads its plugins
- **THEN** new turns on Meridian models are priced from the models' original prices again
