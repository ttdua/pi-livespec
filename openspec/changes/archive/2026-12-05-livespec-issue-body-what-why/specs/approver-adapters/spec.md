## MODIFIED Requirements

### Requirement: In-session adapter
The in-session adapter SHALL be available only when `ctx.hasUI` is true. When the session can draw custom UI (`ctx.mode` is `tui` and `ctx.ui.custom` is available), it SHALL ask the human through one dialog per request drawn with `ctx.ui.custom`, as "In-session dialog" defines. Otherwise, and whenever that dialog resolves `undefined`, it SHALL ask through `ctx.ui.select` and `ctx.ui.input`; the dialog itself never resolves `undefined`, a cancel in it resolves an explicit cancel. Both paths are called by livespec code, and the adapter MUST use only the values they return. For every answer the human submits, both paths SHALL produce the same outcome, choice, notes and answer, and the same overrides for every value the human changed. Where the dialog blocks submitting an empty required text (a request-changes note, a typed answer), the `select` fallback SHALL treat that empty text as `dismissed`, except for a prose gate, where it SHALL ask for the note again and a cancel there SHALL give `pending`. Every yes/no question MUST be an explicit choice between labelled entries, never `ctx.ui.confirm`, because `ctx.ui.confirm` returns the same value for "no" and for a cancelled dialog. A cancelled dialog MUST be treated as `dismissed`, except for a prose gate, where a cancel is `pending` and the gate stays open on the forge ("Answer on the forge"). For a question, the human MAY choose "answer later", the only way a human makes a question non-blocking: the question SHALL become non-blocking and the request SHALL move on, as `async`, to the next adapter in the chain; when no adapter is left, the question stays open. It SHALL present the request as request-briefing "In-session presentation" defines. For a question with candidate answers, the human SHALL be offered each candidate, writing an own answer, and answering later; a picked candidate's label SHALL be the answer. Answering a question SHALL take one step: neither path SHALL ask whether the answer changes a requirement, and neither SHALL list requirements. The adapter MUST NOT use `ask_user_question` from `rpiv-ask-user-question` or any other tool or event that another extension can answer. The answer's `by` SHALL be the current forge login, and its adapter `in-session`.

#### Scenario: Approve in the TUI
- **WHEN** `spec_gate define` runs with `hasUI` true and the human selects approve without notes
- **THEN** the outcome is `approved` with adapter `in-session`

#### Scenario: Unavailable without UI
- **WHEN** a tool requests an approval in print mode (`hasUI` false) and the chain is `[in-session, forge]`
- **THEN** the in-session adapter is skipped and the forge adapter receives the request

#### Scenario: Answer later in session
- **WHEN** `spec_question` runs with the chain `[in-session, forge]` and the human chooses "answer later"
- **THEN** the question's latest `question-open` entry has class `non-blocking` and a forge request with mode `async` is posted

#### Scenario: Question candidate picked in session
- **WHEN** `spec_question` sends Q2 with candidates `per-user limits` and `per-IP limits` through the `select` path, and the human picks `per-user limits`
- **THEN** Q2 is answered `per-user limits` and no further prompt is shown

#### Scenario: Own answer instead of a candidate
- **WHEN** `spec_question` sends Q2 with candidates in session and the human chooses to write their own answer and types `no limit`
- **THEN** Q2 is answered `no limit`

#### Scenario: Empty required text in the fallback
- **WHEN** a stuck report or an amendment is asked through the `select` fallback, and the human picks request changes or writes an empty answer
- **THEN** the outcome is `dismissed`

#### Scenario: Empty note on a prose gate in the fallback
- **WHEN** a prose gate is asked through the `select` fallback, the human picks request changes, leaves the note empty, and then cancels the repeated note prompt
- **THEN** the note is asked again, nothing is recorded, and the gate stays pending on the forge

#### Scenario: Dialog in the TUI
- **WHEN** `spec_gate define` runs in session with `ctx.mode` `tui` and `ctx.ui.custom` available
- **THEN** the request is shown in one custom dialog and no `ctx.ui.select` or `ctx.ui.input` call is made

#### Scenario: Select chain in RPC mode
- **WHEN** `spec_gate define` runs in session with `hasUI` true and `ctx.mode` `rpc`
- **THEN** the request is asked through `ctx.ui.select` and no custom dialog is opened

