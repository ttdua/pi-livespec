// The data of a `gate-result` record (design D7): the `GateCommentInput` fields `gateComment` writes, plus the
// fields a settled gate comment needs. Exactly one of `phase` or `gate` names the target.

import type { AdapterName, Outcome } from "./approver.ts";

export type GateResultCommon = {
	request?: string;
	outcome: Outcome;
	choice?: string;
	notes: string;
	by: string;
	at: string;
	adapter: AdapterName | "livespec";
	head_sha: string;
	waivers: string[];
	superseded?: boolean;
	/** Internal: why a superseded gate no longer matches the change (the settlement line). */
	reason?: string;
	locked?: Record<string, string>;
	agent_skills?: string;
	findings?: string[];
	requirements?: Record<string, string>;
	requirement_scope?: string[];
	comment?: string;
	replies?: string[];
	items?: string[];
};

export type GateResultData = GateResultCommon & ({ phase: string; gate?: undefined } | { gate: string; phase?: undefined });
