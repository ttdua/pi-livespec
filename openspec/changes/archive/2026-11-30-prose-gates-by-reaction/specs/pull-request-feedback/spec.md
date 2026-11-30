## MODIFIED Requirements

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

