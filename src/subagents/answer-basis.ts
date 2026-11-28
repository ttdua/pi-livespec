// Seam for the facts the answer guard reads. `basisFacts(state)` (Task 3) is the only reader of forge-backed facts;
// LS-12 #61/#62 repoint it, and the guard does not change.

export type BasisFacts = {
	/** Question ids (`Q<n>`) checked as answered in the change. */
	answeredQuestions: ReadonlySet<string>;
	/** Approved amendment ids (`amend:<n>`) mapped to the unit they amend. */
	approvedAmends: ReadonlyMap<string, string>;
	/** The unit's `Files` entries; `undefined` when the unit is unknown. */
	unitFiles(unit: string): string[] | undefined;
	/** Whether an own stuck report follows the record at `index` in `state.marked`. */
	stuckSince(index: number): boolean;
};
