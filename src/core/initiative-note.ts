// The status note of an initiative tracking issue, pure (change-initiatives "Initiative status note"): the changes
// checked over all entries, the entries ready and not started, and the next human action.

import { renderAlert } from "../forge/alerts.ts";

export type InitiativeNoteFacts = { checked: number; total: number; ready: { number: number; name: string }[] };

const countsText = (checked: number, total: number): string => `${checked} of ${total} changes done`;

function nextAction(f: InitiativeNoteFacts): string {
	if (f.total > 0 && f.checked === f.total) return "nothing; every change is done";
	if (f.ready.length > 0) return `start ${f.ready.map((r) => `#${r.number}`).join(", ")} with change_start`;
	return "none; the started changes continue";
}

/** The note: changes done over all entries, the ready entries, and the next human action. */
export function renderInitiativeNote(f: InitiativeNoteFacts, alerts: boolean): string {
	const ready = f.ready.length === 0 ? "none" : f.ready.map((r) => `#${r.number} ${r.name}`).join(", ");
	const rows = [`- **Changes:** ${countsText(f.checked, f.total)}`, `- **Ready:** ${ready}`, `- **Next:** ${nextAction(f)}`];
	return renderAlert("note", rows.join("\n"), alerts);
}
