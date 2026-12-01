// A legacy change body still holds its units or questions as sections; the migration moves them to the ledger.

const LEGACY_HEADING = /^## (Units|Questions)\s*$/m;

export function isLegacyBody(body: string): boolean {
	return LEGACY_HEADING.test(body);
}
