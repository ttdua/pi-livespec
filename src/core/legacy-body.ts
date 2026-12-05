// A legacy change body still holds its units or questions as sections; the migration moves them to the ledger.

import { closesFence, type Fence, openFence } from "./spec.ts";

const LEGACY_HEADING = /^## (Units|Questions)\s*$/;

/** The line indices of the legacy `## Units` / `## Questions` headings outside fenced code blocks; one reader for detection and the digest. */
export function legacyHeadings(texts: string[]): { name: "Units" | "Questions"; index: number }[] {
	const out: { name: "Units" | "Questions"; index: number }[] = [];
	let fence: Fence | undefined;
	texts.forEach((t, index) => {
		if (fence) {
			if (closesFence(t, fence)) fence = undefined;
			return;
		}
		fence = openFence(t);
		if (fence) return;
		const m = LEGACY_HEADING.exec(t);
		if (m) out.push({ name: m[1] as "Units" | "Questions", index });
	});
	return out;
}

export function isLegacyBody(body: string): boolean {
	return legacyHeadings(body.split(/\r?\n/)).length > 0;
}

/** Whether the snapshot reports a legacy body (flow-engine rule 9a); on since the writers write the ledger. */
export const LEGACY_BODY_GATE = true;

/** The refusal of a writing tool on a legacy body (change-issue-format "Legacy body refusal"), or undefined. */
export function legacyBodyRefusal(tool: string, body: string, issue: number): string | undefined {
	if (!isLegacyBody(body)) return undefined;
	return `${tool} refused: the body of #${issue} is in the old format (## Units or ## Questions); run /livespec migrate-comments #${issue} first. Nothing was written.`;
}

/** The same refusal from a change state the snapshot read (`legacyBody`). */
export function legacyStateRefusal(tool: string, state: { legacyBody?: boolean; issue: { number: number } }): string | undefined {
	const n = state.issue.number;
	return state.legacyBody === true ? `${tool} refused: the body of #${n} is in the old format (## Units or ## Questions); run /livespec migrate-comments #${n} first. Nothing was written.` : undefined;
}
