## ADDED Requirements

### Requirement: Output ids on the new body
The phase output ids SHALL keep their names and read the new body: `issue#Proposal` is present when `## What changes` is not empty, `issue#Units` when the ledger holds at least one current `unit-plan` entry (dropped excluded), `issue#Capabilities` and `issue#Durable docs` as before.

#### Scenario: What changes counts as Proposal
- **WHEN** `## What changes` is empty and `spec_write` writes it
- **THEN** `issue#Proposal` becomes present

#### Scenario: Units from the ledger
- **WHEN** the ledger holds `unit-plan` entries for U1 and U2 and none is dropped
- **THEN** `issue#Units` is present

#### Scenario: Only dropped units
- **WHEN** every `unit-plan` entry is followed by a `dropped` one
- **THEN** `issue#Units` is absent
