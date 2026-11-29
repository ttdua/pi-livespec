# Legacy Stuck Author Implementation Plan

> Executed via `/opsx-apply`, which chooses the executor.
> Spec reference: this change's `specs/` and `design.md`.

**Goal:** A resent legacy stuck report whose text livespec filled shows a `stored` briefing heading instead of `agent-authored`.

**Architecture:** `Briefing["author"]` gains `stored`. One `briefingHeading(author)` in `src/interaction/menu.ts` serves the forge text, the menu and the dialog, and returns the agent heading for an unknown author. `stuckRequest` sets `stored` only when it filled a description or the rationale. The ledger (#59) is untouched.

**Tech Stack:** TypeScript, vitest, run with `bun`.

---

## Contracts

| Name | new / modified | Shape | public |
|---|---|---|---|
| `Briefing["author"]` (`src/interaction/approver.ts`) | modified | `"agent" \| "rule" \| "stored"` | yes: written to forge request yaml as `briefing.author` |
| `BRIEFING_HEADING` (`src/interaction/menu.ts`) | modified | `Record<Briefing["author"], string>`; adds `stored: "Stored agent report (livespec-filled text, advisory)"` | no |
| `briefingHeading` (`src/interaction/menu.ts`) | new | `(author: string) => string`: the `BRIEFING_HEADING` entry, else `BRIEFING_HEADING.agent` | no |

---

## Task 1: Briefing author `stored` and shared heading — implements 1

**Covers:** 1.1, 1.2, 1.3
**Difficulty:** Easy
**Blocked by:** none
**Files:** `src/interaction/approver.ts`, `src/interaction/menu.ts`, `src/interaction/forge-text.ts`, `src/interaction/dialog/model.ts`, `tests/interaction/menu.test.ts`, `tests/interaction/dialog/model.test.ts`, `tests/interaction/forge-text.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - `tests/interaction/menu.test.ts` (`titleWithBriefing`):
    ```ts
    test("stored briefing heading", () => {
    	const title = titleWithBriefing(request({ briefing: { summary: "H", author: "stored" } }));
    	expect(title).toContain("Stored agent report (livespec-filled text, advisory)");
    	expect(title).not.toContain("agent-authored");
    });
    test("unknown author falls back to the agent heading", () => {
    	const title = titleWithBriefing(request({ briefing: { summary: "H", author: "future" as unknown as Briefing["author"] } }));
    	expect(title).toContain("Agent recommendation (agent-authored, advisory)");
    });
    ```
    Import `Briefing` as a type.
  - `tests/interaction/dialog/model.test.ts`: the same two cases through `buildModel(request({ briefing })).briefing?.heading`.
  - `tests/interaction/forge-text.test.ts`: a `stuck` request rendered with `author: "stored"` contains `### Stored agent report (livespec-filled text, advisory)` and not `agent-authored`. A request whose `briefing.author` is `"future" as unknown as Briefing["author"]` contains `### Agent recommendation (agent-authored, advisory)`. Build it like "Rule briefing not labelled as agent".
- [ ] **Step 2:** Run `bunx vitest run tests/interaction/menu.test.ts tests/interaction/dialog/model.test.ts tests/interaction/forge-text.test.ts`. Expect the menu and dialog tests (`stored` and `future`) to fail with an `undefined` heading, and the forge-text `stored` test to fail with the agent heading. The forge-text `future` test already passes, because forge text falls back today; it is a regression guard.
- [ ] **Step 3: Implement.**
  - `approver.ts`: `author: "agent" | "rule" | "stored";`
  - `menu.ts`:
    ```ts
    export const BRIEFING_HEADING: Record<Briefing["author"], string> = {
    	agent: "Agent recommendation (agent-authored, advisory)",
    	rule: "Livespec rule recommendation",
    	stored: "Stored agent report (livespec-filled text, advisory)",
    };
    /** The heading of a briefing by `author`; an author this version does not know reads as the agent's. */
    export function briefingHeading(author: string): string {
    	return Object.hasOwn(BRIEFING_HEADING, author) ? BRIEFING_HEADING[author as Briefing["author"]] : BRIEFING_HEADING.agent;
    }
    ```
    In `briefingLines`, use `briefingHeading(b.author)`.
  - `forge-text.ts`: delete the local `BRIEFING_HEADING` and import `briefingHeading` from `./menu.ts`; the heading line becomes `` `### ${briefingHeading(b.author)}` ``.
  - `dialog/model.ts`: `heading: briefingHeading(b.author)`, and drop the unused `BRIEFING_HEADING` import.
- [ ] **Step 4:** Rerun the three files. Expect pass. Then run `bun run typecheck`.
- [ ] **Step 5:** Commit `feat(request-briefing): stored briefing author with shared heading fallback`.

---

## Task 2: Resent legacy stuck report picks its author — implements 2

**Covers:** 2.1, 2.2, 2.3
**Difficulty:** Easy
**Blocked by:** Task 1
**Files:** `src/tools/spec-stuck.ts`, `tests/tools/spec-stuck.test.ts`

- [ ] **Step 1: Write the failing tests** in `tests/tools/spec-stuck.test.ts`:
  - In "Old stuck report sent again", change the expected `author: "agent"` to `author: "stored"`.
  - Add "Old stuck report missing only the rationale": post `writeMarked("stuck", "S1", { where: REPORT.where, tried: REPORT.tried, hypothesis: REPORT.hypothesis, options: OPTIONS.slice(0, 2), recommended: "A" })`, invalidate and refresh as in the existing test, run `h.stuck(REPORT)`, and expect the stored descriptions and `briefing` to match `{ rationale: "Recommended in stuck report S1.", author: "stored" }`.
  - Add "Old stuck report with all text stored": post `writeMarked("stuck", "S1", { where, tried, hypothesis, options: OPTIONS.slice(0, 2), recommended: "A", rationale: REPORT.rationale })`, invalidate and refresh as in the existing test, then run `h.stuck(REPORT)`. Expect the request options' descriptions to equal the stored ones and `briefing` to match `{ rationale: REPORT.rationale, author: "agent" }`.
- [ ] **Step 2:** Run `bunx vitest run tests/tools/spec-stuck.test.ts`. Expect the edited test to fail (`agent` received).
- [ ] **Step 3: Implement** in `stuckRequest`:
  ```ts
  const filled = report.rationale === undefined || report.options.some((o) => o.description === undefined);
  const briefing = { summary: report.hypothesis, recommended: report.recommended, rationale: report.rationale ?? `Recommended in stuck report ${id}.`, author: filled ? ("stored" as const) : ("agent" as const) };
  ```
- [ ] **Step 4:** Rerun the file. Expect pass.
- [ ] **Step 5: Full verification.** Run `bun run typecheck` and `bun run test`, which includes `tests/ledger/`; expect everything to pass. The repo has no lint script, so there is no lint step. Then run `git diff --stat $(git merge-base HEAD main) -- src/ledger src/core/record-kinds.ts src/hooks/ledger-sync.ts openspec/specs/ledger-store` and expect empty output (#59 untouched).
- [ ] **Step 6:** Commit `fix(questions-and-stuck): label livespec-filled legacy stuck briefing as stored (#77)`.

---

## Scenario → test

- request-briefing / Facts before the briefing → existing `tests/interaction/forge-text.test.ts` (unchanged)
- request-briefing / Rule briefing not labelled as agent → existing `forge-text.test.ts` "Rule briefing not labelled as agent", `dialog/model.test.ts` "rule briefing heading"
- request-briefing / Stored report briefing not labelled as agent-authored → Task 1 tests "stored briefing heading" in `menu.test.ts`, `dialog/model.test.ts` and `forge-text.test.ts`
- request-briefing / Unknown author falls back to the agent heading → Task 1 tests "unknown author falls back to the agent heading" in the same three files
- questions-and-stuck / Stuck report waits for a choice, Option count enforced, Choice recorded, Option without a description → existing `tests/tools/spec-stuck.test.ts` (unchanged)
- questions-and-stuck / Old stuck report sent again → `spec-stuck.test.ts` "Old stuck report sent again" (expects `stored`)
- questions-and-stuck / Old stuck report missing only the rationale → `spec-stuck.test.ts` "Old stuck report missing only the rationale"
- questions-and-stuck / Old stuck report with all text stored → `spec-stuck.test.ts` "Old stuck report with all text stored"
