## MODIFIED Requirements

### Requirement: Gate comment
On completion, the plugin SHALL write a gate result record, a `gate-result` ledger entry (see ledger-store "Gate records"), with:
- request;
- phase or gate name;
- outcome, choice and notes;
- by, at and adapter;
- `head_sha`, the commit the request saw;
- waivers;
- for the plan gate, the locked digests, the agent-skills commit, and the `requirements` and `requirement_scope` the request recorded;
- for a human gate, the gate comment's id;
- for a forge answer, the reply comment ids and the item ids they pointed at.

Only a `gate-result` entry SHALL count as a gate result: one written by a passing self gate (`by: livespec`), or one written after an approver answer whose gate comment is settled to the matching state ("Gate settlement"). A result whose gate comment is not settled reads as applying, and the next poll or livespec tool SHALL settle it, except as "Unrecoverable gate comment" says. A gate request posted before prose gates, as an own `request` comment, SHALL keep its old lifecycle: its answer is an own `answer` comment, and its result an own `gate` comment with a `yaml` block. An own `gate` comment with a `yaml` block SHALL count as a gate result. In every spec, "the `gate` comment" of a gate, quoted with the kind in code, SHALL be read as its gate result record, while the unquoted "gate comment" always means the posted prose comment.

At completion, the plugin MUST re-check what the human saw:
- HEAD equals the request's `head_sha`;
- the gate digest of the issue body (without the status note region and the `## Changelog` section) is unchanged;
- the refusal conditions of the gate tool still do not hold, ignoring the request being completed, so an answer read while the working tree is dirty is superseded.

These checks run once, when the answer is recorded. When any check fails, the result MUST be marked `superseded`, nothing advances, and the gate must be requested again. Completion MUST write its effects before the result, and a recorded answer whose effects were partly applied MUST be finished without being validated again.

#### Scenario: Plan gate locks digests
- **WHEN** the plan gate is approved with units U1 and U2
- **THEN** the plan `gate-result` entry lists the digests of U1 and U2, the active agent-skills commit and the requirement baseline

#### Scenario: HEAD moved before the answer
- **WHEN** a forge approval is read in the same poll as a new commit on the branch
- **THEN** the gate result is marked `superseded`, the phase does not move, and the next step asks to request the gate again

#### Scenario: Forge approval completes
- **WHEN** the only pending gate is `define`, nothing changed since it was posted, and a writer adds 👍 to its gate comment
- **THEN** the gate is approved, not superseded, the change moves to `plan`, and no `gate` or `answer` comment is posted

#### Scenario: Issue edited before the answer
- **WHEN** a define gate is pending, someone edits `## What changes` on the web without a new commit, and a writer then adds 👍
- **THEN** the gate comment is settled `⚪ superseded` and the change stays in `define`

#### Scenario: Dirty tree when the answer is read
- **WHEN** a define gate is pending, the working tree has uncommitted changes, and a writer adds 👍
- **THEN** the next poll records the answer as superseded with a reason naming the dirty tree, settles the comment ⚪, and the change stays in `define`

#### Scenario: Unsettled human result does not count
- **WHEN** a human `gate-result` entry for `define` exists and its gate comment still reads `🚦`
- **THEN** the change state has no valid define result yet, and the next poll settles the comment, after which the change moves to `plan`

#### Scenario: Legacy gate comment
- **WHEN** an own `gate` comment with a yaml block, written before this version, approves `plan` with locked digests
- **THEN** the plan lock and its baseline are read from it as before

#### Scenario: Legacy request completed the old way
- **WHEN** a `gate:define` `request` comment posted before prose gates is answered by `/livespec approve`
- **THEN** an own `answer` comment and an own `gate` comment are posted, no gate ledger entry is appended, and the change moves to `plan`
