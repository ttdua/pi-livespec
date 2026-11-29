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
