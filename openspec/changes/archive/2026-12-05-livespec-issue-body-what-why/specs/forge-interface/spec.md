## ADDED Requirements

### Requirement: Alert support
Each forge adapter SHALL expose `supportsAlerts(): boolean`. GitHub SHALL report true. Gitea SHALL report true from server version 1.22.0, the first release that renders GitHub-style alerts, and false below it or when the version cannot be read.

#### Scenario: Gitea 1.21
- **WHEN** the Gitea server reports version 1.21.5
- **THEN** `supportsAlerts()` is false

#### Scenario: Gitea 1.22
- **WHEN** the Gitea server reports version 1.22.0
- **THEN** `supportsAlerts()` is true

#### Scenario: Unreadable version
- **WHEN** the version request fails
- **THEN** `supportsAlerts()` is false
