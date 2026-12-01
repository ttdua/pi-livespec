## MODIFIED Requirements

### Requirement: Change new tool
Without `from_fix`, `change_new <name>` SHALL create only the change issue: its title is the kebab-case name, its labels are `livespec` and `livespec:phase/shape`, and its body starts with the lines `Depends: —`, `Capabilities: new [], modified []` and `Product impact: —`, followed by the status note region and empty `Why`, `What changes`, `Out of scope`, `Affected specs`, `Design`, `Changelog` and `Durable docs` sections, and with no `Questions` or `Units` section. It MUST NOT create or rename a branch. It MUST refuse a name that is not kebab-case or that equals the title of an open `livespec` issue. With the parameter `from_fix: true` (written `--from-fix`) it SHALL instead behave as small-fix-lane "Move a fix into a change".

#### Scenario: Create change
- **WHEN** `change_new rate-limit` is called
- **THEN** one issue titled `rate-limit` exists with labels `livespec` and `livespec:phase/shape`, `parseChange` of its body gives `depends: []`, `capabilities: { new: [], modified: [] }` and `productImpact: "—"`, and no branch is created

#### Scenario: Duplicate name
- **WHEN** an open `livespec` issue titled `rate-limit` exists and `change_new rate-limit` is called
- **THEN** the tool refuses and creates nothing

#### Scenario: From a fix
- **WHEN** `change_new` is called with `name: rate-limit` and `from_fix: true` on `fix/limit`
- **THEN** the issue is created in `livespec:phase/define` and the branch is renamed to `livespec/rate-limit`

### Requirement: Spec write tool
After a change issue is created, `spec_write` SHALL be the only tool that writes the `Capabilities` and `Product impact` lines and the `## Why`, `## What changes`, `## Out of scope` and `## Design` sections, and `## Affected specs` rendered from `Capabilities` with its spec diff link of the change issue body. It SHALL write the section with the version it read, and every line outside the written section MUST stay byte-identical. On a version conflict it MUST write nothing and report the conflict.

#### Scenario: Write proposal
- **WHEN** `spec_write` writes `What changes` of the fixture change body
- **THEN** the issue body has the new `## What changes` and every other line is byte-identical

#### Scenario: Create missing section
- **WHEN** the body has no `## Design` and `spec_write` writes `Design`
- **THEN** `## Design` is added after `## Out of scope`

#### Scenario: Conflict
- **WHEN** the issue body changes between the tool's read and its write
- **THEN** nothing is written and the result reports the conflict

### Requirement: Spec write validation
`spec_write` MUST validate the content before writing: `Capabilities` as `new [..], modified [..]` with kebab-case names, and `Why`, `What changes` and `Design` non-empty and `Out of scope` possibly `—`, each with no level-2 heading. The resulting body MUST still parse as a change. A section other than `Capabilities`, `Product impact`, `Why`, `What changes`, `Out of scope` and `Design` MUST be refused.

#### Scenario: Invalid capabilities
- **WHEN** `spec_write` is called for `Capabilities` with `new [Rate Limit]`
- **THEN** the tool refuses with a validation error and writes nothing

#### Scenario: Heading inside content
- **WHEN** the `Design` content contains a line starting with `## `
- **THEN** the tool refuses and writes nothing

#### Scenario: Unsupported section
- **WHEN** `spec_write` is called for `Units`, which now lives in the ledger
- **THEN** the tool refuses and names the tool that will own that section