#### Scenario: Fallback when the dialog draws nothing
- **WHEN** `spec_stuck` runs in session with `ctx.mode` `tui` and `ctx.ui.custom` resolves `undefined` without any input
- **THEN** the request is asked again through `ctx.ui.select`, and the answer comes from that select

#### Scenario: Same answer on both paths
- **WHEN** the same plan gate request with overridable units is answered once in the dialog and once through the select chain, both times by picking approve, writing the note `ok`, and setting U1's Difficulty to `high`
- **THEN** both answers are `approved_with_notes` with notes `ok` and the override `{ unit: U1, difficulty: high }`

#### Scenario: Cancelled gate dialog
- **WHEN** `spec_gate define` posts its gate comment and the human cancels the dialog
- **THEN** nothing is recorded, the gate stays pending on the forge, and the change stays in `define`

### Requirement: Forge command comments
The forge adapter SHALL read command answers only from plain comments whose first line starts with `/livespec `, created after the request, and SHALL accept these commands:
- `approve [notes]`
- `changes <notes>`
- `dismiss [notes]`
- `choose <option-id> [notes]`
- `answer Q<n> <text>`
- `set U<n> difficulty <low|medium|high>`
- `set U<n> tags <a,b,…>`

Commands SHALL answer only requests that have an own `request` comment: questions, stuck reports, rule asks, amendments, and gate requests posted before prose gates. A prose gate MUST NOT be answered by a command, and a command comment MUST NOT count as its reply. A command that would only have answered a prose gate SHALL be ignored with a card warning saying to answer with 👍 or 👎 on the gate comment.

An `answer` command that contains the removed `--changes` flag MUST NOT answer the question; it SHALL be treated as a comment that cannot be parsed, and its card warning SHALL say that `--changes` was removed and that requirement changes now follow from spec edits.

An answer SHALL count only when `getPermission(author)` returns `write` or `admin`. A comment from an author without that permission, created before the request, that cannot be parsed, or that is ambiguous among pending requests MUST be ignored and reported as a card warning naming the reason. A comment whose author is the plugin's own login SHALL be accepted like any other.

The question class is not a human choice: `/livespec class` and the `--class` flag of `answer` MUST be reported as unparseable and ignored, and own `class` comments written before this rule MUST be ignored.

#### Scenario: Approve by a writer
- **WHEN** a user with `write` permission comments `/livespec approve looks good` after a pending `gate:define` `request` comment posted before prose gates
- **THEN** the next poll completes the gate with `approved_with_notes`, notes `looks good`, and `by` that user

#### Scenario: Command on a prose gate
- **WHEN** the only pending request is a prose define gate and a writer comments `/livespec approve`
- **THEN** the gate stays pending and the card warns to answer with 👍 or 👎 on the gate comment

#### Scenario: Command without write access ignored
- **WHEN** a user with `read` permission comments `/livespec answer Q2 yes` on Q2's pending request
- **THEN** the request stays pending and the card warns that the comment was ignored for missing write access

#### Scenario: Command before the request ignored
- **WHEN** a `/livespec answer Q2 yes` comment was created before Q2's pending request
- **THEN** it does not answer the request

#### Scenario: Answer that changes a requirement
- **WHEN** a writer comments `/livespec answer Q2 use per-user limits --changes rate-limit/Requirement: Per-IP cap` on Q2's pending request
- **THEN** Q2 stays open, its request stays pending, and the card warns that `--changes` was removed

#### Scenario: Answer with a class
- **WHEN** a writer comments `/livespec answer Q2 use per-user limits --class non-blocking` on Q2's pending request
- **THEN** Q2 stays open, its request stays pending, and the card warns that the comment could not be parsed

#### Scenario: Class command applied once
- **WHEN** a writer comments `/livespec class Q2 non-blocking` while Q2 is blocking and its request is pending, and a poll runs
- **THEN** Q2 stays blocking, no `class` comment is written, and the card warns that the comment could not be parsed

#### Scenario: Class command recorded across sessions
- **WHEN** an own `class` comment written before this rule records `/livespec class Q2 non-blocking`, Q2 is blocking, and a new session polls while Q2's request is pending
- **THEN** Q2 stays blocking

#### Scenario: Class command already matching
- **WHEN** Q2 is non-blocking and a writer comments `/livespec class Q2 blocking`
- **THEN** Q2 stays non-blocking and no `class` comment is written

#### Scenario: Class rewrite conflict retried
- **WHEN** a writer comments `/livespec class Q2 non-blocking` and the next poll runs
- **THEN** the issue body is not written for Q2
