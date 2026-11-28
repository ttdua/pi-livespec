## Design Summary

Source: issue #67. `subagent_answer` lets the parent answer a child's question with anything. In iroh-tunnel#268 the parent made scope decisions for the user (expanding U2 to Rust files), contradicted itself on the phase (`plan` against `build`) and used answers as stop orders; each stopped child left no result and was respawned, which looped. The tool description says not to answer what only the user can decide, but nothing enforces it.

**Who decides what a question is about.** The child labels its own question. pi-subagents gains a launch option `questionSchema` and a record field `structuredQuestion` (ttdua/pi-subagents#23, done first). Livespec launches every role with a question schema that requires `topic`, one of `fact`, `scope`, `requirement`, `contract`, `acceptance`, `phase`, `files` or `other` (a catch-all, so the child is never forced into a wrong label). The `QUESTION` record stores the topic.

**Rules for `subagent_answer`**, checked budget first, then basis, stop order and grounding; the first failure is the one refusal.

1. **Classify before answering.** A question whose topic is not `fact` is refused unless the call carries `basis`: `question:Q<n>` for an answered question, or `amend:<n>` for an approved amendment. The refusal points to `spec_question` or `unit_amend`. The answer record keeps the basis.
2. **No stop orders through answers.** An answer that tells the child to stop, end, or report `BLOCKED` without working is refused and points to the new tool `subagent_abort <id> <reason>`. That tool aborts the child and appends one `dispatch` record with status `ABORTED`. The record ends the pending question, does not count as an attempt, and is never retried or respawned.
3. **Ground answers in state.** An answer that states a phase other than the change's current phase, or tells the child to edit files outside the unit's `Files` after amendments, is refused.
4. **Question budget.** Livespec counts the `QUESTION` records of one dispatch (its child and any fallback respawn; a new dispatch starts over). Once the budget is spent (default 3), the next question is not answered; the next step becomes `spec_stuck`, and `subagent_answer` refuses.

**Older executors.** With an executor that reports no `structuredQuestion` (gotgenes, older pi-subagents), the topic is unknown. Livespec then treats the question as not `fact`, so the parent needs a `basis`, or the answer must pass the heuristics of rules 2 and 3, with `basis: fact` declared explicitly.

**Fit with LS-12 (#58).** This is a fix for v0.1.0 behaviour; LS-12 is the plan it must not steer. So:

- Every new record (`topic` on `QUESTION`, `basis` on `ANSWERED`, the `ABORTED` status) is a `dispatch` entry in the ledger `refs/livespec/<issue>` (ledger-store, #59). Nothing new is posted to the issue or a pull request, and no new human comment type is added; the budget ends in `spec_stuck`, which is LS-12's ⛔ blocked comment.
- A `basis` is checked through the existing request and lock readers (an answered `question:Q<n>` request, an approved `amend:<n>`), never by new parsing of the issue body or a comment in the guard. When #61 moves answers to reactions and #62 moves questions out of the issue body, those readers change and this guard follows without edits.
- `subagent_answer` keeps its parameters except an optional `basis`; no forge write is added to it or to `subagent_abort`.
- Out of scope, left to LS-12: where questions and stuck reports are shown (issue or draft pull request), their wording, and the phase card layout.

**Goals.** The four "Done when" checks of #67 hold. The parent can still answer factual questions in one call.

**Non-goals.** Changing how `spec_question` or `unit_amend` work, and answering the child automatically once the user answers (the parent still calls `subagent_answer` with the basis). Mid-run steering of a running child.

**Anti-goals.** A scope decision that no human made reaching the child; a stopped child respawned as a failed attempt; a heuristic so broad that ordinary factual answers are refused.

## Existing requirements involved

This change alters these specified requirements explicitly:

- subagent-dispatch "Questions from a child": the "MUST NOT answer what only the user can decide" rule becomes enforced through topic and `basis`; stop orders, state mismatches and the budget are refused; `subagent_abort` is added.
- subagent-dispatch "Launch options": launches pass the question schema. "Dispatch tool" is unchanged: `subagent_abort` takes the same in-flight claim.
- child-sessions "Child resources": `subagent_abort` refuses in a child.
- subagent-dispatch "Dispatch record": a new status `ABORTED`, a non-run status like `QUESTION`, `ANSWERED` and `RETRY`, stored in the ledger only.
- subagent-packets (protocol "When something is missing"): the child is told to give `topic` with `ask_parent`.
- flow-pack "Default flow pack": the pack gains `loops.child_questions: 3`.
- flow-engine "Loop counters": `child_questions` is a per-dispatch cap, not a counter.

questions-and-stuck is not changed: the budget only points the next step to `spec_stuck`, as the iteration cap already does.

## Alternatives Considered

### Alternative A: question schema in pi-subagents, then livespec (chosen)
- **Approach**: pi-subagents validates a structured `ask_parent` call against a schema the launcher owns; livespec enforces the rules from the labelled topic.
- **Pros**: the label comes from the party that knows the question; it is validated, stored and auditable; the executor stays generic, mirroring `resultSchema`.
- **Cons**: waits for a pi-subagents release; older executors need a fallback.

### Alternative B: livespec only, required `basis` plus text heuristics
- **Approach**: the parent declares `basis: fact | question:Q<n> | amend:<n>`; heuristics check `fact` answers.
- **Pros**: no executor change.
- **Cons**: the parent, the party being guarded, labels its own answer; free-text heuristics miss things and refuse things they should not.
- **Why not chosen**: the parent can claim `fact` for a scope decision. It survives only as the fallback for older executors.

### Alternative C: both at once
- **Approach**: build B now and add the topic path when pi-subagents ships it.
- **Pros**: not blocked.
- **Cons**: two code paths designed before the executor contract is settled.
- **Why not chosen**: the user chose to land pi-subagents first.

## Agreed Approach

Alternative A, chosen by the user: ttdua/pi-subagents#23 lands first, then this change builds on `structuredQuestion`, with B's `basis` and heuristics only as the fallback for executors without it.

## Key Decisions

- Topic values: `fact`, `scope`, `requirement`, `contract`, `acceptance`, `phase`, `files` and `other`, which mirror the categories in #67; `other` is handled like any non-`fact` topic (my call).
- pi-subagents has no feature flag: a `pendingQuestion` without `structuredQuestion` means an older executor, and the fallback applies.
- The budget default is 3, configurable as `loops.child_questions` next to the other loop caps (my call; #67 says "default 3").
- No forge write and no new comment type: every record goes to the ledger, so LS-12 (#60 to #62) needs no rework for this change.
- A basis must point to a question the user answered or an amendment that was approved; an open one is refused (my call).
- `ABORTED` is written by `subagent_abort` only; a user cancel keeps today's cancelled outcome (my call).
- The heuristics for stop orders and phase claims are a narrow phrase list, tested against the six iroh-tunnel#268 answers, which are all refused, and against ordinary factual answers, which all pass.

## Open Questions

None.
