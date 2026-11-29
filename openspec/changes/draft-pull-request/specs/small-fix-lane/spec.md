## MODIFIED Requirements

### Requirement: Fix pull request body
The fix pull request body SHALL contain, in order: a status line `Status: tests passed at <short HEAD SHA> · lane <outcome>` (`fix_ship` writes a body only after `testCommand` exits 0); the subjects of the commits since the merge base; a `## Test` section with the `testCommand`, its exit code, the short HEAD SHA it ran at, and the redacted output tail, at most 4,096 bytes, in a fenced block; and the `lane` decision block in the format of decision-seam "Small-fix decision block", with `point: lane`, `subject: <slug>`, `source: rule`, the outcome map of "Lane rule", `reason` holding the reasons joined (or `within the small-fix limits`), and the facts. Every `fix_ship` SHALL rewrite the status line. Closing keywords before an issue reference outside the decision block SHALL become `Refs`. The title SHALL be the subject of the first commit since the merge base.

#### Scenario: Body round trip
- **WHEN** `fix_ship` opens the pull request for `fix/typo`
- **THEN** `parseDecisionBlocks` of its body returns one record with `point: lane`, `subject: typo` and `outcome.lane` `small`, and the body has a `## Test` section with exit code 0

#### Scenario: Declared none in the block
- **WHEN** the outcome carries `behavior_change: declared-none` for `forge-read`
- **THEN** the decision block's outcome holds `behavior_change: declared-none` and `capabilities: [forge-read]`

#### Scenario: No closing keyword
- **WHEN** a commit subject is `Fixes #40`
- **THEN** the body says `Refs #40`

#### Scenario: Status line refreshed
- **WHEN** `fix_ship` opened pull request 12 at `a1b2c3d`, a new commit `e4f5a6b` is added, and `fix_ship` runs again with passing tests
- **THEN** the first line of pull request 12's body is `Status: tests passed at e4f5a6b · lane small`
