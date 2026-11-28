## MODIFIED Requirements

### Requirement: Loop counters
Loop counters SHALL be ledger entries of kind `counter` with id `<loop>` or `<loop>.<unit>` and data `{ value }`. Setting a counter SHALL append a new entry; the latest entry for an id SHALL win. A loop MAY instead be counted from other own records:
- `change_iterations` SHALL be the number of own `stale` comments marked as a counted return to define after a plan approval;
- `unit_attempts.<unit>` SHALL be derived from `progress` decision records, as unit-evidence "Unit attempts and blocked units" defines;
- `review_rounds` SHALL be derived from aggregate review records, as review-phase "Review round cap" defines;
- `discovered_deps` SHALL be derived from `new-dependency` gate results, as discovered-dependencies "Discovered dependencies counter" defines.

A `counter` entry for a derived loop MUST be ignored. `child_questions` SHALL be a per-dispatch cap, not a counter: it is counted from `QUESTION` records as subagent-dispatch "Question budget" defines, a `counter` entry `child_questions` MUST be ignored, and the engine SHALL NOT report it among the counters. The engine SHALL report each counter with its cap from the pack's `loops`.

#### Scenario: Counter shown with cap
- **WHEN** a `counter` entry `custom_loop` has value 1 and the pack sets `loops.custom_loop: 2`
- **THEN** `nextStep` reports `custom_loop` as 1 of 2

#### Scenario: Derived discovered dependencies
- **WHEN** the issue has one valid approved `new-dependency` gate result with choice `A` and a `counter` entry `discovered_deps` with value 9
- **THEN** `nextStep` reports `discovered_deps` as 1 of 2

#### Scenario: Derived review rounds
- **WHEN** the issue has two aggregate review records and a `counter` entry `review_rounds` with value 9
- **THEN** `nextStep` reports `review_rounds` as 2 of 3

#### Scenario: Counter update edits in place
- **WHEN** a counter that already has an entry is set to a new value
- **THEN** a new `counter` entry is appended, the earlier one is unchanged, and the counter reads the new value

#### Scenario: Derived iteration count
- **WHEN** the issue has two own `stale` comments marked as counted returns to define and one that is not
- **THEN** `nextStep` reports `change_iterations` as 2 of 5

#### Scenario: Derived unit attempts
- **WHEN** U2 has two `progress.U2` records after its latest `unit-start`, and a `counter` entry `unit_attempts.U2` with value 9
- **THEN** `nextStep` reports `unit_attempts.U2` as 2 of 3

#### Scenario: Child questions is not a counter
- **WHEN** the pack sets `loops.child_questions: 3` and a `counter` entry `child_questions` has value 9
- **THEN** `nextStep` reports no `child_questions` counter
