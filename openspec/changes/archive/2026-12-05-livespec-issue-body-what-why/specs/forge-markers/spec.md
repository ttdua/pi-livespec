## ADDED Requirements

### Requirement: Fixed comment templates
The close summary and the initiative close summary SHALL be built from a fixed template in code with named slots. A slot is either computed by code or a prose slot that an agent or a person fills; the template text outside the slots MUST NOT depend on agent text. A prose slot SHALL accept one agent text only through `quoteAgentText`, and no tool SHALL concatenate agent text into these comments outside a slot. The gate comment and the blocked (request) comment SHALL be rendered through the `gate` and `blocked` templates with computed slots only: their agent text (briefing, question text, options) keeps going through the existing neutralizers (`neutraliseGateText`, `inert` and the request-briefing text rules), which `quoteAgentText` also applies first, so one escaping rule set exists. A question request renders through the `blocked` template. The `question` and `status` templates MAY be defined without a caller until a later change moves those comments onto them; the status comment of a pull request keeps its own renderer (pull-request-surface "Status comment"). Data comments such as `stale`, `incomplete`, `stuck` and `ship` stay as they are.

**Reason for the narrower scope (apply, final review I1):** moving gate and blocked text into prose slots would change comment text that existing tests and stored gate digests rely on, with no change in escaping strength.

#### Scenario: Prose only in slots
- **WHEN** a close summary is rendered with agent text in its `shipped` slot
- **THEN** the template lines outside the slot equal the template, and the text appears only inside the slot

#### Scenario: Unknown slot refused
- **WHEN** a render is asked to fill a slot the template does not name
- **THEN** it throws and no comment is written

### Requirement: Agent text is quoted
`quoteAgentText(text)` SHALL apply the existing neutralizers first (`neutralizeClosing` and the request-briefing text rules of "Agent text is untrusted"), so one escaping path exists, and SHALL then return the text as a block quote in which every line is prefixed with `> `, every `<!--` is broken so it cannot open an HTML comment, every line that starts with `/livespec` is prefixed so it does not start with `/livespec`, every closing keyword followed by an issue reference is neutralized, and a line that starts with a livespec marker, a code fence, `##`, `Answered by`, `Dismissed by`, `Superseded:`, or an item id `C<n>` or `F<n>` cannot be read as one. The result MUST NOT form a task list item, a fence, or a `<details>` element that outlives the quote.

#### Scenario: Forged marker
- **WHEN** the agent text holds a line `<!-- livespec:gate:x.abcdef1 -->`
- **THEN** no line of the rendered comment starts with `<!-- livespec:` except the template's own marker

#### Scenario: Closing keyword
- **WHEN** the agent text says `Fixes #12`
- **THEN** the rendered text does not hold a closing keyword followed by an issue reference

#### Scenario: Details element
- **WHEN** the agent text holds `<details>` without `</details>`
- **THEN** the lines after the slot are not inside a details element

#### Scenario: Open fence
- **WHEN** the agent text opens a code fence and never closes it
- **THEN** the template lines after the slot are not inside a code block

## MODIFIED Requirements

### Requirement: Core kinds and registration
The core marker kinds SHALL be `gate`, `amendment`, `question`, `stale`, `incomplete` and `stuck`. `registerKind(name)` MUST add a kind, and writing an unregistered kind MUST fail. The ledger kinds `decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start`, `counter`, `gate-request`, `gate-answer`, `gate-result`, `unit-plan`, `unit-done` and `question-open` (see `ledger-store`) MUST NOT be marker kinds: `registerKind` MUST refuse them and writing a marked comment of one of them MUST fail.

#### Scenario: Registered kind
- **WHEN** `registerKind("review-lane")` is called and a comment of that kind is written
- **THEN** the write succeeds

#### Scenario: Unknown kind
- **WHEN** a comment of an unregistered kind is written
- **THEN** the write throws before reaching the forge

#### Scenario: Ledger kind refused
- **WHEN** a marked comment of kind `receipt` or `gate-result` is written
- **THEN** the write throws before reaching the forge

### Requirement: Only own marked comments count
`readMarkedComments(issue)` SHALL return only comments that have a marker and were written by the current `whoami()` login. A marked comment from another account MUST be ignored and reported as a warning, with no exceptions. An own marked comment of a ledger kind MUST be ignored; the read SHALL report one warning per such kind, saying that its records live in the ledger, except for a comment whose id some ledger entry holds in `from` (a migrated comment), which SHALL be ignored without a warning.

#### Scenario: Foreign marked comment
- **WHEN** another account posts a comment with a valid marker
- **THEN** it is not returned and a warning names its author

#### Scenario: Own marked comment
- **WHEN** the current account posts a marked comment
- **THEN** it is returned with its parsed data

#### Scenario: Plain comment
- **WHEN** a comment has no marker
- **THEN** it is not returned and no warning is raised

#### Scenario: Migrated comment
- **WHEN** an own `receipt` comment `501` has a ledger entry with `from: "501"`
- **THEN** the comment is ignored and no warning is raised for it

#### Scenario: Old receipt comment
- **WHEN** the issue holds two own `receipt` comments written by an earlier version
- **THEN** neither is returned, and one warning says `receipt` records live in the ledger
