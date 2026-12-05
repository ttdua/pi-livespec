## MODIFIED Requirements

### Requirement: Ledger ref and layout
Each change SHALL have at most one ledger: the git ref `refs/livespec/<issue>` in the clone's common git directory, shared by every worktree of the clone, with no commit in common with any branch. Its tree SHALL hold `ledger.yaml` (`schema: 1` and the issue number) and, once an entry of the kind exists, `decisions.jsonl` (`decision`), `dispatch.jsonl` (`dispatch`), `findings.jsonl` (`finding-summary`), `units/<unit>.yaml` (`unit-plan`, `unit-done`, `unit-start` and `receipt` of that unit), `questions.jsonl` (`question-open`), `change.yaml` (`counter`) and `gates.jsonl` (`gate-request`, `gate-answer` and `gate-result`). JSONL files SHALL hold one entry per line; YAML files a sequence of entries. The ledger MUST NOT be read as the source of any human decision: a human gate result counts only together with its settled own gate comment ("Gate records").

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
Every entry SHALL hold `ref`, `kind`, `id`, `seq`, `at`, optional `after`, optional `from`, and `data`. `ref` SHALL be a unique entry id `<id>~<8 lowercase hex>`, generated at append and never reused; `kind` and `id` the record kind and the record id its writer uses; `seq` the 1-based position in the ledger; `at` the ISO 8601 UTC append time; `after` the reference of the latest own marked forge comment in the state the writer read, absent when there was none; `from` the forge comment id the entry was migrated from, written only by a migration and absent otherwise. A reference to a record (a rebutted summary, a verified finding, a receipt's start) SHALL match an entry whose `ref` or `from` equals it. Only the twelve ledger kinds (`decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start`, `counter`, `gate-request`, `gate-answer`, `gate-result`, `unit-plan`, `unit-done`, `question-open`) SHALL be accepted. An entry MUST NOT be changed or removed, except that a replay (see "Ledger sync") MAY renumber `seq`.

#### Scenario: Two records with the same id
- **WHEN** `unit_finish U1` fails twice
- **THEN** the ledger holds two `decision` entries with id `progress.U1` and different `ref` values

#### Scenario: Unknown kind refused
- **WHEN** a tool tries to append an entry of kind `lane`
- **THEN** the append throws and the ref does not move

#### Scenario: Reference by migrated comment id
- **WHEN** a `finding-summary` entry has `from: "501"` and a rebuttal entry has `rebuts: "501"`
- **THEN** the findings of that summary count as rebutted

#### Scenario: Entry data
- **WHEN** entries of the new kinds are appended
- **THEN** `unit-plan` data is `{ unit, title, difficulty?, tags?, block, dropped?, amends?, splitInto? }` (`splitInto` names the change a `change_split` moved the unit to, on the `dropped` entry of the source), `unit-done` data is `{ unit, done }`, where `unit` equals the entry id (the unit id, which routes the entry to `units/<unit>.yaml`), and `question-open` data is `{ class, text }` under the question id, and an entry of another shape is refused

#### Scenario: Class change by latest entry
- **WHEN** a blocking Q2 has a later `question-open` entry for `Q2` with `class: non-blocking`
- **THEN** Q2 reads non-blocking

#### Scenario: Unit plan latest wins
- **WHEN** the ledger holds two `unit-plan` entries for `U2`, the second appended by an approved amendment
- **THEN** the change state reads the second as U2's contract, and both stay in the ledger

#### Scenario: Unit done and undone
- **WHEN** a `unit-done` entry with `done: true` is followed by one with `done: false` for U1
- **THEN** U1 reads as not done

#### Scenario: Question opened
- **WHEN** `spec_question` raises Q3
- **THEN** a `question-open` entry with id `Q3`, its class and its text is in `questions.jsonl`
