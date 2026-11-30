// Types the in-session dialog shares with `ApproverUI`: the `ctx.ui.custom` factory and what it resolves.

import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component, KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import type { Deferred } from "../approver.ts";
import type { Verdict } from "../flow-result.ts";

/** A `ctx.ui.custom` factory; `done` closes the dialog with `result`. */
export type DialogFactory<T> = (tui: TUI, theme: Theme, keybindings: KeybindingsManager, done: (result: T) => void) => Component;

/** What the dialog resolves: an answer, or an explicit cancel (distinct from `custom()` resolving `undefined`). */
export type DialogOutcome = { kind: "result"; result: Verdict | Deferred } | { kind: "cancelled" }
	/** A prose gate left to the forge by the explicit "Answer on the forge" pick: the ask ends pending and the forge is read at once. */
	| { kind: "forge" }
	/** A cancel on a prose gate: the ask ends pending and the forge is not read. */
	| { kind: "pending" };
