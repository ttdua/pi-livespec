// Writes the rendered pull request surfaces after a push: a versioned body write with one retry, then the status
// comment edited in place or created. A failed write is reported, never thrown (spec "Pull request rendering on push").

import { parseSurface } from "../forge/markers.ts";
import type { Comment, Forge } from "../forge/types.ts";
import { stripWip } from "../forge/wip.ts";

type PublishForge = Pick<Forge, "getPullRequest" | "updatePullRequest" | "listComments" | "createComment" | "updateComment">;
export type PublishOutcome = { body: "written" | "failed"; status: "written" | "failed"; message?: string };

const RETRIES = 1;
const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function writeBody(forge: PublishForge, pr: number, rendered: { title: string; body: string }): Promise<boolean> {
	for (let attempt = 0; attempt <= RETRIES; attempt++) {
		const current = await forge.getPullRequest(pr);
		const title = stripWip(current.title) === rendered.title ? undefined : rendered.title;
		if (title === undefined && current.body === rendered.body) return true;
		const written = await forge.updatePullRequest(pr, { ...(title === undefined ? {} : { title }), body: rendered.body }, current.version);
		if (written.status === "written") return true;
	}
	return false;
}

const statusComments = (comments: Comment[], login: string): Comment[] =>
	comments.filter((c) => c.author === login && parseSurface(c.body) === "status").sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));

async function writeStatus(forge: PublishForge, pr: number, body: string, login: string): Promise<boolean> {
	for (let attempt = 0; attempt <= RETRIES; attempt++) {
		const oldest = statusComments(await forge.listComments(pr), login)[0];
		if (oldest === undefined) {
			await forge.createComment(pr, body);
			return true;
		}
		if (oldest.body === body) return true;
		if ((await forge.updateComment(oldest.id, body, oldest.version)).status === "written") return true;
	}
	return false;
}

async function attempt(write: () => Promise<boolean>, what: string, problems: string[]): Promise<"written" | "failed"> {
	try {
		if (await write()) return "written";
		problems.push(`${what} changed on the forge during both writes`);
	} catch (error) {
		problems.push(`${what} write failed: ${describe(error)}`);
	}
	return "failed";
}

export async function publishSurface(forge: PublishForge, pr: number, rendered: { title: string; body: string; status: string }, login: string): Promise<PublishOutcome> {
	const problems: string[] = [];
	const body = await attempt(() => writeBody(forge, pr, rendered), "the pull request body", problems);
	const status = await attempt(() => writeStatus(forge, pr, rendered.status, login), "the status comment", problems);
	return { body, status, ...(problems.length > 0 ? { message: problems.join("; ") } : {}) };
}
