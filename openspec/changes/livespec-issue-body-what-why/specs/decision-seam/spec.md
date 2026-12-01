## MODIFIED Requirements

### Requirement: Human override of classification
At an approved plan gate or amendment gate, the human MAY change a unit's `Difficulty` or `Tags`. The plugin SHALL then:
1. append a `unit-plan` entry for that unit with the new `difficulty` or `tags` and the same `block` and `amends` naming the approved request;
2. post a new decision record with source `human`, the new outcome, and `overridden_by` holding who, when, and the previous outcome.

The agent MUST NOT be able to remove a rule-assigned tag or change `Difficulty`.

#### Scenario: Override recorded
- **WHEN** at the plan gate the human sets U2 difficulty to `high`, overriding `medium`, and approves
- **THEN** U2 reads `Difficulty: high` and the `difficulty.U2` record has source `human` with `overridden_by` naming the human and `medium`

#### Scenario: Agent cannot remove a tag
- **WHEN** `plan_units` runs with `extra_tags` for a unit that the rule tags `security`
- **THEN** the written tags contain `security`, because `extra_tags` can only add
