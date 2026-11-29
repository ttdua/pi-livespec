## MODIFIED Requirements

### Requirement: Packet layers
A packet SHALL hold, in this order:
1. the livespec protocol, a fixed text of this livespec version with its `protocolVersion`;
2. the flow block: pack name, pack version, content tree commit and the names of the role's flow skills;
3. the task: the unit verbatim for unit roles, or the subject for change-level roles; the sources in manifest order; the list of spilled sources; `Verify`; `Files`; for unit roles, the commit trailer `Livespec-Unit: U<n>` every commit must carry (see unit-evidence "Unit commit trailer"); the prohibitions (no tick, no push, no forge writes, nothing outside `Files`);
4. a footer with the packet hash and each source's id and version.

Nothing that varies between two dispatches of the same change and role MUST appear before the task. Every optional source SHALL be marked optional where the task shows it, inline or in the list of spilled sources; a required source SHALL carry no such mark.

#### Scenario: Stable prefix
- **WHEN** U1 and U2 of one change are dispatched to `implementer`
- **THEN** the two packets are byte-identical up to the start of the task

#### Scenario: Prohibitions present
- **WHEN** any packet is built
- **THEN** it states that the child must not tick, push, write to the forge or edit outside `Files`

#### Scenario: Optional source marked
- **WHEN** `specs/constraints.md` exists and a `reviewer` packet with subject `change` holds `records:dispatch-answers` inline and `records:decisions` as a spilled source
- **THEN** both are marked optional in the task, and `file:specs/constraints.md` is not

### Requirement: Freshness before finish
Before `unit_finish` ticks a unit whose work was dispatched, the system SHALL re-read the version of every source of the unit's last packet and enumerate the change issue's and pull request's comments and answered questions again. A source whose version changed, or a human comment or answered question that is newer than the dispatch and that the manifest would now include, MUST stop the unit through `spec_stuck`, naming those sources, until review-phase routing exists. Surface-marked comments (see forge-markers "Surface markers") and pull request comments whose feedback key a build feedback round lists (see pull-request-feedback "Build feedback round") MUST NOT stop the unit; they reach it as findings instead. Own marked comments SHALL count only through what they record: a `question` comment carrying a human answer counts as an answer; other own marked comments and ledger entries SHALL NOT stop the unit.

#### Scenario: New human comment
- **WHEN** a human comments on the change issue after U3 was dispatched and before `unit_finish U3`
- **THEN** U3 is not ticked and `spec_stuck` names the new comment

#### Scenario: New answer recorded by the plugin
- **WHEN** Q4 is answered after U3 was dispatched, and Q4 mentions one of U3's `Files`
- **THEN** U3 is not ticked and `spec_stuck` names `answer:Q4`

#### Scenario: Pull request comment already ingested
- **WHEN** a writer commented on U3's draft pull request after U3 was dispatched, and a build feedback round lists that comment's key
- **THEN** the freshness check does not stop U3 for that comment

#### Scenario: Pull request comment not yet polled
- **WHEN** a writer commented on U3's draft pull request after U3 was dispatched and no poll has ingested it yet
- **THEN** U3 is not ticked and `spec_stuck` names the comment, as for an issue comment

#### Scenario: Status comment edited
- **WHEN** only the status comment was edited after U3 was dispatched
- **THEN** U3's freshness check passes

#### Scenario: Own receipt posted
- **WHEN** only a `receipt` entry of another unit was appended after U3 was dispatched
- **THEN** U3's freshness check passes
### Requirement: Context manifest
Each role and subject SHALL have a list of sources; every source SHALL be required unless this requirement names it optional:
- `implementer`: the unit; the requirements it covers; `specs/constraints.md`; answered questions that mention the unit id, a covered requirement or one of its `Files`; the notes of the plan gate; earlier findings on the unit, including aggregate review findings routed to it and each finding its `Fixes` line names, as source `finding:<ref>:<index>`; the receipts and `dispatch` records of the units it depends on; answers the parent gave to a child of the unit, each as source `answer:<agentId>:<n>`; issues referenced as `#N` in the unit, one hop; review comments on its `Files`.
- `reviewer` with subject `unit`, `change` or `persona:<name>`: the diff, as a file; the specs; the units; the receipts; the change issue; every answered question; review comments and checks once a pull request exists. It SHALL also hold, as optional sources, every `decision` record grouped into one source `records:decisions`, and every answer the parent gave to a child of the change grouped into one source `records:dispatch-answers`; a grouped source SHALL be left out when it has no record, and its text SHALL name each record by the id it would have alone (`ledger:<issue>/<ref>` or `answer:<agentId>:<n>`), so an answer that `subagent_answer` records as source `answer:<id>:<n>` reaches a reviewer packet inside `records:dispatch-answers`. The number of decision records and parent answers MUST NOT change the list of required source ids. A `change` packet SHALL also hold, when the change has behavior items, the required source `records:behavior-conclusions` of durable-doc-checks "Behavior conclusions in the reviewer packet"; it is one source whatever the number of items, so the number of decision records still does not change the list of required ids. A `change` packet SHALL also hold the persona file `agents/code-reviewer.md`, and a `persona:<name>` packet `agents/<name>.md`, from the active content tree, as source `file:agents/<name>.md`; a missing persona file MUST refuse the dispatch, naming it. A reviewer packet MUST NOT hold another reviewer's `finding-summary` of the same round or a verifier record.
- `reviewer` with subject `spec`: the specs diff of the change against its base, as a file; the `Capabilities` section; the issue and its initiative; the related living specs; the closing summary comment of each closed change of the same capability.
- `reviewer` with subject `plan`: the `Units` section; the specs diff, as a file; the issue and its initiative; the related living specs; the closing summary comments as for `spec`.
- `verifier`: the referenced aggregate finding; the code at its location; the unit that owns the file and that unit's receipts, when a unit owns it. A finding at a file no unit owns SHALL be verified without the unit source.
- `scout`: the initiative; closed issues and pull requests of the same capability or touching the same `paths`.

