## MODIFIED Requirements

### Requirement: Gitea operation coverage
The Gitea adapter SHALL implement every `Forge` operation. Comment edits are last-write-wins, and checks come from commit statuses. A draft SHALL be a pull request whose title starts with `WIP:` or `[WIP]`, case-insensitive: `createPullRequest` with `draft` SHALL prefix the title with `WIP: `, `markReady` SHALL rewrite the title without the prefix, and `updatePullRequest` with a new title SHALL keep the prefix while the pull request is a draft. `requestReviewers` SHALL use `POST /pulls/{n}/requested_reviewers`, and `closePullRequest` SHALL set `state: closed`. `listReactions` SHALL use `GET /repos/{owner}/{repo}/issues/comments/{id}/reactions`.

#### Scenario: Comments
- **WHEN** a comment is created, listed and edited
- **THEN** each call returns the expected id, author and body

#### Scenario: Labels
- **WHEN** a label is missing
- **THEN** it is created through `POST /labels` before being applied

#### Scenario: Checks from statuses
- **WHEN** `getChecks(ref)` is called
- **THEN** it returns the overall state and each status as a check

#### Scenario: Draft as WIP prefix
- **WHEN** a pull request titled `Rate limit` is created with `draft: true`
- **THEN** its title on Gitea is `WIP: Rate limit` and it reads `draft: true`

#### Scenario: Ready removes the prefix
- **WHEN** `markReady` is called on a pull request titled `WIP: Rate limit`
- **THEN** its title is `Rate limit` and it reads `draft: false`

#### Scenario: Title kept as draft
- **WHEN** `updatePullRequest` sets the title `Rate limit v2` on a draft
- **THEN** its title is `WIP: Rate limit v2`

#### Scenario: Reactions endpoint
- **WHEN** `listReactions("77")` is called
- **THEN** the adapter reads `/repos/<owner>/<repo>/issues/comments/77/reactions` with GET and maps each `content`, `user.login` and `created_at`

