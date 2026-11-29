## MODIFIED Requirements

### Requirement: Receipt
A receipt SHALL be a ledger entry of kind `receipt` with id `U<n>.<suffix>` and data:
- `unit` and `digest`;
- `verify` (the command);
- `pre: { sha, exit }` and `post: { sha, exit }`;
- `output`, the tail of the post run's combined output, at most 8 KB, cut on a UTF-8 boundary and marked when truncated;
- `start`, the `ref` of the matching `unit-start` entry;
- `commits`, the full SHAs of the unit's commits (see "Unit commit trailer"), oldest first.

A receipt MUST NOT be changed after it is appended. A receipt written before `commits` existed SHALL stay valid without it.

#### Scenario: Output tail
- **WHEN** a green post run prints 20 KB
- **THEN** the receipt's `output` holds the last 8 KB or less, begins with a truncation mark, and is valid UTF-8

#### Scenario: Token redacted
- **WHEN** the post run prints the forge token
- **THEN** the receipt's `output` does not contain the token

#### Scenario: Commits recorded
- **WHEN** U1 started at `p0` and the work added commits `c1`, a clean merge `m2` of `origin/main` that brought `o1` and `o2`, and `c3` before a green post run at `c3`
- **THEN** U1's receipt lists `commits` `[c1, c3]`

## ADDED Requirements

### Requirement: Unit commit trailer
Every non-merge commit of a unit SHALL carry the git trailer `Livespec-Unit: U<n>` naming that unit, in the last paragraph of its message. `unit_start` SHALL record `trailers: true` in each `unit-start` entry it appends. A unit's **commits** SHALL be the non-merge commits on the first-parent chain from the start's pre SHA to HEAD, so the commits a merge brings in are not the unit's; for a unit that ran in a lane and was merged, they SHALL be the non-merge commits on the first-parent chain from the pre SHA to the lane head that the merge commit at HEAD brought in as its second parent. For a unit whose latest `unit-start` entry has `trailers: true`, `unit_finish` SHALL check the unit's commits, and MUST refuse, before running `Verify` and writing nothing, when one of them has no `Livespec-Unit` trailer or names another unit; the refusal SHALL name each such commit by short SHA and say how to add the trailer (`git commit --amend --trailer "Livespec-Unit: U<n>"`, or a reword with `git rebase -i`). Such a refusal MUST NOT count as an attempt. For a unit whose `unit-start` entry has no `trailers`, written by an earlier version, no trailer SHALL be required. For a verifier-pending unit, the test-only commit SHALL also carry the trailer. The implementer packet's task SHALL state the trailer for its unit.

#### Scenario: Missing trailer
- **WHEN** U2 was started by this version and its second commit `9f3e2a1` has no `Livespec-Unit` trailer
- **THEN** `unit_finish U2` refuses, names `9f3e2a1` and the trailer `Livespec-Unit: U2`, does not run `Verify`, and `unit_attempts.U2` is unchanged

#### Scenario: Trailer of another unit
- **WHEN** U2's range holds a commit with `Livespec-Unit: U3`
- **THEN** `unit_finish U2` refuses and names that commit and U3

#### Scenario: Unit started before the upgrade
- **WHEN** U2's latest `unit-start` entry has no `trailers` field and its commits carry no trailer
- **THEN** `unit_finish U2` does not refuse for trailers, and its receipt lists the commits

#### Scenario: Merge commits exempt
- **WHEN** U2's range holds a clean merge of `origin/main` without a trailer and every other commit carries `Livespec-Unit: U2`
- **THEN** `unit_finish U2` does not refuse for trailers

#### Scenario: Integration commits not checked
- **WHEN** U2's range holds a clean merge of `origin/main` that brought two commits of another change without trailers
- **THEN** `unit_finish U2` does not refuse for those commits, and U2's receipt does not list them

#### Scenario: Lane unit measured on its lane
- **WHEN** U2 ran in a lane with commits `l1` and `l2`, both with `Livespec-Unit: U2`, and the change branch HEAD is the merge of that lane after U1's commits
- **THEN** `unit_finish U2` checks only `l1` and `l2` and lists them in the receipt

#### Scenario: Packet names the trailer
- **WHEN** U2's implementer packet is built
- **THEN** its task states that every commit carries `Livespec-Unit: U2`
