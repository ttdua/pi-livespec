// Public forge types. Adapters (GitHub, Gitea) return these shapes and
// nothing transport-specific leaks through.

/**
 * Opaque concurrency token. Callers only pass back the value they read.
 * Format depends on the adapter: `gh:<updatedAt>:<sha256>`, `cv:<n>`
 * (Gitea content_version) or `rc:<updatedAt>:<sha256>` (re-read check).
 */
export type Version = string & { __brand: "Version" };

export type ForgeKind = "github" | "gitea";

export type IssueState = "open" | "closed";

export interface Issue {
	number: number;
	title: string;
	body: string;
	labels: string[];
	state: IssueState;
	author: string;
	updatedAt: string;
	version: Version;
	/** Web page of the issue, when the forge reports one. */
	url?: string;
	/** Set by CachedForge when the value comes from cache during read-only mode. */
	stale?: boolean;
}

export interface IssueQuery {
	labels?: string[];
	state?: IssueState | "all";
	text?: string;
}

export interface Comment {
	id: string;
	author: string;
	body: string;
	createdAt: string;
	updatedAt: string;
	version: Version;
}

/** One reaction on a comment. `content` is the forge's raw value (`+1` for 👍). */
export interface Reaction {
	content: string;
	author: string;
	createdAt: string;
}

export type PullRequestState = "open" | "closed";

export interface PullRequest {
	number: number;
	state: PullRequestState;
	merged: boolean;
	mergedAt?: string;
	head: string;
	base: string;
	title: string;
	body: string;
	/** Login of the account that opened the pull request. */
	author: string;
	/** True while the pull request is a draft (native draft state or a `WIP:` title prefix). */
	draft: boolean;
	version: Version;
}

export type ReviewState = "approved" | "changes_requested" | "commented";

export interface Review {
	/** Forge id of the review, as a string. */
	id: string;
	author: string;
	state: ReviewState;
	body: string;
	/** Moves when the review body changes (GitHub: `submitted_at` plus a body hash; Gitea: `updated_at`). */
	updatedAt: string;
}

export interface ReviewComment {
	/** Forge id of the inline comment, as a string. */
	id: string;
	path: string;
	line: number;
	body: string;
	author: string;
	/** Moves on every edit of the comment. */
	updatedAt: string;
}

export type CheckState = "success" | "failure" | "pending" | "none";

export interface Check {
	name: string;
	state: CheckState;
	url?: string;
}

export interface CheckSummary {
	state: CheckState;
	checks: Check[];
}

/**
 * Result of an edit that takes `expect`, typed per entity (user decision).
 * `written`: `item` is the entity as the forge holds it after the write, with
 * its new `version`. `check` says how strong the concurrency check was:
 * `strict` means the forge enforced it, `best-effort` means a re-read and
 * compare only.
 * `conflict`: nothing was written; `changed` names what differs from the
 * caller's version.
 */
export type WriteResult<T extends { version: Version }> =
	| { status: "written"; item: T; check: "strict" | "best-effort" }
	| { status: "conflict"; current: Version; changed: string[] };

/**
 * Forge operations. Every issue, pull request and comment carries a
 * `version`. Writes that take `expect` return a WriteResult instead of
 * throwing on conflict; transport, auth and HTTP failures throw ForgeError.
 */
export interface Forge {
	readonly kind: ForgeKind;
	/** Whether the forge renders GitHub-style alerts (`> [!NOTE]`); false when unknown. */
	supportsAlerts(): boolean;

	whoami(): Promise<{ login: string }>;

	getIssue(n: number): Promise<Issue>;
	searchIssues(q: IssueQuery): Promise<Issue[]>;
	getPermission(login: string): Promise<"none" | "read" | "write" | "admin">;
	createIssue(i: { title: string; body: string; labels: string[] }): Promise<Issue>;
	updateIssueBody(n: number, body: string, expect: Version): Promise<WriteResult<Issue>>;
	closeIssue(n: number): Promise<void>;
	reopenIssue(n: number): Promise<void>;
	addLabels(n: number, labels: string[]): Promise<void>;
	removeLabels(n: number, labels: string[]): Promise<void>;

	listComments(n: number): Promise<Comment[]>;
	/** Every reaction on the comment, all pages; GET only. */
	listReactions(commentId: string): Promise<Reaction[]>;
	createComment(n: number, body: string): Promise<Comment>;
	updateComment(id: string, body: string, expect: Version): Promise<WriteResult<Comment>>;

	findOpenPullRequest(head: string): Promise<PullRequest | null>;
	getPullRequest(n: number): Promise<PullRequest>;
	listPullRequests(q: { state: "open" | "closed" | "all"; head?: string }): Promise<PullRequest[]>;
	getPullRequestFiles(pr: number): Promise<string[]>;
	listReviews(pr: number): Promise<Review[]>;
	createPullRequest(p: { head: string; base: string; title: string; body: string; draft?: boolean }): Promise<PullRequest>;
	/** Makes a draft ready for review; a ready pull request is returned unchanged. */
	markReady(n: number): Promise<PullRequest>;
	/** Requests a review from each login; an empty list does nothing. */
	requestReviewers(n: number, logins: string[]): Promise<void>;
	/** Closes without merging; a closed pull request is left as it is. */
	closePullRequest(n: number): Promise<void>;
	updatePullRequest(n: number, p: { title?: string; body?: string }, expect: Version): Promise<WriteResult<PullRequest>>;
	listReviewComments(pr: number): Promise<ReviewComment[]>;
	createReviewComment(pr: number, c: { path: string; line: number; body: string }): Promise<void>;

	getChecks(ref: string): Promise<CheckSummary>;
}
