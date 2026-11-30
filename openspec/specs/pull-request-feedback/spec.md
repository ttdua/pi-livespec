# pull-request-feedback Specification

## Purpose

Defines how pull request feedback reaches a change: the feedback poll, which pull request comments and checks count as human voices, how they become findings, ingest-once keys, and the feedback round that sends the change back to review.

## Requirements

### Requirement: Feedback poll
The system SHALL poll pull request feedback at `session_start` after the approval poll, when `/livespec next` runs, and first in `change_push`. A poll SHALL also run first in `change_ship`. A poll SHALL run only when the change is in `build` or `ship`, its `PR` line names an open pull request that is not merged, the pushed head is known, the tree is clean, the forge is writable, and no review round is unrouted, except an unrouted feedback round whose `stale` comment or move to `review` is missing, which the poll SHALL finish. In `review` the poll SHALL NOT run, because a review round reads the change then. Concurrent callers in one session SHALL share one run. A failed poll SHALL be recorded and MUST NOT fail the hook or command; `change_push` SHALL refuse after a failed poll.

#### Scenario: Not in ship
- **WHEN** the change is in `plan` and a human commented on a pull request from its branch
- **THEN** the poll ingests nothing

#### Scenario: Not polled in review
- **WHEN** the change is in `review` and a human commented on its pull request
- **THEN** the poll ingests nothing

#### Scenario: Polled in build
- **WHEN** the change is in `build`, `PR: #41` names an open draft, and the check `ci/test` of the pushed head failed
- **THEN** the poll ingests the failing check as a build feedback round (see "Build feedback round")

#### Scenario: Poll fails at session start
- **WHEN** reading the pull request's comments fails at `session_start`
- **THEN** the failure is recorded, the session starts, and the phase card is shown

### Requirement: Human voices
A pull request comment, review or review comment SHALL be the plugin's own when its author is the current login and its body holds a livespec marker or a surface marker (see forge-markers "Surface markers"); every other one SHALL be a human voice. A human voice SHALL count only when its author has `write` or `admin` permission, read once per author per poll. A failed permission read SHALL make the poll fail, so `change_push` and `change_ship` refuse; it MUST NOT count as no permission. Own items MUST NOT become feedback. A pull request conversation comment that is a gate reply (approver-adapters "Forge gate answers") MUST NOT become feedback: one that a `gate-answer` entry recorded as a reply, or one created after an own gate comment on the pull request that is still pending. Reviews and review comments SHALL stay feedback whatever gate is pending.

#### Scenario: Shared account
- **WHEN** the human uses the same account as the plugin and writes a review comment without a marker
- **THEN** the comment counts as human feedback

#### Scenario: Own finding comment
- **WHEN** the route stage posted a review comment with a `livespec:finding` marker
- **THEN** the poll does not ingest it

#### Scenario: Own status comment
- **WHEN** the pull request holds the status comment and `change_push` edited it
- **THEN** the poll does not ingest it

#### Scenario: Reader comment
- **WHEN** an author with `read` permission comments on the pull request
- **THEN** the poll does not ingest it

#### Scenario: Gate reply is not feedback
- **WHEN** a ship gate is pending on pull request 41 and a writer comments `F1: please rename` in its conversation
- **THEN** the feedback poll does not ingest the comment, and the approval poll reads it as the gate's reply once a reaction submits the gate

#### Scenario: Review comment during a gate
- **WHEN** a ship gate is pending on pull request 41 and a writer leaves a review comment on `src/a.ts`
- **THEN** the feedback poll ingests it as feedback

### Requirement: Feedback findings
The poll SHALL map, at the current HEAD:
- a human review comment with a path and line to a `WARNING` `defect` finding at `<path>:<line>`;
- a human conversation comment, or a non-empty body of a human review that is not `approved`, to a `WARNING` `other` finding at `pr#<n>` with scope `needs-decision`;
- a check of the pushed head with state `failure` to a `CRITICAL` `defect` finding at `check:<name>`.

Each finding's evidence SHALL hold the human text inside `<untrusted>` wrapping, or the check name and link. Each item SHALL have a key: `review-comment:<id>@<version>`, `comment:<id>@<version>` or `review:<id>@<version>`, and `check:<pushed head>:<name>`. An item whose key any earlier feedback round lists MUST NOT be ingested again; an edited comment has a new key.

#### Scenario: Located review comment
- **WHEN** a writer leaves a review comment at `src/limit.ts:12`
- **THEN** the feedback round holds a `WARNING` at `src/limit.ts:12`, which routes to the unit whose `Files` list that file

#### Scenario: Comment without location
- **WHEN** a writer comments "should the cap be per user instead?" on the pull request
- **THEN** the feedback round holds a `needs-decision` finding, and routing raises a question `Q<n>` naming it

#### Scenario: Approved review body
- **WHEN** a writer approves the pull request with the body "LGTM"
- **THEN** the poll ingests nothing for it

#### Scenario: Failing CI check
- **WHEN** the check `ci/test` of the pushed head fails
- **THEN** the feedback round holds a `CRITICAL` finding at `check:ci/test`, routed `in-change`

#### Scenario: Polled twice
- **WHEN** the poll runs twice with no new or edited comment and no new failing check
- **THEN** exactly one feedback round exists

#### Scenario: Edited comment
- **WHEN** a writer edits an ingested review comment
- **THEN** the next poll ingests it again as new feedback

### Requirement: Feedback round
When a poll in `ship` finds items not yet ingested, it SHALL post, in order:
1. a `review-run` record for the next round number, with the current HEAD, `source: pull-request`, no selected reviewers, the findings as its parent findings, and the keys of the ingested items;
2. a `stale` comment listing `review` and `ship`;
3. a move of the change to `review` with `advancePhase`.

