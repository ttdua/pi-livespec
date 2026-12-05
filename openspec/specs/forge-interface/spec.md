# forge-interface Specification

## Purpose

Defines the `Forge` interface that hides GitHub and Gitea behind one contract: the opaque `version` on every issue, pull request and comment, fail-closed body writes, error codes, forge detection, and the shared contract suite that both adapters must pass.

## Requirements

### Requirement: Forge interface
The package SHALL export a `Forge` interface with `kind` (`github` or `gitea`) and the operations for identity, issues, labels, comments, pull requests, reviews and checks listed in the plan contracts. Every issue, pull request and comment it returns MUST carry an opaque `version`. Every pull request it returns MUST carry `draft`, true while the pull request is a draft. `createPullRequest` SHALL take an optional `draft` flag, false by default. `markReady(n)` SHALL make a draft pull request ready for review, SHALL do nothing for one that is already ready, and SHALL return the pull request as read after the write; a title write it makes SHALL be versioned. `requestReviewers(n, logins)` SHALL request a review from each login. `closePullRequest(n)` SHALL close a pull request without merging it, and SHALL do nothing for one that is already closed. `CachedForge` MUST refuse `markReady`, `requestReviewers` and `closePullRequest` in read-only mode like every other write. `listReactions(commentId)` SHALL return every reaction on an issue or pull request conversation comment as `{ content, author, createdAt }`, with GitHub's `+1` and Gitea's `+1` both read as `+1`; `CachedForge` SHALL pass it through uncached.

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

#### Scenario: Reactions round trip
- **WHEN** a comment has a `+1` reaction by alice and a `heart` reaction by bob, on either adapter
- **THEN** `listReactions` returns both with their content, author and creation time

#### Scenario: Reactions not cached
- **WHEN** `listReactions` is called twice through `CachedForge` and a reaction is added between the calls
- **THEN** the second call returns the new reaction

### Requirement: Fail-closed body writes
`updateIssueBody` and `updatePullRequest` (when a body is given) SHALL take the `version` the caller read. If the forge copy changed since that version, the adapter MUST NOT write and MUST return a `conflict` result that names what changed.

#### Scenario: Stale issue body edit
- **WHEN** the issue body is changed on the forge after the caller read it and the caller calls `updateIssueBody` with the old version
- **THEN** the result is `conflict`, the forge body is unchanged, and the result lists `body` as changed

#### Scenario: Current version edit
- **WHEN** the caller passes the version it just read
- **THEN** the result is `written` and the returned `item` has a version different from the one passed in

### Requirement: Failures are thrown, not blocked by server version
Transport, authentication and HTTP failures SHALL throw `ForgeError` with a `code` of `unreachable`, `auth`, `http`, `readonly` or `unsupported`. An adapter MUST NOT refuse an operation only because of the server version; only a failed call blocks.

#### Scenario: Auth failure
- **WHEN** the forge rejects the credentials
- **THEN** a `ForgeError` with code `auth` is thrown and its message names the operation

#### Scenario: No version gate
- **WHEN** an operation is supported by the server's response
- **THEN** the adapter performs it without checking a server version number

### Requirement: Forge detection
`detectForge(repoRoot)` SHALL choose an adapter from the `origin` remote and the optional project config. `github.com` or a configured GitHub Enterprise host selects GitHub. Gitea is selected, in this order, by: config `forge: gitea` with a host, or with a web URL; an `origin` host equal to the `ssh_host` of a `tea` login, whose URL is then the web URL; or a successful `/api/v1/version` probe of the `origin` host. The Gitea web URL (`giteaUrl`) MUST be configurable, so a self-hosted server works at any domain. An account passed to detection MUST be handed to the chosen adapter: its token to GitHub, its login name to Gitea.

#### Scenario: GitHub remote
- **WHEN** `origin` points at `github.com`
- **THEN** a GitHub adapter is returned

#### Scenario: Gitea by config
- **WHEN** config sets `forge: gitea` and a host
- **THEN** a Gitea adapter for that host is returned without probing

#### Scenario: Gitea by configured URL
- **WHEN** config sets `forge: gitea` and `giteaUrl: https://gitea.example.org` and `origin` is on `ssh.gitea.example.org`
- **THEN** a Gitea adapter for `https://gitea.example.org` is returned without probing

#### Scenario: Gitea by tea SSH host
- **WHEN** there is no Gitea config, `origin` is `git@ssh.gitea.example.org:acme/shop.git`, and a `tea` login has `ssh_host: ssh.gitea.example.org` and URL `https://gitea.example.org`
- **THEN** a Gitea adapter for `https://gitea.example.org` is returned without probing

#### Scenario: Gitea by probe
- **WHEN** the `origin` host answers `/api/v1/version`
- **THEN** a Gitea adapter is returned

#### Scenario: Unknown host
- **WHEN** the host is neither GitHub nor configured nor answers the probe
- **THEN** detection throws `ForgeError` with code `unsupported`

#### Scenario: Account passed to GitHub
- **WHEN** detection runs for a `github.com` remote with an account carrying a token
- **THEN** the returned GitHub adapter makes its calls with that token

#### Scenario: Account passed to Gitea
- **WHEN** detection runs for a Gitea remote with an account named `gitea.example.org`
- **THEN** the returned Gitea adapter uses that `tea` login

### Requirement: Shared contract suite
One contract test suite SHALL run against both adapters, using a fake `gh` executable and a loopback fake Gitea server, and MUST need no network beyond loopback and no secrets.

#### Scenario: Offline run
- **WHEN** the tests run without network access
- **THEN** the contract suite passes

### Requirement: Alert support
Each forge adapter SHALL expose `supportsAlerts(): boolean`. GitHub SHALL report true. Gitea SHALL report true from server version 1.22.0, the first release that renders GitHub-style alerts, and false below it or when the version cannot be read.

#### Scenario: Gitea 1.21
- **WHEN** the Gitea server reports version 1.21.5
- **THEN** `supportsAlerts()` is false

#### Scenario: Gitea 1.22
- **WHEN** the Gitea server reports version 1.22.0
- **THEN** `supportsAlerts()` is true

#### Scenario: Unreadable version
- **WHEN** the version request fails
- **THEN** `supportsAlerts()` is false
