## Design Summary

**Intent.** LS-12 (#58) makes the forge readable for people. This change (#61, part 3 of 4) turns every gate into a short markdown comment that a human answers on the forge with one click (👍), or a reply plus one click (👍 or 👎). Today a forge gate is a `request` comment with a YAML block and a `/livespec approve|changes|dismiss|choose …` command grammar, and its result is a second `gate` comment with another YAML block. A person must learn a command syntax, and each gate is recorded twice. After this change a gate is one prose comment: 👍 approves, a reply then 👍 approves with notes, a reply then 👎 requests changes. A reply alone is a draft, not an answer. The tool records the result in the ledger and edits the comment's title.

**Who answers.** The product owner on the issue (define gate) and the code reviewer on the draft pull request (review and ship gates). With one shared account (LS-12 agreed default), the human and the agent post as the same login; the agent is stopped from reacting by a guard.

**Goals**
- The gate comment is markdown prose with the marker `<!-- livespec:gate:<phase>.<head7> -->` and no YAML: title, recommendation, what to check, a findings table with only what a human must weigh, a diff link and an answer footer.
- Every item a human may comment on is numbered: checks to look at `C1`, `C2`…, findings `F1`, `F2`…. A reply may start a line with `C1:` or `F2:` to point at an item; it is never required.
- Gates live where the reviewer works: define on the issue, review and ship on the pull request.
- One record per gate on the forge: the gate comment. Its machine records move to the ledger, where one `gate-result` entry holds the result, `head_sha`, notes and, for plan, the lock and its cascade baseline (see Key Decisions 14). Once settled, the tool edits the title to ✅ (approved) or ✏️ (changes requested) and adds one "Answered" line under it that links the reply and names the items it pointed at.
- When the reviewed content or HEAD changes before the answer is read, the old gate is marked ⚪ superseded and a new gate is posted. A gate body that has reactions is never edited, except the title and the "Answered" line.
- The in-session pi dialog stays as a parallel channel; the first answer wins.
- A guard in `command-guards` blocks agent tool calls that add reactions (`gh api …/reactions`, `tea` and raw HTTP to reaction endpoints).

**Non-goals**
- Questions, stuck reports, rule asks and unit amendments (`question:`, `stuck:`, `decide:`, `amend:`): they keep today's request comment and `/livespec …` commands. Their prose form belongs with #62 or a later change.
- Reshaping the issue body and migrating old changes (#62).
- Continuous polling or webhooks.
- Any reaction meaning other than 👍 and 👎.

**Anti-goals** (failure even if it technically works)
- A gate approved by a 👍 given to content that later changed.
- An agent able to approve its own gate through the shared account.
- A reply whose target gate or item a reader cannot tell.
- A second comment written per gate to record its result.

**Constraints**
- Answers are read only when the human returns to pi: session start, `/livespec next`, before every livespec tool, or when the human picks "Answer on the forge" in a waiting dialog. Not continuously.
- Only users with `write` or `admin` permission count, for reactions and replies alike.
- GitHub and Gitea both pass the shared contract suite, offline. GitHub forbids approving or requesting changes on one's own pull request, so a shared account cannot use the native review buttons; 👍 and replies work on both forges.
- Human authority stays on the forge; the ledger only caches the result with a link (LS-12 agreed default, ledger-store "Ledger ref and layout").

**Existing requirements this change alters** (explicitly re-decided)
- approver-adapters "Forge adapter request": a gate request is no longer a `request` comment with YAML; it is the prose gate comment, and its snapshot moves to the ledger.
- approver-adapters "Forge command comments": `approve`, `changes`, `dismiss`, `choose` and `set U<n> …` no longer answer a gate on the forge. `answer` and `choose` stay for questions, stuck reports and rule asks.
- approver-adapters "Durable answers" and "The plugin writes the result": for gates, the `answer` comment and the `gate` comment are replaced by one ledger entry plus a title edit.
- phase-gates "Gate comment" and "Gate outcomes": the result record moves from the own `gate` comment to the ledger entry; supersede is shown as ⚪ on the comment; the valid-result rule reads the ledger.
- phase-gates "Waivable checks": `choose waive` on the forge is replaced by 👍 on a gate whose recommendation is waive.
- request-briefing "Forge request text": the "How to answer" command table becomes the answer footer; numbered items replace the facts list for gates.
- forge-markers "Only own marked comments count" and "Own-marker comment edits": the gate marker carries no YAML, and the tool may edit only the title and "Answered" line of a gate comment that has reactions.
- command-guards "Forge write commands": gains reaction endpoints.
- pull-request-feedback "Human voices": a plain conversation comment posted after a pending gate on the pull request is the gate's reply and is not ingested as feedback.
- forge-interface "Forge interface": gains reading the reactions of a comment.

## Alternatives Considered

### Alternative A: One open request per surface, numbered items, optional prefix
- **Approach**: at most one request waits for a human on an issue or a pull request at a time. Every writer comment without a livespec or surface marker posted after the gate is its reply. Items in the gate are numbered `C<n>`/`F<n>`; a reply line may start with the item id.
- **Pros**: one click, or a reply plus one click, nothing to learn; a reply's gate is never ambiguous; notes can be tied to items when the human wants it; uses the existing "Human voices" rule for the shared account.
- **Cons**: requesting changes takes two actions (reply, then 👎).
- **Why not chosen**: chosen.

### Alternative B: Quote reply required
- **Approach**: only a comment that quotes the gate counts as its reply.
- **Pros**: explicit link between reply and gate.
- **Cons**: an extra step for the human; the quote does not carry the HTML marker, so matching relies on title text and breaks easily.
- **Why not chosen**: costs the one-action answer and is fragile.

### Alternative C: Gate code in the reply
- **Approach**: each gate has a short code (`G3`) that the reply must contain.
- **Pros**: explicit, works with several open requests.
- **Cons**: a hidden syntax again, the kind #65 removed.
- **Why not chosen**: violates the interaction contract (answerable in one action, nothing to learn).

## Agreed Approach

Alternative A. The human chose it after seeing the demo on Gitea (`localhost:13000/naicoi/demo-app`), where a free reply under the gate left unclear which gate and which item it addressed. Keeping one open request per surface removes the "which gate" question without asking anything of the human; optional item ids answer "which item" when the human cares, and the "Answered" line makes the link visible afterwards.

## Key Decisions

1. **What counts as a reply** (D1): any comment by a `write`/`admin` user, posted after the gate on the same issue or pull request, whose body has no livespec or surface marker. This reuses pull-request-feedback "Human voices", so a shared-account human counts. Quoting is optional. The agent cannot fake a reply because the guard already blocks forge comment writes.
2. **One open gate per surface** (level 1): livespec refuses to post a gate while another prose gate is pending on the same issue or pull request, and names it. Refined after approval: old-style requests (questions, stuck reports, rule asks, amendments) are answered only by `/livespec …` commands, which are never replies, so they cannot make a reply ambiguous and do not block a gate.
3. **The reaction submits** (D2, decided after review, replaces "a reply with no 👍 requests changes" and "no 👎" from #61): 👍 approves, 👍 with replies approves with notes, 👎 with replies requests changes. Replies without a reaction keep the gate pending: they are drafts the human may still read, edit or delete, and the card says the gate waits for 👍 or 👎. 👎 without a reply waits for a reply saying what to change (as the dialog requires a note); 👍 and 👎 together wait until one is removed. *Why:* with "reply alone requests changes" the outcome depended on when a session happened to read: a reply posted a moment before the 👍 could settle the gate as changes requested, and a question such as "why X?" did the same. The cost is one more action to request changes.
4. **Read once, then fixed** (D3), with a quiet period (decided after review): a 👍 or 👎 counts only once it is at least `interaction.gateQuietMinutes` old at read time (default 2, project or user config, `0` turns it off), so a reply written right after the reaction is still taken as notes even when another session reads the forge meanwhile. Picking "Answer on the forge" in the dialog reads at once, with no quiet period, because the human just said they are done. Otherwise the latest state at read time counts. A reply posted after the result was recorded does not change it; the phase card warns "reply after the gate settled, not applied" with a link. On a pull request the feedback poll still ingests it as usual.
5. **Several replies** (D4): notes are all valid replies in creation order, each with its link. The ledger keeps the text and comment ids as read, so a later edit of a reply changes nothing. Notes stay wrapped as untrusted text in packets.
6. **Numbered items and prefixes** (level 2): checks `C<n>`, findings `F<n>`. A reply line starting with `C1:` or `F2:` (case-insensitive, optional) ties that note to the item; other lines are notes on the whole gate. The result records the targeted items, and the "Answered" line names them.
7. **Gates with options** (D5): 👍 accepts the recommended option, which the decision line names (for example "👍 will waive `size-limits`"). Choosing another option is a reply with 👎, so changes requested, and the agent resends with a new recommendation. The in-session dialog still offers every option.
8. **Gates on the pull request** (D6): during a pending review or ship gate, a pull request conversation comment is the gate's reply and is not feedback. Reviews and inline review comments stay feedback; a feedback round moves the change to `review`, which supersedes the gate (⚪). The native GitHub "Approve" button is not used.
9. **Commands and dismiss** (D7): on the forge, `/livespec approve|changes|dismiss|choose` and `set U<n> …` no longer answer a prose gate. A comment whose first line starts with `/livespec ` is a command, never a reply: it still answers the old-style requests (questions, stuck reports, rule asks, amendments, and gate requests posted before this version), and when it would only have answered a prose gate it is ignored and the card warns "answer with 👍 or 👎". Refined after approval: treating such a command as a reply would turn `/livespec approve` into changes requested. `dismiss` and Difficulty/Tags overrides remain in-session only. Old YAML gate requests posted before this version are still read the old way until #62 migrates them.
10. **Reactions that count**: only 👍 or 👎 from a `write`/`admin` user. With only 👍 present the outcome is approved even when a reply says "wait"; to withdraw, the human removes the 👍 within the quiet period.
11. **Supersede**: when HEAD, the gate digest, the gated phase or a gate refusal changes before the answer is read, the tool edits the old title to ⚪ superseded with a one-line reason (title and settlement line only), and the next gate is a new comment. A 👍 on the old gate never counts.
12. **First answer wins**: an in-session answer and a forge answer race; whichever the tool records first is the result, and the other is ignored with a card note. An in-session answer also edits the forge title and "Answered" line when the forge is writable.
13. **Plan gate baseline** (from #59 notes): the plan gate's lock and requirement baseline move with the result into the same ledger entry, computed at the request's `head_sha`. The ledger entry is written first, then the title is edited; a rerun that finds the entry only fixes the title. Locks approved before this version keep their baseline on the old `gate` comment and are read as a fallback.
14. **Gate records in the ledger** (refined after approval): three entries per human gate, all in `gates.jsonl`: `gate-request` (the request snapshot and the gate comment id), `gate-answer` (the answer as read, with its verdict, written before any effect), `gate-result` (the result, written after the effects). This keeps the existing crash-safe order (answer, effects, result) without any forge comment. A self gate writes only `gate-result`. A human `gate-result` counts only once its own gate comment carries the matching settled title, so the forge stays the authority.
15. **Forge required for human gates** (refined after approval): every human gate posts its comment, so `spec_gate` refuses a human gate when the forge is not writable. The in-session dialog opens in parallel when the chain lists `in-session` and the session has UI. Today such a gate already fails at completion, after the human answered.
16. **Recommendation** (refined after approval): because 👍 accepts the recommendation, a gate's briefing may recommend `approve`, `waive` or an option, never `changes` or `dismiss`.

## Open Questions

None blocking. Left to design: the ledger kind name and file for the gate entry, how the reaction read maps on GitHub and Gitea, and the exact prose layout within the decisions above.
