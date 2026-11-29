## MODIFIED Requirements

### Requirement: Forge interface
The package SHALL export a `Forge` interface with `kind` (`github` or `gitea`) and the operations for identity, issues, labels, comments, pull requests, reviews and checks listed in the plan contracts. Every issue, pull request and comment it returns MUST carry an opaque `version`. Every pull request it returns MUST carry `draft`, true while the pull request is a draft. `createPullRequest` SHALL take an optional `draft` flag, false by default. `markReady(n)` SHALL make a draft pull request ready for review, SHALL do nothing for one that is already ready, and SHALL return the pull request as read after the write; a title write it makes SHALL be versioned. `requestReviewers(n, logins)` SHALL request a review from each login. `closePullRequest(n)` SHALL close a pull request without merging it, and SHALL do nothing for one that is already closed. `CachedForge` MUST refuse `markReady`, `requestReviewers` and `closePullRequest` in read-only mode like every other write.

#### Scenario: Both adapters implement the interface
- **WHEN** the contract suite runs
- **THEN** the GitHub adapter and the Gitea adapter each pass every contract test

#### Scenario: Version is returned on read
- **WHEN** `getIssue(n)` returns an issue
- **THEN** the issue has a non-empty `version`

#### Scenario: Draft round trip
- **WHEN** a pull request is created with `draft: true`, read, then passed to `markReady`
- **THEN** it reads `draft: true` after the create and `draft: false` after `markReady`, on both adapters

#### Scenario: Ready is idempotent
- **WHEN** `markReady` is called on a pull request that is already ready
- **THEN** it succeeds and the pull request is unchanged

#### Scenario: Close round trip
- **WHEN** `closePullRequest` is called twice on an open pull request
- **THEN** after the first call it reads `state: closed` and `merged: false`, and the second call succeeds and changes nothing, on both adapters

#### Scenario: Read-only refuses ready
- **WHEN** the forge is in read-only mode and `markReady`, `requestReviewers` or `closePullRequest` is called
- **THEN** it throws `ForgeError` with code `readonly` and nothing reaches the forge
