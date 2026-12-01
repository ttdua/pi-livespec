// A legacy change body still holds its units or questions as sections; the migration moves them to the ledger.

const LEGACY_HEADING = /^## (Units|Questions)\s*$/m;

export function isLegacyBody(body: string): boolean {
	return LEGACY_HEADING.test(body);
}

/**
 * Whether the snapshot reports a legacy body (flow-engine rule 9a). Off until the writers stop writing
 * `## Units` and `## Questions` (plan Task 5), since every body they write is still legacy until then.
 */
export const LEGACY_BODY_GATE = false;
