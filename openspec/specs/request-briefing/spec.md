# request-briefing Specification

## Purpose

Defines the briefing that every human request can carry: the agent's or a rule's summary, points to watch, recommended choice and rationale; how it is validated, neutralised and stored; and how both adapters present it after livespec's facts, with livespec-written action descriptions, the forge request layout and the in-session menu.

## Requirements

### Requirement: Briefing shape
Every request SHALL carry a briefing (approver-adapters "Interaction contract"), with:
- `summary`: required, at most 600 characters, with no blank line;
- `watch`: zero to five points to check, each one line of at most 200 characters;
- `recommended`: the id of one offered choice, required;
- `rationale`: at most 600 characters with no blank line, required.

The offered choices of a gate or amendment request SHALL be its built-in actions (`approve`, `changes`, `dismiss`, and `waive` when offered) plus its options; for other requests they SHALL be the request's options. Every option SHALL carry a `description`, one line of at most 200 characters. A stored request MAY lack the briefing or option descriptions. Lengths SHALL be counted in Unicode code points.

#### Scenario: Recommended choice not offered
- **WHEN** `spec_stuck` runs with options A and B and `recommended: C`
- **THEN** the tool refuses, names `recommended` and the offered ids, and writes nothing

#### Scenario: Rationale missing
- **WHEN** `spec_gate define` runs with a briefing that sets `recommended: approve` and no `rationale`
- **THEN** the tool refuses, names `rationale`, and sends no request

#### Scenario: Summary too long
- **WHEN** a briefing `summary` has 601 characters
- **THEN** the sending tool refuses and names `summary` and the 600-character limit

#### Scenario: Recommendation missing
- **WHEN** `unit_amend U1` runs with a valid replacement and a briefing with only a `summary`
- **THEN** the tool refuses, names `recommended`, and sends no request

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

### Requirement: Built-in action descriptions
For gate and amendment requests, livespec SHALL describe the built-in actions itself, with text that names what follows for the target: approve at `plan` locks the unit digests and moves the change to `build`; approve at `ship` allows `change_ship`; waive lists the checks it waives. These descriptions MUST NOT come from the agent.

#### Scenario: Plan approve described
- **WHEN** a plan gate request is rendered
- **THEN** the approve action is described as locking the unit digests and moving the change to `build`

#### Scenario: Waive lists the checks
- **WHEN** a gate request offers `waive` for failing check `size-limits`
- **THEN** the waive action's description names `size-limits`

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

### Requirement: In-session presentation
The in-session adapter SHALL show the facts first and then the briefing. In the in-session dialog (approver-adapters "In-session dialog") they SHALL be their own sections above the entries, the briefing under its author heading; in the `select` fallback they SHALL be in the title of the first `select`. Each entry SHALL read `<label> — <description>` when the choice has a description (in the dialog the description MAY be drawn on the line below the label, and is left out where approver-adapters "Dialog layout and text safety" hides descriptions on a narrow terminal), the recommended entry SHALL be listed first and end with ` (Recommended)`, and no entry SHALL show a raw `[<id>]` suffix. The adapter MUST keep mapping the picked entry back through its own table and MUST NOT infer identity from the label text.

#### Scenario: Recommended entry first
- **WHEN** a stuck request has options A and B, B recommended, and is shown in session
- **THEN** the first menu entry is B's label with its description and ` (Recommended)`, and picking it records choice `B`

#### Scenario: Briefing shown before options
- **WHEN** `spec_gate define` runs in session through the `select` fallback with a briefing
- **THEN** the `select` title contains the define payload followed by the briefing summary and rationale

#### Scenario: Briefing section in the dialog
- **WHEN** `spec_gate define` runs in session in the dialog with a briefing
- **THEN** the Decision tab shows the define payload, then the heading `Agent recommendation (agent-authored, advisory)` with the briefing summary and rationale, then the entries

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
