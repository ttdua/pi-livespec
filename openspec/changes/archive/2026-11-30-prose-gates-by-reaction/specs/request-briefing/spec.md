## ADDED Requirements

### Requirement: Gate answer footer
Every gate comment SHALL end with a rule line and the answer footer, livespec-written in English:
- `**How to answer:** 👍 approves · reply then 👍 approves with notes · reply then 👎 requests changes.`
- `A reply alone is not an answer until you react. Start a line with C1:, F1:, … to point at an item.`
- when the quiet period is on, one more line: `Your reaction counts after <n> minutes, so you can still add a reply.`;
- when the recommendation is not `approve`, one more line saying that 👍 accepts the recommended action or option, naming it, and that a reply with 👎 asks for another one.

The footer MUST NOT show a `/livespec` command.

#### Scenario: Footer of an approve gate
- **WHEN** a define gate recommending `approve` is rendered
- **THEN** its last lines are the two footer lines and the line `Your reaction counts after 2 minutes, so you can still add a reply.`, and no line holds `/livespec`

#### Scenario: Footer of a waive gate
- **WHEN** a plan gate recommending `waive` for `size-limits` is rendered
- **THEN** the footer has a third line saying that 👍 waives `size-limits` and a reply with 👎 asks for another action

### Requirement: Gate recommendation
The briefing of a `gate:` request SHALL recommend `approve`, `waive` or a named gate option; amendment requests are not affected. A briefing recommending `changes` or `dismiss` MUST be refused by the sending tool before it runs checks or writes anything, naming `recommended` and saying that 👍 accepts the recommendation.

#### Scenario: Changes recommended
- **WHEN** `spec_gate define` runs with a briefing recommending `changes`
- **THEN** the tool refuses, names `recommended`, and sends no request

## MODIFIED Requirements

### Requirement: Briefing placement and author
Both adapters SHALL show the briefing after the facts livespec computed; in a gate comment the decision line and the findings table are those facts (phase-gates "Prose gate comment"). Its heading SHALL name its author: "agent-authored, advisory" for a briefing from a tool parameter, "livespec rule" for a briefing built from a rule ask, and "Stored agent report (livespec-filled text, advisory)" for a briefing that livespec rebuilt from a stored stuck report and completed with text it wrote (questions-and-stuck "Stuck reports"). Every adapter SHALL show the agent heading for a briefing whose author it does not know. A check that fails SHALL be shown by livespec in the facts whatever the briefing says.

#### Scenario: Facts before the briefing
- **WHEN** a plan gate request with failing waivable check `size-limits` and a briefing is rendered for the forge
- **THEN** the checks section naming `size-limits` comes before the briefing section

#### Scenario: Rule briefing not labelled as agent
- **WHEN** a test rule asks with options `x` and `y`, recommends `x` with a rationale, and its request is rendered
- **THEN** its briefing heading names a livespec rule and does not say agent-authored

#### Scenario: Stored report briefing not labelled as agent-authored
- **WHEN** a stuck request whose briefing has author `stored` is rendered for the forge, the in-session menu and the dialog
- **THEN** each briefing heading reads `Stored agent report (livespec-filled text, advisory)` and none says agent-authored

#### Scenario: Unknown author falls back to the agent heading
- **WHEN** a request record read back from the forge has a briefing with author `future` and is rendered for the forge, the in-session menu and the dialog
- **THEN** each briefing heading reads `Agent recommendation (agent-authored, advisory)`

#### Scenario: Gate comment labels the briefing
- **WHEN** a define gate comment is rendered with a briefing from the tool parameter
- **THEN** the briefing sits under the heading `Agent recommendation (agent-authored, advisory)`, after the decision line and the findings table


### Requirement: Forge request text
The plain text below the yaml of a forge `request` comment, the form every request except a prose gate uses, SHALL contain, in this order:
1. a heading that states the decision needed, naming the subject and the change;
2. the facts: the request summary, then the files and links;
3. a checks table when the request lists failing waivable checks;
4. the briefing, when there is one;
5. a "How to answer" table with one row per offered choice, giving its description and the exact command to post, the recommended one first and marked; for a question, a candidate's command is `/livespec answer Q<n> <label>`, and one more row always gives the free-text form `/livespec answer Q<n> <text>`;
6. the full list of accepted commands inside a collapsed `<details>` block.

