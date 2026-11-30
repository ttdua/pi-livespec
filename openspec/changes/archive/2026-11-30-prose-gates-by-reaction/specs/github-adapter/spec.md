## MODIFIED Requirements

### Requirement: GitHub operation coverage
The GitHub adapter SHALL implement every `Forge` operation, including pull requests, reviews, review comments and check summaries, through `gh api` endpoints. A draft SHALL be created with the REST `draft` field and read from it. `markReady` SHALL call the GraphQL mutation `markPullRequestReadyForReview` with the pull request's node id through `gh api graphql`, because REST cannot make a draft ready. When the forge rejects a draft for the repository, the adapter SHALL create the pull request with the title prefix `WIP: ` instead, SHALL read such a title as `draft: true`, and `markReady` SHALL remove the prefix. `updatePullRequest` with a new title SHALL keep the `WIP: ` prefix while such a pull request is a draft. `requestReviewers` SHALL use `POST /pulls/{n}/requested_reviewers`, and `closePullRequest` SHALL set `state: closed`. `listReactions` SHALL use `GET /issues/comments/{id}/reactions` and read `created_at`.

#### Scenario: Pull request flow
- **WHEN** a pull request is created, listed by head, read and updated
- **THEN** each call returns the expected state, merged flag and branches

#### Scenario: Checks summary
- **WHEN** `getChecks(ref)` is called
- **THEN** it returns an overall state and one entry per check with name, state and details URL

#### Scenario: Ready through GraphQL
- **WHEN** `markReady(12)` is called on a draft pull request 12
- **THEN** the adapter sends `markPullRequestReadyForReview` with pull request 12's node id, and pull request 12 reads `draft: false`

#### Scenario: Draft not supported
- **WHEN** creating a draft is rejected by the forge with 422 and the title is `Rate limit`
- **THEN** the pull request is created with the title `WIP: Rate limit` and reads `draft: true`; after `markReady` its title is `Rate limit`

#### Scenario: Reactions endpoint
- **WHEN** `listReactions("77")` is called
- **THEN** the adapter reads `repos/<owner>/<repo>/issues/comments/77/reactions` with GET

