## ADDED Requirements

### Requirement: Migrate change comments to the ledger
`/livespec migrate-comments <#issue>` SHALL move one open change in the old format to the ledger and the new body, and MUST refuse, writing nothing, when the issue is closed, is not a `livespec` change, the forge is read-only, the ledger fetch failed with no known ledger (ledger-store "Ledger fetched before use"), or a gate request or an amendment request of the change is pending (the body rewrite would change the gate digest and supersede it; the message says to answer or wait first). It SHALL, in this order and skipping each step already done:
1. fetch the ledger of the change;
2. for each own marked comment of kind `decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start` or `counter` whose comment id no ledger entry holds in `from`, append an entry of that kind with its record id and data, `from` set to the comment id, `at` set to the comment's creation time, and `after` set to the latest own forge comment before it in comment order, in comment order;
3. when the body holds `## Units` or `## Questions`, append one `unit-plan` entry per unit block with its contract lines as the body format stored them, one `unit-done` entry per ticked unit, and one `question-open` entry per question line (answered ones included, so numbering never reuses an id), each only when the ledger holds no entry of that kind and id;
4. rewrite the body in one version-checked write: `## Proposal` becomes `## What changes`, a missing `## Why` and `## Out of scope` are added with `—`, `## Affected specs` is rendered from `Capabilities`, `## Units` and `## Questions` are removed, the status note region is added and `## Changelog` gains one line that says the change was migrated and holds the sha256 of the old body.

A comment that cannot become a valid entry (a missing unit id, an invalid record id, an unreadable creation time, a body question marked answered that has no own `question` result comment, since the ledger would read it open) MUST be reported in the result as skipped with its comment id, and the command MUST refuse to rewrite the body while any comment is skipped, so no record is lost. `at` SHALL be the comment's creation time normalized to ISO 8601 UTC. The body rewrite SHALL be a no-op on a rewritten body, including a body that has both `## What changes` and `## Proposal` and a heading with trailing whitespace. The command MUST NOT edit, delete or re-mark any comment, and MUST NOT rewrite a reference: a reference to a migrated record SHALL resolve through `from` (ledger-store "Ledger entries"). A second run on a migrated change SHALL append nothing and write nothing. The result SHALL list the counts of entries appended per kind.

#### Scenario: Open change migrated with no lost state
- **WHEN** an open change in `build` has 3 `decision` comments, 2 `receipt` comments, U1 ticked, U2 pending and Q1 answered, and the command runs
- **THEN** the ledger holds those entries with `from` set, two `unit-plan` entries, a `unit-done` entry for U1, a `question-open` entry for Q1, the body has no `## Units` or `## Questions`, and the next step the card names is the one it named before

#### Scenario: References still resolve
- **WHEN** a rebuttal entry has `rebuts: "501"` and comment 501 was migrated to an entry with `from: "501"`
- **THEN** the findings of that summary count as rebutted, and no reference was rewritten

#### Scenario: Entries anchored in comment order
- **WHEN** a migrated `receipt` was created after own comment `c7` and before `c9`
- **THEN** its entry has `after: c7`, and the merged list places it before `c9`

#### Scenario: Unmigratable comment keeps the body
- **WHEN** an own `receipt` comment has no unit id
- **THEN** the result lists it as skipped, the body is not rewritten, and the other entries are appended

#### Scenario: Next step unchanged
- **WHEN** a change with an open blocking question is migrated
- **THEN** the card names the same next step as before the migration

#### Scenario: Rerun is a no-op
- **WHEN** the command runs a second time on the same change
- **THEN** the result reports zero entries appended per kind and the body is unchanged

#### Scenario: Failed body write resumes
- **WHEN** the ledger entries were appended and the body write failed
- **THEN** a rerun appends no entry, rewrites the body, and reports success

#### Scenario: Digests survive
- **WHEN** a change with a plan gate approved before the migration is migrated
- **THEN** each migrated unit's digest equals its locked digest, and no unit is frozen

#### Scenario: Old comments untouched
- **WHEN** the migration finishes
- **THEN** every migrated comment is unchanged on the forge, and the next read ignores them without a warning (forge-markers "Only own marked comments count"), while an own ledger-kind comment that was not migrated still raises the usual warning

#### Scenario: Pending gate refuses
- **WHEN** a plan gate request is pending on the change
- **THEN** the command refuses and writes nothing

#### Scenario: Closed change refused
- **WHEN** the issue is closed
- **THEN** the command refuses and nothing is written
