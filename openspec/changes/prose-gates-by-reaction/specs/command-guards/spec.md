## MODIFIED Requirements

### Requirement: Forge write commands
The guard SHALL block, whatever wrappers surround them:
- `gh issue` write subcommands (`create`, `edit`, `comment`, `close`, `reopen`, `delete`, `transfer`, `lock`, `unlock`, `pin`, `unpin`);
- `gh pr` write subcommands (`create`, `edit`, `merge`, `comment`, `review`, `close`, `reopen`, `ready`);
- `gh api` with a method other than GET, or with a field or input option and no explicit GET;
- `gh label`, `release`, `repo`, `secret` and `variable` write subcommands;
- `tea` write subcommands, including `tea comments` and its aliases in any form except `list` and `ls`, and `tea api` with a method other than GET or with a `-f`, `-F` or `-d` option (or their long forms);
- `curl` or `wget` with a write method or a request body against a forge endpoint.

The forge endpoints SHALL be the forge target's host and authority, `api.<host>` and `uploads.<host>` for a GitHub target, and every host in config `githubHosts` and `giteaUrl`. Without a target, `github.com`, `api.github.com` and those config hosts are the endpoints.

These rules SHALL cover every reaction endpoint, so an agent cannot add a reaction to a comment, issue or pull request.

Read commands, such as `gh issue view`, `gh api` with GET and `tea issues list`, `tea comments list` and `tea api` with GET, MUST be allowed.

#### Scenario: Manual tick blocked
- **WHEN** the agent runs `gh issue edit 6 --body "…- [x] done…"`
- **THEN** the call is blocked and the issue is unchanged

#### Scenario: Self-approval comment blocked
- **WHEN** the agent runs `gh issue comment 6 --body "/livespec approve"`
- **THEN** the call is blocked

#### Scenario: API write blocked, read allowed
- **WHEN** the agent runs `gh api -X PATCH repos/o/r/issues/6 -f body=x` and then `gh api repos/o/r/issues/6`
- **THEN** the first call is blocked and the second is allowed

#### Scenario: Raw HTTP write to the forge host
- **WHEN** the forge host is `git.example.com` and the agent runs `curl -X POST https://git.example.com/api/v1/repos/o/r/issues/6/comments -d '{}'`
- **THEN** the call is blocked; and `curl -X POST https://example.org/hook` is allowed

#### Scenario: GitHub API host
- **WHEN** the forge target host is `github.com` and the agent runs `curl -X PATCH https://api.github.com/repos/o/r/issues/6 -d '{"body":"x"}'`
- **THEN** the call is blocked

#### Scenario: Tea write blocked
- **WHEN** the agent runs `tea comment 6 "/livespec approve"`
- **THEN** the call is blocked; and `tea issues list` is allowed

#### Scenario: Reaction through gh api blocked
- **WHEN** the agent runs `gh api repos/o/r/issues/comments/77/reactions -f content=+1`
- **THEN** the call is blocked

#### Scenario: Reaction through tea api blocked
- **WHEN** the agent runs `tea api -X POST /repos/o/r/issues/comments/77/reactions -f content=+1`
- **THEN** the call is blocked; and `tea api /repos/o/r/issues/comments/77/reactions` is allowed

#### Scenario: Reaction through raw HTTP blocked
- **WHEN** the forge host is `git.example.com` and the agent runs `curl -X POST https://git.example.com/api/v1/repos/o/r/issues/comments/77/reactions -d '{"content":"+1"}'`
- **THEN** the call is blocked

#### Scenario: Plural tea comments blocked
- **WHEN** the agent runs `tea comments add 6 "looks good"`
- **THEN** the call is blocked; and `tea comments list 6` is allowed

