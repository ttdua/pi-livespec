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
	comments.filter((c) => c.author === login && parseSurface(c.body) === "status").sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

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

/** The result of one surface write: written, or why not. A failed write is reported, never thrown. */
export type SurfaceWrite = { written: true } | { written: false; message: string };

async function attempt(write: () => Promise<boolean>, what: string): Promise<SurfaceWrite> {
	try {
		if (await write()) return { written: true };
		return { written: false, message: `${what} changed on the forge during both writes` };
	} catch (error) {
		return { written: false, message: `${what} write failed: ${describe(error)}` };
	}
}

/** Writes the pull request title and body (versioned, one retry). */
export const publishBody = (forge: PublishForge, pr: number, rendered: { title: string; body: string }): Promise<SurfaceWrite> => attempt(() => writeBody(forge, pr, rendered), "the pull request body");

/** Edits the oldest own status comment in place, or creates it when none exists. */
export const publishStatus = (forge: PublishForge, pr: number, status: string, login: string): Promise<SurfaceWrite> => attempt(() => writeStatus(forge, pr, status, login), "the status comment");

export async function publishSurface(forge: PublishForge, pr: number, rendered: { title: string; body: string; status: string }, login: string): Promise<PublishOutcome> {
	const [body, status] = [await publishBody(forge, pr, rendered), await publishStatus(forge, pr, rendered.status, login)];
	const problems = [body, status].flatMap((w) => (w.written ? [] : [w.message]));
	return { body: body.written ? "written" : "failed", status: status.written ? "written" : "failed", ...(problems.length > 0 ? { message: problems.join("; ") } : {}) };
}
