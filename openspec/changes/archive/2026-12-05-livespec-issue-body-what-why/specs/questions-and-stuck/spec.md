## MODIFIED Requirements

### Requirement: Question tool
`spec_question` SHALL append a `question-open` ledger entry with id `Q<n>`, class `blocking` and the text, with the next free number (the highest `Q` id in the ledger plus one); on a body that still holds `## Questions` it MUST refuse and name `/livespec migrate-comments`. The agent MUST NOT choose the class: a call with a `class` parameter MUST be refused, writing nothing. Only livespec code MAY raise a question as non-blocking (finding-routing "Route effects"). The question SHALL then go through the approver with kind `question`: mode `blocking` for blocking questions and `async` for non-blocking ones. `spec_question` with `reask: Q<n>` SHALL send an open question again. The question text MUST be one line.

The agent MUST give two to four candidate answers, each with a label and a description, and MUST recommend one with a rationale (see request-briefing "Briefing shape"); a call without them MUST be refused, writing nothing. Livespec SHALL give the candidates the option ids `A`, `B`, `C` and `D` in the order given, and `recommended` SHALL name one of those ids. A candidate label MUST be one line with no leading, trailing or repeated whitespace, MUST NOT contain a word starting with `--`, and MUST differ from every other candidate label, so its prefilled `/livespec answer` command parses back to exactly that label. The human SHALL stay free to write any other answer. Candidates SHALL NOT be written into the `question-open` entry. With `reask`, the candidates of the new call SHALL be used.

#### Scenario: Blocking by default
- **WHEN** `spec_question` runs with text, two candidates, `recommended: A` and a rationale
- **THEN** the ledger gains a blocking `question-open` entry `Q<n>` with the text and a blocking request is sent

#### Scenario: Non-blocking proposal
- **WHEN** `spec_question` runs with class `non-blocking`
- **THEN** the tool refuses, says the class was removed, and writes nothing

#### Scenario: Question without candidates refused
- **WHEN** `spec_question` runs with only text
- **THEN** the tool refuses, names `candidates`, and writes nothing

#### Scenario: Reask needs candidates
- **WHEN** `spec_question` runs with `reask: Q1` and no candidates
- **THEN** the tool refuses, names `candidates`, and sends nothing

#### Scenario: Candidate answers sent
- **WHEN** `spec_question` runs with candidates `per-user limits` and `per-IP limits`, `recommended: A` and a rationale
- **THEN** the request has options `A` and `B` with those labels and descriptions, the briefing recommends `A`, and the `question-open` entry holds only the question text

#### Scenario: Too many candidates
- **WHEN** `spec_question` runs with five candidates
- **THEN** the tool refuses and writes nothing

#### Scenario: Candidate label that cannot round-trip
- **WHEN** `spec_question` runs with a candidate labelled `limit --class blocking`
- **THEN** the tool refuses, names the candidate, and writes nothing

### Requirement: Question answers
When a question is answered, the plugin SHALL:
1. write a `question` comment with the class its latest `question-open` entry holds, the answer, `by`, `at` and the adapter.

Answering a question SHALL NOT untick a unit, write a `stale` comment or move the phase; an answer that needs a requirement change is applied by editing the spec, and the spec edit cascades (see "Spec-diff requirement cascade"). The `question` comment SHALL NOT carry `changes_requirement`; one stored before this change SHALL still be read without error.

The human SHALL NOT set a class when answering; choosing "answer later" in session appends a `question-open` entry with `class: non-blocking` and the same text, which makes the question non-blocking (approver-adapters "In-session adapter"). With a chain that has no in-session adapter, a question stays blocking until it is answered; the class is the one its `question-open` entry holds. A pending question request SHALL take its effective mode from the question's current class. A dismissed question stays open. No gate SHALL open while a blocking question is open.

#### Scenario: Answer written back
- **WHEN** Q1 is answered `use 60s windows`
- **THEN** the change state reads Q1 as answered with `use 60s windows` from the own `question` comment, and that comment has no `changes_requirement`

#### Scenario: Answer in build changes nothing else
- **WHEN** in `build`, U3 is done, and Q3 is answered
- **THEN** U3 stays ticked, no `stale` comment is written, and the change stays in `build`

#### Scenario: Human reclassifies
- **WHEN** an open blocking Q2 is shown in session with the chain `[in-session, forge]` and the human chooses "answer later"
- **THEN** Q2's latest `question-open` entry has class `non-blocking`, its forge request counts as async, and neither the next step nor `spec_gate` waits for it

### Requirement: Spec-diff requirement cascade
The plugin SHALL cascade every changed requirement, as "Requirement baseline" defines and "Integration-branch exclusion" limits, once per content change: a revert to an earlier text is a change too. For those requirements, the plugin SHALL, in this order:
1. write a `stale` comment that names those requirements with their content digests at HEAD, `define` and every phase after it, and every unit whose `Covers` names one of them, done or not, which MAY be none;
2. append a `unit-done` entry with `done: false` for each named unit that is done, skipping a unit whose latest entry already says not done;
3. move the change back to `define` when it is past define.

While a lock exists, stale units MUST need an amendment before the plan gate opens again. The `change_iterations` count SHALL be the number of cascades that moved the change back to define from a later phase after a plan gate was approved. It is derived from own `stale` comments, so retrying never counts twice. Completion MUST be idempotent: rerunning after a partly applied cascade SHALL finish the missing `unit-done` entries and phase move without writing a second `stale` comment for the same content. A question answer SHALL never start a cascade.

#### Scenario: Spec edit sends the change back
- **WHEN** in `build` after the plan lock, a commit edits the text of `rate-limit/Requirement: Per-IP cap`, U3 covers it and is done, U1 does not cover it, and `/livespec next` runs
- **THEN** the change is in `define`, U3 is unticked and stale, U1 is unchanged, a `stale` comment names that requirement and U3, and `change_iterations` is 1, with no question asked

#### Scenario: Edit no done unit covers
- **WHEN** in `build` after the plan lock, a commit edits a requirement that only the pending unit U4 covers, and `spec_gate build` runs
- **THEN** every done unit stays ticked, a `stale` comment names the requirement and U4, U4 is stale, the change is in `define`, and `spec_gate build` refuses because `build` is no longer the current phase

#### Scenario: Same edit cascades once
- **WHEN** a cascade for an edit of `rate-limit/Requirement: Per-IP cap` was applied, U3 was then amended, and the cascade runs again at the same HEAD
- **THEN** no new `stale` comment is written, U3 is not stale, and `change_iterations` does not rise

#### Scenario: Further edit of the same requirement
- **WHEN** after a cascade for `rate-limit/Requirement: Per-IP cap` and an amendment of U3, a new commit changes that requirement's text again and the cascade runs
- **THEN** a new `stale` comment names it and U3 again

#### Scenario: Edit reverted after a cascade
- **WHEN** a cascade for an edit of `rate-limit/Requirement: Per-IP cap` was applied, the define and plan gates were not approved again, and a commit restores the requirement's text at the baseline
- **THEN** a new `stale` comment names that requirement with the restored digest

#### Scenario: Second edit while in define
- **WHEN** a counted cascade moved the change to `define`, and a commit then edits a different requirement and the cascade runs
- **THEN** a second `stale` comment names that requirement and `change_iterations` does not rise

#### Scenario: Retried cascade counts once
- **WHEN** a cascade's `stale` comment is written, the `unit-done` append fails, and the next `session_start` runs the cascade again
- **THEN** U3 is unticked, the change is in `define`, exactly one `stale` comment exists for that edit, and `change_iterations` rose by one