An item SHALL count as ingested when its key is listed by an earlier feedback round or by a build feedback round (see "Build feedback round"). The poll SHALL post the round even when the `review_rounds` cap blocks, so feedback is never lost; the cap then holds the next step at `spec_stuck` as review-phase "Review round cap" says, and `spec_review` still runs the aggregate and route stages of that round. The round SHALL then follow review-phase as any round: `spec_review` aggregates it with no reviewers, the findings skip the verifier as parent findings, they are routed with `routeFinding`, and the round counts in `review_rounds`. Fixes SHALL be made on the same branch and reach the same pull request through `change_push`.

#### Scenario: Back to review
- **WHEN** the poll ingests a failing check while the change is in `ship`
- **THEN** a feedback `review-run` and a `stale` comment for `review` and `ship` are posted, the change moves to `review`, and the next step is `spec_review`

#### Scenario: Counts toward the cap
- **WHEN** `loops.review_rounds` is 3, two review rounds exist, and a feedback round leaves a blocking `in-change` finding
- **THEN** `review_rounds` is 3 and the cap blocks a fourth round until a stuck report is answered

#### Scenario: Same pull request
- **WHEN** the feedback round's finding is fixed and the review gate passes at the new HEAD
- **THEN** the next step is `change_push` to the same pull request, and no second pull request is opened

#### Scenario: Build item not ingested again at ship
- **WHEN** a human comment was ingested by a build feedback round and the change later reaches `ship`
- **THEN** the ship poll does not ingest that comment again

### Requirement: Build feedback round
When a poll in `build` finds items not yet ingested, it SHALL route each item's finding and append, for each route target, one `finding-summary` ledger entry with `role: pull-request`, `subject: pull-request`, `status: DONE`, `completed: true`, empty `sources_used` and required sources, the pushed head as the reviewed HEAD, the findings, and `feedback_keys` listing the keys of its items; it SHALL hold no agent id, packet hash, thinking or model. It MUST NOT post a `review-run` record or a `stale` comment, MUST NOT move the change, and the entries MUST NOT count in `review_rounds`. Routing SHALL be:
- a located review comment: the unit whose `Files` match its path, when that unit is pending;
- a failing check: the unit named by the `Livespec-Unit` trailer of the newest commit at or before the pushed head that carries one, when that unit is pending;
- a conversation comment or a review body (`needs-decision`): no unit; a non-blocking question SHALL be raised for it as finding-routing "Route effects" raises one for a `question` route, naming `finding:<ref>:<index>`;
- any other item: no unit.

A failing check SHALL be routed by the `Livespec-Unit` trailer of the newest commit reachable from the pushed head through first parents and through the second parent of each lane merge recorded for the change, so lane commits count. When a check that an earlier build feedback round ingested as failing reports `success` on the current pushed head and no check of the same name on that head reports `failure`, the poll SHALL append a `finding-summary` entry with `subject: pull-request`, `completed: true` and no finding at `check:<name>`, for the same unit or no unit as the earlier entry, so the finding is resolved (see review-findings "Resolution by review"). Entries with `subject: pull-request` SHALL NOT count as unit reviews for `unit_finish`. A check that fails again on a pushed head after a recovery entry SHALL be ingested again. Each poll SHALL reconcile questions: a `needs-decision` finding of a `pull-request` entry with no question naming it SHALL get one, so a crash after the append loses no question. The question text SHALL hold the finding's evidence (the human text, wrapped as untrusted), not only its location.

#### Scenario: Failing check blocks its unit
- **WHEN** the change is in `build`, U2 is started, the newest trailered commit at the pushed head carries `Livespec-Unit: U2`, and `ci/test` fails
- **THEN** a `finding-summary` entry for U2 with subject `pull-request` holds a `CRITICAL` finding at `check:ci/test`, the change stays in `build`, no `review-run` or `stale` comment is posted, and `unit_finish U2` refuses naming the finding

#### Scenario: Check passes later
- **WHEN** U2's `check:ci/test` finding came from a build feedback round and `ci/test` passes on a newer pushed head
- **THEN** the next poll appends a `pull-request` entry for U2 with no finding at `check:ci/test`, and `unit_finish U2` no longer refuses for it

#### Scenario: Conversation comment in build
- **WHEN** the change is in `build` and a writer asks on the pull request "should the cap be per user?"
- **THEN** a `pull-request` entry with no unit holds a `needs-decision` finding, and a non-blocking question names it

#### Scenario: Review comment on a done unit
- **WHEN** a writer leaves a review comment at `src/limit.ts:12` and U1, whose `Files` list `src/limit.ts`, is done
- **THEN** the finding is in a `pull-request` entry with no unit

#### Scenario: Question recovered after a crash
- **WHEN** a build round appended a `needs-decision` finding and the session ended before the question was written
- **THEN** the next poll raises one question naming the finding, holding the comment text

#### Scenario: Same-name check still failing
- **WHEN** U2's `check:ci/test` finding is open and the pushed head reports `ci/test` twice, once `success` and once `failure`
- **THEN** no recovery entry is appended

#### Scenario: Lane commit routes the check
- **WHEN** U2 ran in a lane whose commits carry `Livespec-Unit: U2`, the lane merge is HEAD and `ci/test` fails
- **THEN** the finding is routed to U2

#### Scenario: Not a unit review
- **WHEN** U1 needs a unit review and the only entry for U1 at HEAD has subject `pull-request`
- **THEN** `unit_finish U1` refuses and names the unit review as the next step