Every packet SHALL also hold the relevant excerpt of `specs/product.md`, and every `reviewer` packet the rubric of its subject.

Every `implementer` and `reviewer` packet SHALL also hold, as durable doc readers:
- `specs/constraints.md`, when it exists;
- as source `file:specs/glossary.md`, the glossary entries whose term occurs, ignoring case and on word boundaries, in the unit text (implementer, and reviewer with subject `unit`) or in the `## Units` section (other reviewer subjects); the source is left out when no term occurs;
- each accepted decision with `spine: true`, as source `file:specs/decisions/<file>`;
- each accepted decision whose `capabilities` names a capability the change declares, as source `file:specs/decisions/<file>`.

A `superseded` decision MUST NOT be included by these readers.

#### Scenario: Fixed finding in the packet
- **WHEN** U4 has `Fixes: finding:fs~ab12cd34:0`
- **THEN** U4's implementer packet holds `finding:fs~ab12cd34:0` as a required source with the finding's location and evidence

#### Scenario: Answered question included
- **WHEN** Q2 is answered and mentions `src/api/limit.ts`, one of U3's `Files`
- **THEN** U3's implementer packet holds `answer:Q2` as a required source

#### Scenario: Spec review sees the diff
- **WHEN** a `reviewer` packet with subject `spec` is built
- **THEN** it lists the change's specs diff file and the `Capabilities` section as required sources

#### Scenario: Diff as a file
- **WHEN** a `reviewer` packet with subject `unit` is built for U3
- **THEN** U3's diff since its `unit-start` SHA is written to a file, and the packet lists that file as source `diff:<from>..<to>`

#### Scenario: Persona file
- **WHEN** a `reviewer` packet with subject `persona:security-auditor` is built
- **THEN** it lists `file:agents/security-auditor.md` from the active content tree as a required source

#### Scenario: Verifier of an in-change finding
- **WHEN** a verifier packet is built for an aggregate finding at `src/util/clock.ts:4`, which no unit lists
- **THEN** the packet holds the finding and the code at `src/util/clock.ts`, and the dispatch is not refused

#### Scenario: Glossary entries for the unit
- **WHEN** the glossary has `Token bucket` and `Receipt`, and U2's text mentions `token bucket` but not `receipt`
- **THEN** U2's implementer packet holds `file:specs/glossary.md` with the `Token bucket` entry only

#### Scenario: Spine and capability decisions
- **WHEN** `0001-a.md` is accepted with `spine: true`, `0003-c.md` is accepted with `capabilities: [rate-limit]`, `0004-d.md` is superseded with `capabilities: [rate-limit]`, and the change declares `modified [rate-limit]`
- **THEN** an implementer packet holds `file:specs/decisions/0001-a.md` and `file:specs/decisions/0003-c.md`, and not `0004-d.md`

#### Scenario: Reviewer sees constraints
- **WHEN** a `reviewer` packet with subject `change` is built and `specs/constraints.md` exists
- **THEN** it lists `file:specs/constraints.md` as a required source

#### Scenario: Records do not grow the required list
- **WHEN** a `reviewer` packet with subject `change` is built for a change with 30 `decision` records and 15 parent answers, and again for the same change with none
- **THEN** both packets have the same required source ids, the first also holds the optional sources `records:decisions` and `records:dispatch-answers`, and the second holds neither

#### Scenario: Grouped records keep their ids
- **WHEN** a `reviewer` packet with subject `unit` is built for change #59 and the `decision` entry `tags.U1~0badc0de` exists
- **THEN** the text of `records:decisions` names `ledger:59/tags.U1~0badc0de` and holds that record inside `<untrusted>`, and the packet holds no source `ledger:59/tags.U1~0badc0de`

#### Scenario: Behavior conclusions required for change review
- **WHEN** a `change` reviewer packet is built for a change with behavior items for `rate-limit` and `forge-read`
- **THEN** its required sources hold `records:behavior-conclusions` once, and a `unit` reviewer packet of the same change does not hold it

#### Scenario: Implementer answers stay required
- **WHEN** the parent answered U3's implementer child `agent-1` once and U3's implementer packet is built again
- **THEN** it holds `answer:agent-1:1` as a required source and no `records:dispatch-answers`

