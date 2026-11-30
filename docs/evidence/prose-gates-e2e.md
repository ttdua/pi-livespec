# Prose gates: live E2E on Gitea

Date: 2026-11-30. Change: `prose-gates-by-reaction` (#61). Gitea 1.24.7 in Docker on `http://127.0.0.1:13000`, repo `naicoi/demo-app`.

## Setup

- Two accounts: `naicoi` (the plugin's login, posts gates) and `reviewer` (write access, answers on the web side).
- Test: `tests/e2e/live-gitea-gates.live.ts`, opt-in via `vitest.live.config.ts`:

  ```bash
  LIVE_GITEA_URL=http://127.0.0.1:13000 LIVE_GITEA_TOKEN=<agent token> LIVE_REVIEWER_TOKEN=<reviewer token> \
    bunx vitest run --config vitest.live.config.ts
  ```

- Each scenario runs the real `spec_gate define` tool against the real `GiteaForge`, then the real poll (`pollApprovals`). The reviewer's reactions and replies go through the Gitea REST API, which is the same call the browser makes. `interaction.gateQuietMinutes: 0` keeps the run short; the quiet period has its own unit tests.
- The human asked the agent to play the reviewer. The reactions therefore come from a script, not from a browser click.

## Results (4/4 passed)

| Scenario | Gate title after the poll | Settlement line | Phase | Ledger |
|---|---|---|---|---|
| 👍 | `## ✅ Define gate — approved` | `Answered by reviewer via forge` | plan | gate-request, gate-answer, gate-result |
| reply `C1: …`, poll (still 🚦), then 👍 | `## ✅ Define gate — approved` | `Answered by reviewer via forge in [comment 62](…/issues/14#issuecomment-62) · on C1` | plan | gate-request, gate-answer, gate-result |
| reply `C1: …`, then 👎 | `## ✏️ Define gate — changes requested` | `Answered by reviewer via forge in [comment 68](…/issues/15#issuecomment-68) · on C1` | define, plus a `stale` comment | gate-request, gate-answer, gate-result |
| commit after the gate, then 👍 | `## ⚪ Define gate — superseded` | `Superseded: HEAD moved from 43d0a81 to 7e0d326 since the request` | define | gate-request, gate-answer, gate-result |

The posted gate comment started with `<!-- livespec:gate:define.<head7> -->`, held no `yaml` block, numbered the watch points `C1` and `C2`, linked the compare diff, listed the changed spec files, and ended with the answer footer. A reply alone left the gate at 🚦.

## Guard on real commands

`classifyCommand` with the Gitea host as forge endpoint:

| Command | Result |
|---|---|
| `tea api -X POST /repos/naicoi/demo-app/issues/comments/56/reactions -f content=+1` | blocked |
| `tea comments add 13 'looks good'` | blocked |
| `gh api repos/naicoi/demo-app/issues/comments/56/reactions -f content=+1` | blocked |
| `curl -X POST http://127.0.0.1:13000/api/v1/repos/…/comments/56/reactions -d '{"content":"+1"}'` | blocked |
| `tea api /repos/naicoi/demo-app/issues/comments/56/reactions` (GET) | allowed |

## Not covered here

- GitHub (covered by the fake `gh` contract suite only).
- The in-session dialog and "Answer on the forge" (unit and tool tests).
- Ship and review gates on a pull request (tool tests on the memory forge).
- Cross-clone races: documented as the user's responsibility.
