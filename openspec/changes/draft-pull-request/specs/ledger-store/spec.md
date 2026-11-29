## MODIFIED Requirements

### Requirement: Sync result and triggers
A sync SHALL end `synced` when local and remote tips are equal, `pending` when local entries are not on `origin` (unreachable, no `origin`, or retries used up), or `error` with the git message. A sync SHALL run after every append, at session start for the current change without delaying the session start (to push pending entries), in `change_push`, in `change_ship` and in `change_close`. Reading the change state MUST NOT fetch, except for the first fetch of "Ledger fetched before use"; it SHALL report a pending sync as a warning when the local tip exists and is not `refs/livespec-origin/<n>` nor an ancestor of it.

#### Scenario: Offline append
- **WHEN** `origin` cannot be reached and an entry is appended
- **THEN** the entry is local, the sync result is `pending`, and the change state carries a ledger warning

#### Scenario: Pending entries pushed later
- **WHEN** a session starts on a change whose ledger has pending entries and `origin` is reachable
- **THEN** the session-start sync pushes them and the warning is gone at the next state read

