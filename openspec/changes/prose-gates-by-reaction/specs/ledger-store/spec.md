## ADDED Requirements

### Requirement: Gate records
A human gate SHALL leave three ledger entries in `gates.jsonl`, all with record id `<target>.<request id>`:
- `gate-request`, appended right after its gate comment is posted: the request record, the surface (`issue` or `pull` and its number) and the gate comment's id;
- `gate-answer`, appended before any effect runs: the request, the answer as read (with, for a forge answer, the reply ids, their authors and named items, and the 👍 authors), the verdict and its reason;
- `gate-result`, appended after the effects: the data of phase-gates "Gate comment".

A self gate SHALL append only a `gate-result` with `by: livespec` and id `<target>.self-<base36 ms>`. A `gate-result` whose `by` is not `livespec` SHALL count as a gate result only when the own gate comment it names exists and is settled to the state that matches its outcome; until then its request reads as applying. A `gate-request` without a `gate-answer` SHALL read as a pending request, and a `gate-answer` without a counted `gate-result` as an applying one.

#### Scenario: Three entries for a forge answer
- **WHEN** `spec_gate define` posts a gate and a writer's 👍 completes it
- **THEN** `gates.jsonl` holds one `gate-request`, one `gate-answer` and one `gate-result` with the same record id, in that order

#### Scenario: Self gate
- **WHEN** the self `shape` gate passes
- **THEN** one `gate-result` with `by: livespec` is appended and no gate comment is posted

#### Scenario: Result without its comment
- **WHEN** a `gate-result` with `by: alice` approves `define` and names a gate comment that does not exist
- **THEN** the change has no valid define result

## MODIFIED Requirements

### Requirement: Ledger ref and layout
Each change SHALL have at most one ledger: the git ref `refs/livespec/<issue>` in the clone's common git directory, shared by every worktree of the clone, with no commit in common with any branch. Its tree SHALL hold `ledger.yaml` (`schema: 1` and the issue number) and, once an entry of the kind exists, `decisions.jsonl` (`decision`), `dispatch.jsonl` (`dispatch`), `findings.jsonl` (`finding-summary`), `units/<unit>.yaml` (`unit-start` and `receipt` of that unit), `change.yaml` (`counter`) and `gates.jsonl` (`gate-request`, `gate-answer` and `gate-result`). JSONL files SHALL hold one entry per line; YAML files a sequence of entries. The ledger MUST NOT be read as the source of any human decision: a human gate result counts only together with its settled own gate comment ("Gate records").

#### Scenario: First record creates the ref
- **WHEN** `unit_start U1` succeeds on change #59, which has no ledger yet
- **THEN** `refs/livespec/59` exists, its tree holds `ledger.yaml` and `units/U1.yaml` with one `unit-start` entry, and no branch shares a commit with it

#### Scenario: Shared between worktrees
- **WHEN** a lane worktree of change #59 appends a `dispatch` entry
- **THEN** the change worktree reads that entry from `refs/livespec/59` without any fetch

#### Scenario: Gate records file
- **WHEN** the first `gate-request` of change #61 is appended
- **THEN** the ledger tree holds `gates.jsonl` with that entry

### Requirement: Ledger entries
Every entry SHALL hold `ref`, `kind`, `id`, `seq`, `at`, optional `after`, optional `from`, and `data`. `ref` SHALL be a unique entry id `<id>~<8 lowercase hex>`, generated at append and never reused; `kind` and `id` the record kind and the record id its writer uses; `seq` the 1-based position in the ledger; `at` the ISO 8601 UTC append time; `after` the reference of the latest own marked forge comment in the state the writer read, absent when there was none; `from` the forge comment id the entry was migrated from, written only by a migration and absent otherwise. A reference to a record (a rebutted summary, a verified finding, a receipt's start) SHALL match an entry whose `ref` or `from` equals it. Only the nine ledger kinds (`decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start`, `counter`, `gate-request`, `gate-answer`, `gate-result`) SHALL be accepted. An entry MUST NOT be changed or removed, except that a replay (see "Ledger sync") MAY renumber `seq`.

#### Scenario: Two records with the same id
- **WHEN** `unit_finish U1` fails twice
- **THEN** the ledger holds two `decision` entries with id `progress.U1` and different `ref` values

#### Scenario: Unknown kind refused
- **WHEN** a tool tries to append an entry of kind `lane`
- **THEN** the append throws and the ref does not move

#### Scenario: Reference by migrated comment id
- **WHEN** a `finding-summary` entry has `from: "501"` and a rebuttal entry has `rebuts: "501"`
- **THEN** the findings of that summary count as rebutted
