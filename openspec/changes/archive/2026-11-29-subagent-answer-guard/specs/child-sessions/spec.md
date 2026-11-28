## MODIFIED Requirements

### Requirement: Child resources
In a child session, livespec's `resources_discover` handler SHALL return no skill paths, and `forge_read`, `subagent_dispatch`, `subagent_answer`, `subagent_abort`, `subagent_packet`, `subagent_record` and `finding_rebut` MUST refuse. The `tool_call` guard SHALL run in a child exactly as in the main session.

#### Scenario: Guard in a child
- **WHEN** a child runs `git push`
- **THEN** the guard blocks it with the same reason as in the main session

#### Scenario: No skills from livespec
- **WHEN** pi fires `resources_discover` in a child session
- **THEN** livespec returns no skill paths
