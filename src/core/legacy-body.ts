// A legacy change body still holds its units or questions as sections; the migration moves them to the ledger.

const LEGACY_HEADING = /^## (Units|Questions)\s*$/m;

export function isLegacyBody(body: string): boolean {
	return LEGACY_HEADING.test(body);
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
