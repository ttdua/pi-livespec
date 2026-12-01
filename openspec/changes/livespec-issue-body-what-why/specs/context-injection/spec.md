## MODIFIED Requirements

### Requirement: State refresh
The snapshot behind the phase card SHALL be rebuilt at `session_start`, at `before_agent_start` for every user prompt, after every livespec tool that writes, and when `spec_status`, `spec_next` or `/livespec next` runs. Within one agent run between those points, the card MAY show the last snapshot.

#### Scenario: Issue edited between prompts
- **WHEN** a `unit-done` entry for a unit arrives from a fetch between two user prompts and no livespec tool is called
- **THEN** the card of the second prompt shows the unit as done

#### Scenario: After a write tool
- **WHEN** `spec_write` writes `## What changes` during a run
- **THEN** the next card in that run no longer asks for What changes
