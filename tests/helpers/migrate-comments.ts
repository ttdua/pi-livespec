// A legacy change on a memory forge with a real local ledger, for the migrate-comments tests.

import { createLedger, type Ledger } from "../../src/ledger/index.ts";
import { defaultGitExec } from "../../src/engine/git-exec.ts";
import { writeMarked } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import { twoClones } from "../ledger/fixtures.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN } from "../forge/world.ts";
import { FIXTURE_BODY } from "./change-state.ts";

/** A marked comment body of a ledger kind, written the way an earlier version posted it (bypasses `writeMarked`). */
export const oldComment = (kind: string, id: string, data: object): string => `<!-- livespec:${kind}:${id} -->\n\`\`\`yaml\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n\`\`\``;

/** The fixture body with U1 ticked, Q1 open and Q2 answered, plus `Why`-less sections: the legacy shape. */
export const LEGACY_BODY = FIXTURE_BODY;

export type Legacy = { world: MemoryWorld; forge: Forge; ledger: Ledger; clone: string; n: number; comments: string[] };

export async function legacyChange(o: { body?: string; labels?: string[]; state?: "open" | "closed"; ledger?: (clone: string) => Ledger } = {}): Promise<Legacy> {
	const { a } = await twoClones();
	const world = new MemoryWorld();
	const n = await world.seedIssue({ title: "per-ip-cap", body: o.body ?? LEGACY_BODY, labels: o.labels ?? ["livespec", "livespec:phase/build"], ...(o.state === undefined ? {} : { state: o.state }), author: BOT_LOGIN });
	const ledger = o.ledger?.(a) ?? createLedger(defaultGitExec, a);
	return { world, forge: world.forge, ledger, clone: a, n, comments: [] };
}

/** Posts own comments in order and returns their ids. */
export async function post(l: Legacy, bodies: string[], author = BOT_LOGIN): Promise<string[]> {
	const ids: string[] = [];
	for (const body of bodies) ids.push(await l.world.postComment(l.n, author, body));
	return ids;
}

export { writeMarked };
