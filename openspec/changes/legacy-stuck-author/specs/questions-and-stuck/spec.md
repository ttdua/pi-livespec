## MODIFIED Requirements

### Requirement: Stuck reports
`spec_stuck` SHALL write a `stuck` comment containing:
- where the work stopped;
- what was tried, with links;
- a hypothesis;
- two or three options, each with a description;
- the recommended option and the rationale for it.

It SHALL then send a blocking request with kind `stuck`, those options with their descriptions, and a briefing whose summary is the hypothesis, whose `recommended` is the recommended option and whose `rationale` is the rationale. The hypothesis SHALL follow the briefing `summary` limits. An option without a description, a missing rationale or a hypothesis over the limit MUST be refused before anything is written. A stored report written before descriptions existed SHALL still be sent again when it has no request: each option without a description SHALL get the description `Option <id> of stuck report S<n>.`, and the request SHALL carry a briefing whose summary is the hypothesis, whose `recommended` is the stored recommended option (a stored report always holds one, as "Stuck reports" requires a recommended option) and whose `rationale` is the stored one or, when none is stored, `Recommended in stuck report S<n>.` The briefing author SHALL be `stored` when livespec filled an option description or the rationale, and `agent` otherwise (request-briefing "Briefing placement and author"). While a stuck report is unanswered, the next step MUST say to wait for the human's choice, and every gate MUST refuse. The answer SHALL be recorded as a `stuck` answer comment with the outcome, the chosen option, notes, by, at and the adapter; a dismissed answer has outcome `dismissed` and selects no option, recorded as `choice: ""`.

#### Scenario: Stuck report waits for a choice
- **WHEN** `spec_stuck` runs with options A, B and C (A recommended) and the chain is `[forge]`
- **THEN** a `stuck` comment and a pending request are posted, and the next step says to wait for the human's choice

#### Scenario: Option count enforced
- **WHEN** `spec_stuck` runs with one option
- **THEN** the tool refuses and writes nothing

#### Scenario: Choice recorded
- **WHEN** a writer comments `/livespec choose B` on the pending stuck request
- **THEN** a stuck answer comment records choice `B` and the next step no longer waits

#### Scenario: Option without a description
- **WHEN** `spec_stuck` runs with options A and B and B has no description
- **THEN** the tool refuses, names B's description, and writes nothing

#### Scenario: Old stuck report sent again
- **WHEN** stuck report S1, stored with no option description and no rationale, is open with no request and `spec_stuck` runs
- **THEN** S1's request is sent again with its stored options, each described, and a briefing with author `stored` recommending the stored option with the rationale `Recommended in stuck report S1.`

#### Scenario: Old stuck report missing only the rationale
- **WHEN** stuck report S1, stored with a description for every option but no rationale, is open with no request and `spec_stuck` runs
- **THEN** S1's request is sent again with the stored descriptions and a briefing with author `stored` and the rationale `Recommended in stuck report S1.`

#### Scenario: Old stuck report with all text stored
- **WHEN** stuck report S1, stored with a description for every option and a rationale, is open with no request and `spec_stuck` runs
- **THEN** S1's request is sent again with the stored descriptions and rationale and a briefing with author `agent`
