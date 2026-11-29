## MODIFIED Requirements

### Requirement: Comment marker format
Every comment a tool writes to record data SHALL start with the line `<!-- livespec:{kind}:{id} -->` and carry one fenced `yaml` block with the data. A comment that only shows markdown to people SHALL instead start with a surface marker (see "Surface markers") and carry no `yaml` block.

#### Scenario: Written comment shape
- **WHEN** a marked comment is created for kind `stale` and id `u1`
- **THEN** its body starts with `<!-- livespec:stale:u1 -->` and contains a fenced yaml block

#### Scenario: Round trip
- **WHEN** data is written with a marker and read back
- **THEN** the parsed data equals the original

## ADDED Requirements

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
