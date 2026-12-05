## ADDED Requirements

### Requirement: Status note
The status note of a change or initiative issue body SHALL follow the ownership lines (for an initiative, `Goal` and `Capabilities`) and come before the first `##` section, delimited by the lines `<!-- livespec:status -->` and `<!-- /livespec:status -->`. Tool code SHALL render it as a pure function of the change state, and it SHALL show the phase, the units done over all units (or "not planned yet"), the draft pull request link when a `PR` line exists, and the next human action, each on its own line, so a reader sees them without expanding anything. Tools SHALL rewrite only the text between the two lines, with the version they read, and every byte outside the region MUST stay unchanged. A body with no status region SHALL parse and serialize unchanged, and the region SHALL be added after the ownership lines on the next status write. Status writes SHALL be version-checked, retry once after a conflict, and then report it; a failed status write MUST NOT undo a ledger append, and the next status write repairs the note. The note SHALL be rewritten on every phase change, unit finish, amendment, park, resume, pull request open and close.

#### Scenario: Status note content
- **WHEN** a change is in `build` with U1 done and U2 pending, its `PR` line names #41, and a draft pull request is open
- **THEN** the note shows phase `build`, `1 of 2 units done`, the link to #41 and the next human action

#### Scenario: Only the region is rewritten
- **WHEN** the phase changes and the status is rewritten on a body whose `## Design` a human edited on the web
- **THEN** the lines outside the status region are byte-identical to the read body

#### Scenario: Position after ownership lines
- **WHEN** a body with `Depends`, `Capabilities` and `Product impact` lines gets its first status write
- **THEN** the region sits after those lines and before `## Why`, and parsing finds the lines and the region

#### Scenario: Conflict on a status write
- **WHEN** a human edits the body between the read and the status write twice in a row
- **THEN** the write reports the conflict, the ledger entry that came first stays, and the next status write succeeds

#### Scenario: No region yet
- **WHEN** a body without the markers is parsed and serialized
- **THEN** the output equals the input byte for byte

### Requirement: Forge alerts and fallback
A status note and any tool-rendered block that uses a GitHub alert (`> [!NOTE]`, `> [!WARNING]`) SHALL render it only when the adapter reports alert support. Without it, the block SHALL render as a plain block quote that starts with `> **Note:**` or `> **Warning:**`, with the same text. Support SHALL be a property of the adapter: always on for GitHub, and as forge-interface "Alert support" defines.

#### Scenario: Gitea without alerts
- **WHEN** the adapter is Gitea 1.21.5 and a status note is rendered
- **THEN** the note starts with `> **Note:**` and holds no `[!NOTE]` text

#### Scenario: Unknown version
- **WHEN** the Gitea version cannot be read
- **THEN** the fallback form is used

### Requirement: Change changelog
A change issue body SHALL hold a `## Changelog` section whose lines are `- <YYYY-MM-DD> — <one line>`. A tool SHALL only append lines; it MUST NOT edit or remove an earlier line. An approved amendment SHALL append exactly one line naming the amended unit or section, and the migration SHALL append one line. The phase gate digest of the body SHALL exclude the status region and the Changelog section.

#### Scenario: Amendment appends one line
- **WHEN** `unit_amend U2` is approved on 2026-12-02
- **THEN** `## Changelog` gains one line starting `- 2026-12-02 —` that names U2, and earlier lines are unchanged

#### Scenario: Earlier lines kept
- **WHEN** a human edited an earlier Changelog line on the web and a tool appends a line
- **THEN** the human's edit is kept

### Requirement: Unit contract and digest
A `unit-plan` ledger entry SHALL hold `{ title, difficulty?, tags?, block, dropped?, amends? }`, where `block` is the unit's body lines after the `### U<n>` heading and before the status line, every field line included, exactly as the body format wrote them (so `Difficulty`, `Tags`, `Fixes` and `Kind` are in it); `difficulty` and `tags` repeat the values in `block` for readers, and on a mismatch `block` wins. The entry holds no digest: it is computed, and `amends` names the approved amendment request. `readChange` SHALL build `Unit` from `block` with the field parser that the body format used, so `Depends: —` reads as no dependencies, `Kind: refactor` as kind `refactor`, and `Done means` items keep their labels. `unitDigest(unit)` SHALL be the sha256 of the contract as before: the lines of `Covers`, `Files`, `Done means`, `Scenarios`, `Depends`, `Verify`, `Kind` and, only when present, `Fixes`, in that order, with blank lines dropped, CR removed and trailing whitespace trimmed; `title`, `difficulty`, `tags` and the done state SHALL NOT affect it. Because lines and computation are unchanged, a plan approved before the migration keeps its locked digests.

#### Scenario: Example unit fields
- **WHEN** a `unit-plan` entry holds the block of the example unit U3
- **THEN** `readChange` gives Covers `rate-limit/Requirement: Per-IP cap`, Difficulty `medium`, Tags `[security, api]`, one Done means item labeled `cap`, Depends `U1`

#### Scenario: Depends dash
- **WHEN** the block has `Depends: —`
- **THEN** the unit's dependency list is empty

#### Scenario: Kind refactor
- **WHEN** the block has `Kind: refactor`
- **THEN** the unit has kind `refactor`

#### Scenario: Whitespace normalization
- **WHEN** a block has CRLF endings or trailing spaces on field lines
- **THEN** its digest equals the digest of the same block with LF endings and no trailing spaces

#### Scenario: Kind inside the block
- **WHEN** the block ends with a `Kind: refactor` line after `Fixes`
- **THEN** the digest includes `Kind` and equals the digest of the old body unit

#### Scenario: Digest stable across storage
- **WHEN** a unit is parsed from an old body and the migration writes its block as a `unit-plan` entry
- **THEN** `unitDigest` of the entry equals the digest of the parsed old unit

