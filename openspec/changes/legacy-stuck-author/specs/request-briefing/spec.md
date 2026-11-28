## MODIFIED Requirements

### Requirement: Briefing placement and author
Both adapters SHALL show the briefing after the facts livespec computed. Its heading SHALL name its author: "agent-authored, advisory" for a briefing from a tool parameter, "livespec rule" for a briefing built from a rule ask, and "Stored agent report (livespec-filled text, advisory)" for a briefing that livespec rebuilt from a stored stuck report and completed with text it wrote (questions-and-stuck "Stuck reports"). Every adapter SHALL show the agent heading for a briefing whose author it does not know. A check that fails SHALL be shown by livespec in the facts whatever the briefing says.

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
