## MODIFIED Requirements

### Requirement: Move a fix into a change
`change_new` with `name` and `from_fix: true` (written `change_new <name> --from-fix`) SHALL, on a fix branch with a clean tree and no open pull request from it, create the change issue with the template of change-tools "Change new tool", labels `livespec` and `livespec:phase/define`, `Branch: livespec/<name>`, `Base: <merge base>` and a `## What changes` section listing the fix's commit subjects, with `## Why` and `## Out of scope` set to `—`; then rename the branch to `livespec/<name>` keeping every commit, and set `branch.livespec/<name>.livespecBase` to the merge base. It MUST refuse, changing nothing, when not on a fix branch, when the tree is dirty, when the fetch or the merge base fails, when the fix is empty (see "Fix branch"; the message says there is nothing to move), when a pull request from the fix branch is open (naming it), when `livespec/<name>` exists, or under the name rules of `change_new`. A failure after the issue is created SHALL name the issue and the remaining step.

#### Scenario: Forced fix keeps its commits
- **WHEN** `fix/retry` has 2 commits, one adding a requirement, and `change_new retry-budget --from-fix` runs
- **THEN** an issue `retry-budget` exists in `define` with `Branch: livespec/retry-budget` and `Base` equal to the merge base, the checked-out branch is `livespec/retry-budget` with the same HEAD, `fix/retry` no longer exists, and the phase card shows the change in `define`

#### Scenario: Open fix pull request
- **WHEN** pull request 12 from `fix/retry` is open and `change_new retry-budget --from-fix` runs
- **THEN** it refuses, names #12, and no issue is created

#### Scenario: Not on a fix branch
- **WHEN** `change_new retry-budget --from-fix` runs on `main`
- **THEN** it refuses and no issue is created

#### Scenario: Nothing to move
- **WHEN** `change_new retry-budget --from-fix` runs on `fix/retry` with no commit after the merge base, or after its change was squash-committed onto `origin/main`
- **THEN** it refuses, says there is nothing to move, no issue is created, and the checked-out branch is still `fix/retry`