#### Scenario: Difficulty, Tags and done state excluded
- **WHEN** only `difficulty` or `tags` changes, or a `unit-done` entry is appended
- **THEN** the digest is unchanged

#### Scenario: Contract change alters digest
- **WHEN** a `Done means` item in `block` changes
- **THEN** the digest differs

### Requirement: Affected specs section
`## Affected specs` SHALL list the capabilities of the `Capabilities` line, `new` ones marked as new, each as a name, and SHALL add a spec diff link `<repo>/compare/<Base>...<Branch>` when the body has a `Branch` line; without one it SHALL list the names only. Tool code SHALL render the section, and it SHALL be rewritten when `Capabilities` or `Branch` changes.

#### Scenario: Link after start
- **WHEN** a change with `Base: abc1234`, `Branch: livespec/rate-limit` and `modified [rate-limit]` is rendered
- **THEN** the section lists `rate-limit` and a link to `compare/abc1234...livespec/rate-limit`

#### Scenario: Before start
- **WHEN** the body has no `Branch` line
- **THEN** the section lists the capability names and no link

### Requirement: Legacy body refusal
A change body that still holds `## Units` or `## Questions` is legacy. `readChange` SHALL still read its units and questions from those sections when the ledger holds no `unit-plan` or `question-open` entry, so the change can be shown and migrated. Every tool that writes a unit, a question, a status note or the body (`plan_units`, `unit_start`, `unit_finish`, `unit_amend`, `spec_question`, `spec_write`, `change_split`, the amendment and cascade completions) MUST refuse a legacy body, writing nothing, and say to run `/livespec migrate-comments <#issue>`. The next step of a legacy change SHALL be that command, ahead of every phase step.

#### Scenario: Write on a legacy body
- **WHEN** `unit_finish U1` runs on a change whose body still holds `## Units`
- **THEN** the tool refuses, names `/livespec migrate-comments`, and appends nothing

#### Scenario: Legacy body is still readable
- **WHEN** the body holds `## Units` with U1 and U2 and the ledger holds no `unit-plan` entry
- **THEN** `readChange` returns U1 and U2

#### Scenario: Next step names the migration
- **WHEN** a started change has a legacy body
- **THEN** the card's next step is `/livespec migrate-comments <#issue>`

## MODIFIED Requirements

### Requirement: Change issue body parsing
The system SHALL parse a change issue body into its ownership lines (`Base`, `Branch`, `Initiative`, `Depends`, `Capabilities`, `Product impact`, `PR`), the status note region, and the `## Why`, `## What changes`, `## Out of scope`, `## Affected specs`, `## Design`, `## Changelog` and `## Durable docs` sections. It SHALL also read a legacy `## Proposal` section as `## What changes`, and a legacy `## Questions` or `## Units` section as legacy content for the migration only. A new change body SHALL NOT hold `## Questions` or `## Units`, and SHALL serialize it back byte for byte, preserving unknown sections.

#### Scenario: Example body round trip
- **WHEN** the example change body from the LS-02 brief is parsed and serialized
- **THEN** the output equals the input byte for byte

#### Scenario: Optional ownership lines
- **WHEN** a body has no `Initiative`, `Depends` or `PR` line
- **THEN** parsing succeeds and those fields are absent

#### Scenario: Capabilities line
- **WHEN** the line is `Capabilities: new [], modified [rate-limit]`
- **THEN** `new` is empty and `modified` is `[rate-limit]`

#### Scenario: Unknown section kept
- **WHEN** a body contains a `## Notes` section
- **THEN** serializing keeps it unchanged

### Requirement: Initiative body parsing
The system SHALL parse an initiative body into the status note region, `Goal`, `Capabilities` and the `## Changes` list (checked state, issue number, change name, `Depends`), and serialize it back byte for byte.

#### Scenario: Example initiative round trip
- **WHEN** the example initiative body from the brief is parsed and serialized
- **THEN** the output equals the input byte for byte

#### Scenario: Change entries
- **WHEN** the list has `- [ ] #35 per-ip-cap — Depends: #34`
- **THEN** the entry has number 35, name `per-ip-cap` and depends `[#34]`

### Requirement: Tick and untick changes
`tickChange` and `untickChange` SHALL flip the checkbox of exactly one line in an initiative's `## Changes` list, identified by issue number, leaving every other byte unchanged; the status note region is rewritten by a separate status write ("Status note").

#### Scenario: Tick one change line
- **WHEN** `tickChange(body, 34)` runs on the example initiative
- **THEN** only the line for #34 changes from `- [ ]` to `- [x]`

#### Scenario: Missing change
- **WHEN** the number is not in the list
- **THEN** it returns an error

## REMOVED Requirements

### Requirement: Questions parsing

**Reason**: Questions are ledger records (`question-open`) and the own `question` result comment; the body no longer holds them.

**Migration**: `spec_question` appends `question-open` entries; `readChange` builds `Question` from them and from own `question` comments.

### Requirement: Unit parsing

**Reason**: Unit contracts are ledger `unit-plan` entries, read by `readChange`; the body no longer holds unit blocks.

**Migration**: `readChange` builds `Unit` from the `block` of the latest `unit-plan` entry (see ADDED "Unit contract and digest").

### Requirement: Unit digest

**Reason**: The digest is computed over the stored contract fields of a `unit-plan` entry, not over body lines; see ADDED "Unit contract and digest".

**Migration**: Replaced by ADDED "Unit contract and digest", which keeps the same computation.

### Requirement: Tick and untick units

**Reason**: Unit done state is a ledger `unit-done` entry; the body has no unit status lines.

**Migration**: `unit_finish` appends a `unit-done` entry with `done: true`; a rebuild appends one with `done: false`.
