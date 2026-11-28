## Why

`subagent_answer` lets the parent answer a child's question with anything. In iroh-tunnel#268 the parent decided scope for the user, contradicted itself on the phase and used answers as stop orders; each stopped child left no result and was respawned, which looped. The rule "do not answer what only the user can decide" lives only in a tool description. This fixes v0.1.0 behaviour before LS-12 (#58) and must not add forge surface.

## What Changes

**Question topic**
- From: a child's question is plain text; the parent may answer any question.
- To: every launch passes a `questionSchema` requiring `topic`; the executor's `structuredQuestion` is stored on the `QUESTION` record. A question whose topic is not `fact`, or whose topic is unknown, needs `basis` `question:Q<n>` (answered) or `amend:<n>` (approved), or for an unknown topic `basis: fact`.
- Reason: the child knows what it asks; the parent is the party being guarded.
- Impact: non-breaking for factual questions; `subagent_answer` gains an optional `basis`.

**Stop orders**
- From: an answer may tell the child to stop or report BLOCKED.
- To: such an answer is refused; the new tool `subagent_abort <id> <reason>` aborts the child and records `ABORTED`, which is not an attempt and is never respawned. A second abort of the same target, or of an over-budget child, needs a stuck report first, so abort-and-redispatch cannot loop without the human.

**Grounded answers**
- To: an answer naming a phase other than the current one, or telling the child to edit a path outside the unit's `Files`, is refused.

**Effective topic**
- To: a question that asks to edit a path outside the unit's `Files` is checked as topic `files` whatever label the child gave.
- Reason: a mislabelled `fact` question answered with a bare "Yes." would otherwise expand scope.

**Question budget**
- To: after `loops.child_questions` questions (default 3) in one dispatch, the next question leads to `spec_stuck` then `subagent_abort`, and `subagent_answer` refuses; a new dispatch starts a new count.
- Interpretation of #67 "the fourth question opens `spec_stuck`": livespec refuses the answer and makes `spec_stuck` the next step; the agent writes the report, because a stuck report needs a hypothesis and options that only the agent can write, as the iteration cap already does.

All new records are `dispatch` ledger entries; nothing is posted to the forge. The forge-backed facts the guard reads (answered questions, approved amendments, unit `Files`) sit behind one seam, `src/subagents/answer-basis.ts`, which LS-12 #61/#62 will repoint.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `subagent-dispatch`: "Questions from a child" enforces topic, basis, stop orders, grounding and the budget, and adds `subagent_abort`; "Dispatch record" adds `ABORTED`; "Launch options" passes the question schema.
- `subagent-packets`: "Protocol content" tells the child to give a `topic` with `ask_parent`.
- `flow-engine`: "Loop counters" says `child_questions` is a per-dispatch cap, not a counter, and ignores a `counter` entry for it.
- `child-sessions`: "Child resources" lists `subagent_abort` among the tools that refuse in a child.
- `flow-pack`: "Default flow pack" adds `loops.child_questions: 3`.

## Impact

- Code: `src/tools/subagent-answer.ts`, `src/tools/subagent-outcome.ts`, `src/review/stages.ts`, new `src/tools/subagent-abort.ts`, `src/subagents/{roles,launch,executor,records,validate,result,dispatch,protocol}.ts`, `src/engine/{snapshot,state-types}.ts`, `src/hooks/card-input.ts`, `src/interaction/complete-validate.ts`, new `src/subagents/answer-guard.ts` and `src/subagents/answer-basis.ts`, `src/engine/next-step.ts`, `src/packs/agent-skills.yaml`, `src/engine/counters.ts`, the tool registration in `src/tools/change-tools.ts`.
- Tests and the pack fixture `tests/fixtures/agent-skills.pack.json`.
- Executor: uses `questionSchema`/`structuredQuestion` from pi-subagents (ttdua/pi-subagents#23); older executors fall back to `basis` plus heuristics.
- No forge writes, no ledger schema change beyond new `dispatch` statuses and fields.