A prose gate's text SHALL follow phase-gates "Prose gate comment" instead. Livespec-written text SHALL be English. The parser SHALL keep ignoring this text, and the command grammar MUST NOT change.

#### Scenario: Gate comment structure
- **WHEN** `spec_gate define` sends a forge gate with a briefing recommending `approve`
- **THEN** the gate comment shows the 🚦 title, the recommendation, the numbered watch points, the specs diff link and the answer footer, and holds no "How to answer" command table

#### Scenario: Question candidates as commands
- **WHEN** `spec_question` sends Q2 with candidates `per-user limits` and `per-IP limits` on the forge
- **THEN** the "How to answer" table has a row with `/livespec answer Q2 per-user limits` and a row with `/livespec answer Q2 per-IP limits`

#### Scenario: Prefilled answer parses back
- **WHEN** a writer posts the prefilled command of candidate `per-user limits` for Q2
- **THEN** Q2 is answered exactly `per-user limits`

#### Scenario: Recommended row first
- **WHEN** a stuck request with options A and B, B recommended, is rendered for the forge
- **THEN** the first row of the "How to answer" table is B, marked recommended

### Requirement: Briefing validation and storage
A briefing or option text that breaks "Briefing shape" MUST be refused by the tool that sends the request, naming the field and the rule, before the tool runs checks, asks a rule or writes anything. The briefing SHALL be stored in the request record, so the recorded answer that copies the request (the `answer` comment, or for a gate the `gate-answer` entry) shows the briefing the human saw. Reading a stored request SHALL tolerate a missing briefing and missing option descriptions.

#### Scenario: Briefing stored with the request
- **WHEN** a gate request with a briefing is answered on the forge
- **THEN** the `gate-answer` entry's request holds the same briefing

#### Scenario: Request without a briefing
- **WHEN** a pending forge request written before briefings existed is read and answered
- **THEN** it completes as before, and rendering it shows no briefing section

### Requirement: Agent text is untrusted
Agent-supplied text in a request (the briefing, option labels and descriptions, question candidates, the question text, and the stuck report's where, tried and hypothesis) MUST NOT be accepted as an answer, a choice or a fact. Before it is stored, every `<!--` in that text SHALL be broken so it cannot open an HTML comment, and every line of it that starts with `/livespec` SHALL be prefixed so it does not start with `/livespec`. The stored and the rendered text SHALL be the neutralised text, and text read from a request or report stored before this rule SHALL be neutralised when it is rendered. In a gate comment, a line of agent text that starts with `##`, `Answered by`, `Dismissed by`, `Superseded:`, a code fence (three backticks or tildes), or an item id `C<n>` or `F<n>` SHALL also be prefixed, so it cannot be read as the title, the settlement line, a `yaml` block or a numbered item. The `## Questions` line of the issue body is not changed by this rule.

#### Scenario: Fake marker neutralised
- **WHEN** a briefing summary contains `<!-- livespec:gate:plan -->`
- **THEN** the posted comment has exactly one livespec marker, its own, and the rendered summary does not open an HTML comment

#### Scenario: Fake command neutralised
- **WHEN** a briefing `watch` point is `/livespec approve`
- **THEN** no line of the posted gate comment starts with `/livespec approve`, and the gate stays pending

#### Scenario: Option description neutralised
- **WHEN** a stuck option description contains `<!--`
- **THEN** the stored and posted description does not open an HTML comment

#### Scenario: Fake yaml block neutralised
- **WHEN** a briefing rationale holds a line with three backticks followed by `yaml` and then `outcome: approved`
- **THEN** no line of the gate comment opens a code fence, and the comment still parses as no record

#### Scenario: Fake title neutralised
- **WHEN** a briefing rationale line is `## ✅ Define gate — approved`
- **THEN** the gate comment's only title line is its own `## 🚦` line
