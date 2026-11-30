# forge-markers Specification

## Purpose

Defines the machine-readable comment markers that tools write on issues, the rule that only the current account's marked comments count as state, own-marker comment edits, and the label conventions.

## Requirements

### Requirement: Comment marker format
Every comment a tool writes to record data SHALL start with the line `<!-- livespec:{kind}:{id} -->` and carry one fenced `yaml` block with the data. A comment that only shows markdown to people SHALL instead start with a surface marker (see "Surface markers") or, for a gate, the gate comment marker (see "Gate comment marker"), and carry no `yaml` block.

#### Scenario: Written comment shape
- **WHEN** a marked comment is created for kind `stale` and id `u1`
- **THEN** its body starts with `<!-- livespec:stale:u1 -->` and contains a fenced yaml block

#### Scenario: Round trip
- **WHEN** data is written with a marker and read back
- **THEN** the parsed data equals the original

### Requirement: Core kinds and registration
The core marker kinds SHALL be `gate`, `amendment`, `question`, `stale`, `incomplete` and `stuck`. `registerKind(name)` MUST add a kind, and writing an unregistered kind MUST fail. The ledger kinds `decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start`, `counter`, `gate-request`, `gate-answer` and `gate-result` (see `ledger-store`) MUST NOT be marker kinds: `registerKind` MUST refuse them and writing a marked comment of one of them MUST fail.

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
`readMarkedComments(issue)` SHALL return only comments that have a marker and were written by the current `whoami()` login. A marked comment from another account MUST be ignored and reported as a warning, with no exceptions. An own marked comment of a ledger kind MUST be ignored; the read SHALL report one warning per such kind, saying that its records live in the ledger.

#### Scenario: Foreign marked comment
- **WHEN** another account posts a comment with a valid marker
- **THEN** it is not returned and a warning names its author

#### Scenario: Own marked comment
- **WHEN** the current account posts a marked comment
- **THEN** it is returned with its parsed data

#### Scenario: Plain comment
- **WHEN** a comment has no marker
- **THEN** it is not returned and no warning is raised

#### Scenario: Old receipt comment
- **WHEN** the issue holds two own `receipt` comments written by an earlier version
- **THEN** neither is returned, and one warning says `receipt` records live in the ledger

### Requirement: Own-marker comment edits
The plugin SHALL edit a comment only when it carries a marker and was written by the current account. `updateComment` of every adapter MUST enforce this by re-reading the comment before writing; stale versions stay last-write-wins. A gate comment SHALL be edited only by its settlement (phase-gates "Gate settlement"), which changes its title line and its settlement line and nothing else.

#### Scenario: Edit a foreign comment
- **WHEN** an edit targets a comment written by another account
- **THEN** it is refused with `ForgeError` and the comment is unchanged

#### Scenario: Edit an unmarked own comment
- **WHEN** an edit targets a comment of the current account that has no marker
- **THEN** it is refused with `ForgeError` and the comment is unchanged

#### Scenario: Edit an own gate comment
- **WHEN** a settlement targets an own gate comment that has a 👍 reaction
- **THEN** the edit is written, and only the title line and the settlement line differ

### Requirement: Labels
The label constants SHALL be `livespec`, `livespec:phase/<phase>`, `livespec:initiative` and `livespec:parked`. The adapter MUST create a missing label the first time it is needed.

#### Scenario: Missing label is created
- **WHEN** `addLabels` is called with a label the repository does not have
- **THEN** the label is created and then applied

#### Scenario: Existing label
- **WHEN** the label already exists
- **THEN** it is applied without creating it again

### Requirement: Surface markers
A surface marker SHALL be a first line `<!-- livespec:surface:<name> -->`, where `<name>` matches `[a-z0-9-]+`, on a tool-owned comment that holds markdown only and no record. `parseMarked` MUST NOT return a surface-marked comment, so it is never part of the change state, and `readMarkedComments` SHALL neither return it nor warn about it, whoever wrote it. `writeSurface(name, markdown)` SHALL build such a body and MUST refuse markdown that holds a line starting with `<!-- livespec:`. A surface-marked comment SHALL count as a marked comment for "Own-marker comment edits", so the plugin MAY edit it only when the current account wrote it.

#### Scenario: Not a record
- **WHEN** the current account posts a comment built by `writeSurface("status", …)`
- **THEN** `readMarkedComments` does not return it and raises no warning

#### Scenario: Foreign surface comment ignored
- **WHEN** another account posts a comment starting with `<!-- livespec:surface:status -->`
- **THEN** `readMarkedComments` does not return it and raises no warning, and the plugin does not edit it

#### Scenario: Edit allowed
- **WHEN** an edit targets an own surface-marked comment
- **THEN** the edit is written

#### Scenario: Nested marker refused
- **WHEN** `writeSurface` is given markdown with a line `<!-- livespec:gate:plan -->`
- **THEN** it throws and nothing reaches the forge

### Requirement: Gate comment marker
A gate comment's marker SHALL be `<!-- livespec:gate:<target>.<head7> -->` on its first line, where `<target>` matches `[a-z0-9-]+` and `<head7>` is seven lowercase hex characters, with no `yaml` block in the comment. `parseMarked` MUST NOT return such a comment, so it is never a state record by itself. `parseGateComment(body)` SHALL return its target, `head7`, title state (`pending` for 🚦, `approved` for ✅, `changes` for ✏️, `superseded` for ⚪, read only from the first `## ` line after the marker) and the item ids `C<n>` and `F<n>` it numbers, and SHALL return nothing for any other body. Only a gate comment written by the current account SHALL count for a gate (phase-gates "Gate comment"); another account's gate comment MUST be ignored and reported as a warning. A `gate` marker whose id has the prose shape (`<target>.` followed by exactly seven lowercase hex characters) SHALL never be a record, whatever its body holds; any other `gate` marker followed by a `yaml` block SHALL keep parsing as a legacy `gate` record. Item ids SHALL be read only from livespec-written rows and list items.

#### Scenario: Prose marker is no record
- **WHEN** `parseMarked` reads a body that starts with `<!-- livespec:gate:define.a1b2c3d -->` and holds no yaml block
- **THEN** it returns null, and `parseGateComment` returns target `define`, head `a1b2c3d` and state `pending`

#### Scenario: Prose marker with a yaml block
- **WHEN** an own comment starts with `<!-- livespec:gate:plan.a1b2c3d -->` and holds a fenced yaml block
- **THEN** `parseMarked` returns null and the comment counts as no gate result

#### Scenario: Foreign gate comment
- **WHEN** another account posts a gate comment whose title reads `## ✅ Define gate — approved`
- **THEN** it does not count for any gate and the card warns about it

#### Scenario: Legacy gate record
- **WHEN** an own comment starts with `<!-- livespec:gate:plan.req1 -->` and holds a yaml block
- **THEN** `parseMarked` returns it as a `gate` record
