## ADDED Requirements

### Requirement: Pull request findings during build
A `finding-summary` entry with `subject: pull-request` (see pull-request-feedback "Build feedback round") SHALL follow "Blocking findings", "Rebuttal" and "Resolution by review" like a non-advisory unit review of its unit, where only a later `pull-request` entry of the same unit, or for an entry with no unit a later `pull-request` entry with no unit, counts as the later completed round. A located finding of a unit SHALL also be resolved when a later completed non-advisory unit review of that unit, at a HEAD that descends from the finding's pushed head, reports no blocking finding at the same location and kind; otherwise it is resolved by `finding_rebut`, whose evidence may name the fixing commit. Its blocking findings with no unit SHALL be **change-level**: while one is unresolved, the change MUST NOT leave `build`. A change-level finding SHALL be resolved by a rebuttal, by an answered question when it is `needs-decision`, by a later `pull-request` entry that no longer reports it, or when a unit added with `unit_amend --add` lists it in that unit's packet and the unit is done.

#### Scenario: Unit-less check finding holds build
- **WHEN** every unit is done and a `pull-request` entry with no unit holds an unresolved `CRITICAL` finding at `check:ci/lint`
- **THEN** the change does not advance to `review`, and the next step names the failing check, `unit_amend --add` and `finding_rebut`

#### Scenario: Rebutted unit-less finding
- **WHEN** that finding is rebutted with `finding_rebut`
- **THEN** it is resolved and the change may advance to `review`

#### Scenario: Located comment fixed and re-reviewed
- **WHEN** a `pull-request` entry for U2 holds a `WARNING` at `src/limit.ts:12`, a fix commit follows, and a completed unit review of U2 at the new HEAD reports nothing at `src/limit.ts:12`
- **THEN** the finding is resolved and `unit_finish U2` does not refuse for it

#### Scenario: Answered comment
- **WHEN** a `needs-decision` change-level finding's question is answered
- **THEN** it no longer holds the change in `build`
