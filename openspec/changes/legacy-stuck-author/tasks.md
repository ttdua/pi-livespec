## 1. Briefing author `stored` and shared heading

Blocked by: none

- [x] 1.1 Add `stored` to `Briefing["author"]` in `src/interaction/approver.ts`
- [x] 1.2 Replace the heading tables in `src/interaction/menu.ts` and `src/interaction/forge-text.ts` with one `briefingHeading(author)` in `menu.ts` that maps `stored` to `Stored agent report (livespec-filled text, advisory)` and falls back to the agent heading for an unknown author; use it in `menu.ts`, `forge-text.ts` and `dialog/model.ts`
- [x] 1.3 Tests for the stored heading and the unknown-author fallback in forge text, menu and dialog (request-briefing "Stored report briefing not labelled as agent-authored", "Unknown author falls back to the agent heading")

## 2. Resent legacy stuck report picks its author

Blocked by: 1

- [x] 2.1 In `stuckRequest` (`src/tools/spec-stuck.ts`), set author `stored` when an option description or the rationale is filled by livespec, else `agent`
- [x] 2.2 Update the "Old stuck report sent again" test to expect `stored`, and add "Old stuck report missing only the rationale" expecting `stored` and "Old stuck report with all text stored" expecting `agent`, in `tests/tools/spec-stuck.test.ts`
- [x] 2.3 Run the full suite (`bun run test`, `bun run typecheck`; the repo has no lint script), including the ledger tests (`tests/ledger/`), and confirm that nothing under `src/ledger/` or `src/core/record-kinds.ts` changed
