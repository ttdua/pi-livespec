// GitHub adapter. Talks to the forge only through `gh api` with JSON output.
// GitHub has no conditional write, so body edits re-read, compare and then
// PATCH (see design.md); such writes report `check: "best-effort"`.

import { type ChildProcess, execFile } from "node:child_process";
import { ForgeError, type ForgeErrorCode, isAuthStatus } from "./errors.ts";
import { assertOwnMarkedComment } from "./markers.ts";
import { WIP_PREFIX, isWipTitle, stripWip } from "./wip.ts";
import { overallState, toCheckState, toPermission, toReviewState } from "./mapping.ts";
import { ensureLabels, type LabelRepo } from "./labels.ts";
import type {
	Check,
	CheckState,
	CheckSummary,
	Comment,
	Forge,
	Issue,
	IssueQuery,
	PullRequest,
	Reaction,
	Review,
	ReviewComment,
	Version,
	WriteResult,
} from "./types.ts";
import { type SnapshotKind, SnapshotStore } from "./snapshots.ts";
import { bodyDigest, bodyVersion, type ComparableIssue, changedFields } from "./version.ts";

export interface ExecResult {
	stdout: string;
	stderr: string;
	/** Exit code; `null` when the process could not be started. */
	code: number | null;
	/** Set when the process could not be started (for example, `gh` is not installed). */
	spawnError?: string;
}

/**
 * Runs a program. Resolves also on non-zero exit; never rejects. `env` is
 * merged over `process.env` for that run only. When `signal` aborts, the
 * program is killed and the run resolves with `spawnError: "aborted"`.
 */
export type ExecFn = (
	file: string,
	args: string[],
	input?: string,
	env?: Record<string, string>,
	signal?: AbortSignal,
) => Promise<ExecResult>;

export interface GitHubForgeOptions {
	/** Path of the `gh` executable. */
	ghPath: string;
	repo: { owner: string; repo: string };
	exec?: ExecFn;
	/** GitHub Enterprise host; when set, `--hostname <host>` is passed to `gh auth status` and every `gh api` call. */
	hostname?: string;
	/** Account token; every `gh` call carries it in `tokenEnvVar(hostname)`, never on argv. */
	token?: string;
}

/** The environment variable `gh` reads a token from for `hostname`. */
export function tokenEnvVar(hostname: string | undefined): "GH_TOKEN" | "GH_ENTERPRISE_TOKEN" {
	if (hostname === undefined) return "GH_TOKEN";
	const host = hostname.replace(PORT_SUFFIX, "").toLowerCase();
	return host === GITHUB_HOST || host.endsWith(GHE_CLOUD_SUFFIX) ? "GH_TOKEN" : "GH_ENTERPRISE_TOKEN";
}

const GITHUB_HOST = "github.com";
/** GitHub Enterprise Cloud with data residency; `gh` reads `GH_TOKEN` for it. */
const GHE_CLOUD_SUFFIX = ".ghe.com";
const PORT_SUFFIX = /:\d+$/;

/** Default limit for one `gh` invocation. */
export const DEFAULT_GH_TIMEOUT_MS = 60_000;

/** `spawnError` of a run ended by its abort signal. */
export const ABORTED_SPAWN_ERROR = "aborted";
/** Time an aborted child gets after SIGTERM before it is sent SIGKILL. */
const ABORT_KILL_GRACE_MS = 500;

/** Resolves once `child` has exited; an aborted child that outlives the grace period gets SIGKILL. */
function exited(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return Promise.resolve();
	return new Promise((resolve) => {
		const force = setTimeout(() => child.kill("SIGKILL"), ABORT_KILL_GRACE_MS);
		child.once("exit", () => {
			clearTimeout(force);
			resolve();
		});
	});
}

/**
 * Builds an ExecFn over `execFile`; a run longer than `timeoutMs` is killed and
 * reported as a spawn error, and so is a run whose `signal` aborts. The promise
 * settles only after the child has exited.
 */
export function createExec(opts: { timeoutMs?: number } = {}): ExecFn {
	const timeoutMs = opts.timeoutMs ?? DEFAULT_GH_TIMEOUT_MS;
	return (file, args, input, env, signal) =>
		new Promise((resolve) => {
			const options = {
				maxBuffer: 64 * 1024 * 1024,
				timeout: timeoutMs,
				...(env ? { env: { ...process.env, ...env } } : {}),
				...(signal ? { signal } : {}),
			};
			const child = execFile(file, args, options, (error, stdout, stderr) => {
				if (signal?.aborted) {
					void exited(child).then(() => resolve({ stdout, stderr, code: null, spawnError: ABORTED_SPAWN_ERROR }));
					return;
				}
				if (error?.killed) {
					resolve({ stdout, stderr, code: null, spawnError: `timed out after ${timeoutMs} ms` });
					return;
				}
				if (error && typeof error.code !== "number") {
					resolve({ stdout, stderr, code: null, spawnError: error.message });
					return;
				}
				resolve({ stdout, stderr, code: error ? (error.code as number) : 0 });
			});
			child.stdin?.on("error", () => {});
			child.stdin?.end(input);
		});
}

export const defaultExec: ExecFn = createExec();

interface ApiCall {
	method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
	body?: Record<string, unknown>;
	/** Follow pagination and merge the pages into one array. */
	paginate?: boolean;
	/** With `paginate`: return the pages as they are instead of concatenating arrays (object responses). */
	pages?: boolean;
}

interface JsonUser {
	login: string;
}
interface JsonLabel {
	name: string;
}
interface JsonIssue {
	number: number;
	title: string;
	body: string | null;
	labels: JsonLabel[];
	state: "open" | "closed";
	user: JsonUser | null;
	updated_at: string;
	html_url?: string;
	pull_request?: unknown;
}
interface JsonComment {
	id: number;
	user: JsonUser | null;
	body: string | null;
	created_at: string;
	updated_at: string;
}
interface JsonReaction {
	content: string;
	user: JsonUser | null;
	created_at: string;
}
interface JsonPull {
	number: number;
	state: "open" | "closed";
	merged?: boolean;
	merged_at: string | null;
	head: { ref: string; sha: string };
	base: { ref: string };
	title: string;
	body: string | null;
	user: JsonUser | null;
	updated_at: string;
	/** Absent on servers that predate drafts. */
	draft?: boolean;
	node_id?: string;
}
/** The state of a review its author has not submitted yet. */
const PENDING = "PENDING";

interface JsonReview {
	id: number;
	user: JsonUser | null;
	state: string;
	body: string | null;
	/** Absent on a pending review. */
	submitted_at?: string | null;
}
interface JsonReviewComment {
	id: number;
	updated_at: string;
	path: string;
	line: number | null;
	/** Still set when `line` is null on an outdated comment. */
	original_line?: number | null;
	body: string;
	user: JsonUser | null;
}
interface JsonCheckRun {
	name: string;
	status: string;
	conclusion: string | null;
	details_url: string | null;
}
interface JsonStatus {
	context: string;
	state: string;
	target_url: string | null;
}

const HTTP_STATUS = /\(HTTP (\d{3})\)/;
/** GitHub answers an exhausted rate limit with 403; that is not a credentials problem. */
const RATE_LIMIT = /rate limit/i;
/** The 422 GitHub answers when the repository or plan cannot hold draft pull requests. */
const DRAFT_REJECTED = /draft/i;

const MARK_READY = "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}";

export class GitHubForge implements Forge, LabelRepo {
	readonly kind = "github" as const;

	private readonly ghPath: string;
	private readonly exec: ExecFn;
	private readonly owner: string;
	private readonly base: string;
	private readonly hostArgs: string[];
	/** Token env added to every `gh` call; `undefined` leaves `gh` on its active account. */
	private readonly tokenEnv?: Record<string, string>;
	private authenticated = false;
	/** What each version this adapter handed out looked like, to name changed fields on conflict. */
	private readonly snapshots = new SnapshotStore();

	constructor(opts: GitHubForgeOptions) {
		this.ghPath = opts.ghPath;
		this.exec = opts.exec ?? defaultExec;
		this.hostArgs = opts.hostname ? ["--hostname", opts.hostname] : [];
		if (opts.token) this.tokenEnv = { [tokenEnvVar(opts.hostname)]: opts.token };
		this.owner = opts.repo.owner;
		this.base = `repos/${opts.repo.owner}/${opts.repo.repo}`;
	}

	/** GitHub always renders alerts. */
	supportsAlerts(): boolean {
		return true;
	}

	// --- identity ---------------------------------------------------------

	async whoami(): Promise<{ login: string }> {
		const user = await this.api<JsonUser>("whoami", "user");
		return { login: user.login };
	}

	async getPermission(login: string): Promise<"none" | "read" | "write" | "admin"> {
		const res = await this.api<{ permission: string }>("getPermission", `${this.base}/collaborators/${encodeURIComponent(login)}/permission`);
		return toPermission(res.permission);
	}

	// --- issues -----------------------------------------------------------

	async getIssue(n: number): Promise<Issue> {
		return this.toIssue(await this.api<JsonIssue>("getIssue", `${this.base}/issues/${n}`));
	}

	async searchIssues(q: IssueQuery): Promise<Issue[]> {
		const params = new URLSearchParams({ state: q.state ?? "open", per_page: "100" });
		if (q.labels?.length) params.set("labels", q.labels.join(","));
		const raw = await this.api<JsonIssue[]>("searchIssues", `${this.base}/issues?${params}`, { paginate: true });
		const needle = q.text?.toLowerCase();
		return raw
			.filter((i) => i.pull_request === undefined)
			.map((i) => this.toIssue(i))
			.filter((i) => needle === undefined || `${i.title}\n${i.body}`.toLowerCase().includes(needle));
	}

	async createIssue(i: { title: string; body: string; labels: string[] }): Promise<Issue> {
		await ensureLabels(this, i.labels);
		const raw = await this.api<JsonIssue>("createIssue", `${this.base}/issues`, { method: "POST", body: i });
		return this.toIssue(raw);
	}

	async updateIssueBody(n: number, body: string, expect: Version): Promise<WriteResult<Issue>> {
		const route = `${this.base}/issues/${n}`;
		const current = this.toIssue(await this.api<JsonIssue>("updateIssueBody", route));
		if (current.version !== expect) {
			return this.conflict("issue", n, expect, current.version, current);
		}
		const raw = await this.api<JsonIssue>("updateIssueBody", route, { method: "PATCH", body: { body } });
		return { status: "written", item: this.toIssue(raw), check: "best-effort" };
	}

	async closeIssue(n: number): Promise<void> {
		await this.api("closeIssue", `${this.base}/issues/${n}`, { method: "PATCH", body: { state: "closed" } });
	}

	async reopenIssue(n: number): Promise<void> {
		await this.api("reopenIssue", `${this.base}/issues/${n}`, { method: "PATCH", body: { state: "open" } });
	}

	async addLabels(n: number, labels: string[]): Promise<void> {
		await ensureLabels(this, labels);
		await this.api("addLabels", `${this.base}/issues/${n}/labels`, { method: "POST", body: { labels } });
	}

	async removeLabels(n: number, labels: string[]): Promise<void> {
		for (const label of labels) {
			try {
				await this.api("removeLabels", `${this.base}/issues/${n}/labels/${encodeURIComponent(label)}`, { method: "DELETE" });
			} catch (error) {
				// A label that is not on the issue is already removed.
				if (!(error instanceof ForgeError && error.code === "http" && error.status === 404)) throw error;
			}
		}
	}

	// --- label repository (internal) ---------------------------------------

	async listLabels(): Promise<string[]> {
		const raw = await this.api<JsonLabel[]>("listLabels", `${this.base}/labels?per_page=100`, { paginate: true });
		return raw.map((l) => l.name);
	}

	async createLabel(name: string): Promise<void> {
		await this.api("createLabel", `${this.base}/labels`, { method: "POST", body: { name } });
	}

	// --- comments ---------------------------------------------------------

	async listComments(n: number): Promise<Comment[]> {
		const raw = await this.api<JsonComment[]>("listComments", `${this.base}/issues/${n}/comments?per_page=100`, { paginate: true });
		return raw.map(toComment);
	}

	async listReactions(commentId: string): Promise<Reaction[]> {
		const raw = await this.api<JsonReaction[]>("listReactions", `${this.base}/issues/comments/${encodeURIComponent(commentId)}/reactions?per_page=100`, { paginate: true });
		return raw.map((r) => ({ content: r.content, author: r.user?.login ?? "", createdAt: r.created_at }));
	}

	async createComment(n: number, body: string): Promise<Comment> {
		return toComment(await this.api<JsonComment>("createComment", `${this.base}/issues/${n}/comments`, { method: "POST", body: { body } }));
	}

	/**
	 * Refuses unless the stored comment is a marked comment of the current login.
	 * Last write wins: GitHub offers no check for comments, so `expect` is not compared.
	 */
	async updateComment(id: string, body: string, _expect: Version): Promise<WriteResult<Comment>> {
		const route = `${this.base}/issues/comments/${encodeURIComponent(id)}`;
		await assertOwnMarkedComment(this, toComment(await this.api<JsonComment>("updateComment", route)));
		const raw = await this.api<JsonComment>("updateComment", route, { method: "PATCH", body: { body } });
		return { status: "written", item: toComment(raw), check: "best-effort" };
	}

	// --- pull requests ----------------------------------------------------

	async findOpenPullRequest(head: string): Promise<PullRequest | null> {
		const [first] = await this.listPullRequests({ state: "open", head });
		return first ?? null;
	}

	async getPullRequest(n: number): Promise<PullRequest> {
		return this.toPull(await this.api<JsonPull>("getPullRequest", `${this.base}/pulls/${n}`));
	}

	async listPullRequests(q: { state: "open" | "closed" | "all"; head?: string }): Promise<PullRequest[]> {
		const params = new URLSearchParams({ state: q.state, per_page: "100" });
		if (q.head !== undefined) params.set("head", q.head.includes(":") ? q.head : `${this.owner}:${q.head}`);
		const raw = await this.api<JsonPull[]>("listPullRequests", `${this.base}/pulls?${params}`, { paginate: true });
		return raw.map((p) => this.toPull(p));
	}

	async getPullRequestFiles(pr: number): Promise<string[]> {
		const raw = await this.api<{ filename: string }[]>("getPullRequestFiles", `${this.base}/pulls/${pr}/files?per_page=100`, { paginate: true });
		return raw.map((f) => f.filename);
	}

	async listReviews(pr: number): Promise<Review[]> {
		const raw = await this.api<JsonReview[]>("listReviews", `${this.base}/pulls/${pr}/reviews?per_page=100`, { paginate: true });
		return raw.filter((r) => r.state !== PENDING).map((r) => ({
			id: String(r.id),
			author: r.user?.login ?? "",
			state: toReviewState(r.state),
			body: r.body ?? "",
			// `submitted_at` stays on a body edit, so a body hash makes the value move with the text.
			updatedAt: `${r.submitted_at ?? ""}#${bodyDigest(r.body ?? "")}`,
		}));
	}

	async createPullRequest(p: { head: string; base: string; title: string; body: string; draft?: boolean }): Promise<PullRequest> {
		const post = (body: Record<string, unknown>) => this.api<JsonPull>("createPullRequest", `${this.base}/pulls`, { method: "POST", body });
		if (p.draft !== true) return this.toPull(await post({ head: p.head, base: p.base, title: p.title, body: p.body }));
		try {
			return this.toPull(await post({ ...p, draft: true }));
		} catch (error) {
			if (!isDraftRejection(error)) throw error;
			// No native drafts here: a `WIP: ` title marks the draft instead.
			return this.toPull(await post({ head: p.head, base: p.base, title: WIP_PREFIX + p.title, body: p.body }));
		}
	}

	async markReady(n: number): Promise<PullRequest> {
		const route = `${this.base}/pulls/${n}`;
		const raw = await this.api<JsonPull>("markReady", route);
		if (raw.draft === true) {
			if (!raw.node_id) throw fail("http", "markReady", "markReady: the pull request has no node id");
			await this.api("markReady", "graphql", { method: "POST", body: { query: MARK_READY, variables: { id: raw.node_id } } });
		}
		// The title write works from a read taken right before it (best-effort version check, like every GitHub pull request write).
		const current = raw.draft === true ? await this.api<JsonPull>("markReady", route) : raw;
		if (isWipTitle(current.title)) {
			return this.toPull(await this.api<JsonPull>("markReady", route, { method: "PATCH", body: { title: stripWip(current.title) } }));
		}
		return this.toPull(current);
	}

	async requestReviewers(n: number, logins: string[]): Promise<void> {
		if (logins.length === 0) return;
		await this.api("requestReviewers", `${this.base}/pulls/${n}/requested_reviewers`, { method: "POST", body: { reviewers: logins } });
	}

	async closePullRequest(n: number): Promise<void> {
		const route = `${this.base}/pulls/${n}`;
		const current = await this.api<JsonPull>("closePullRequest", route);
		if (current.state === "closed") return;
		await this.api("closePullRequest", route, { method: "PATCH", body: { state: "closed" } });
	}

	async updatePullRequest(n: number, p: { title?: string; body?: string }, expect: Version): Promise<WriteResult<PullRequest>> {
		const route = `${this.base}/pulls/${n}`;
		const current = this.toPull(await this.api<JsonPull>("updatePullRequest", route));
		if (current.version !== expect) {
			return this.conflict("pull", n, expect, current.version, { title: current.title, body: current.body, labels: [], state: current.state });
		}
		const patch = p.title !== undefined && current.draft && isWipTitle(current.title) && !isWipTitle(p.title) ? { ...p, title: WIP_PREFIX + p.title } : p;
		const raw = await this.api<JsonPull>("updatePullRequest", route, { method: "PATCH", body: patch });
		return { status: "written", item: this.toPull(raw), check: "best-effort" };
	}

	async listReviewComments(pr: number): Promise<ReviewComment[]> {
		const raw = await this.api<JsonReviewComment[]>("listReviewComments", `${this.base}/pulls/${pr}/comments?per_page=100`, { paginate: true });
		return raw.map((c) => ({
			id: String(c.id),
			path: c.path,
			// A file-level comment has neither line: 0 means no line.
			line: c.line ?? c.original_line ?? 0,
			body: c.body,
			author: c.user?.login ?? "",
			updatedAt: c.updated_at,
		}));
	}

	async createReviewComment(pr: number, c: { path: string; line: number; body: string }): Promise<void> {
		const pull = await this.api<JsonPull>("createReviewComment", `${this.base}/pulls/${pr}`);
		await this.api("createReviewComment", `${this.base}/pulls/${pr}/comments`, {
			method: "POST",
			body: { body: c.body, path: c.path, line: c.line, side: "RIGHT", commit_id: pull.head.sha },
		});
	}

	// --- checks -----------------------------------------------------------

	async getChecks(ref: string): Promise<CheckSummary> {
		const sha = encodeURIComponent(ref);
		const paged: ApiCall = { paginate: true, pages: true };
		const [runPages, statusPages] = await Promise.all([
			this.api<{ check_runs: JsonCheckRun[] }[]>("getChecks", `${this.base}/commits/${sha}/check-runs?per_page=100`, paged),
			this.api<{ statuses: JsonStatus[] }[]>("getChecks", `${this.base}/commits/${sha}/status?per_page=100`, paged),
		]);
		const checks: Check[] = [
			...runPages.flatMap((page) => page.check_runs.map((r) => withUrl({ name: r.name, state: runState(r) }, r.details_url))),
			...statusPages.flatMap((page) => page.statuses.map((s) => withUrl({ name: s.context, state: toCheckState(s.state) }, s.target_url))),
		];
		return { state: overallState(checks), checks };
	}

	// --- mapping ----------------------------------------------------------

	private toIssue(raw: JsonIssue): Issue {
		const body = raw.body ?? "";
		const issue: Issue = {
			number: raw.number,
			title: raw.title,
			body,
			labels: raw.labels.map((l) => l.name),
			state: raw.state,
			author: raw.user?.login ?? "",
			updatedAt: raw.updated_at,
			version: bodyVersion(raw.updated_at, body, "gh"),
			...(raw.html_url ? { url: raw.html_url } : {}),
		};
		this.snapshots.remember("issue", issue.number, issue.version, issue);
		return issue;
	}

	private toPull(raw: JsonPull): PullRequest {
		const body = raw.body ?? "";
		const pull: PullRequest = {
			number: raw.number,
			state: raw.state,
			merged: raw.merged ?? raw.merged_at !== null,
			head: raw.head.ref,
			base: raw.base.ref,
			title: raw.title,
			body,
			author: raw.user?.login ?? "",
			draft: raw.draft === true || isWipTitle(raw.title),
			version: bodyVersion(raw.updated_at, body, "gh"),
		};
		if (raw.merged_at) pull.mergedAt = raw.merged_at;
		this.snapshots.remember("pull", pull.number, pull.version, { title: pull.title, body, labels: [], state: pull.state });
		return pull;
	}

	private conflict(
		kind: SnapshotKind,
		n: number,
		expected: Version,
		current: Version,
		now: ComparableIssue,
	): { status: "conflict"; current: Version; changed: string[] } {
		const before = this.snapshots.recall(kind, n, expected);
		const changed = before ? changedFields(before, now) : [];
		// A version mismatch with equal compared fields still means the item moved on.
		return { status: "conflict", current, changed: changed.length > 0 ? changed : ["body"] };
	}

	// --- transport --------------------------------------------------------

	/** `gh auth status`, once per adapter after it has succeeded. */
	private async ensureAuth(operation: string): Promise<void> {
		if (this.authenticated) return;
		const res = await this.run(["auth", "status", ...this.hostArgs]);
		if (res.spawnError !== undefined) throw fail("unreachable", operation, `cannot run gh: ${res.spawnError}`);
		if (res.code !== 0) {
			const detail = res.stderr.trim() || res.stdout.trim();
			if (looksLikeNetworkError(detail)) throw fail("unreachable", operation, `${operation}: GitHub is unreachable: ${detail}`);
			throw fail("auth", operation, `${operation}: not authenticated with gh: ${detail}`);
		}
		this.authenticated = true;
	}

	private async api<T = unknown>(operation: string, route: string, call: ApiCall = {}): Promise<T> {
		await this.ensureAuth(operation);
		const method = call.method ?? "GET";
		const args = ["api", route, "--method", method, ...this.hostArgs];
		if (call.paginate) args.push("--paginate", "--slurp");
		const input = call.body === undefined ? undefined : JSON.stringify(call.body);
		if (input !== undefined) args.push("--input", "-");

		const res = await this.run(args, input);
		if (res.spawnError !== undefined) throw fail("unreachable", operation, `${operation}: cannot run gh: ${res.spawnError}`);
		if (res.code !== 0) throw this.failedCall(operation, res);
		return parseResponse<T>(operation, res.stdout, call.paginate === true, call.pages === true);
	}

	/** Only transport failures are `unreachable`; anything else gh reports is `http` so a cache does not go read-only for it. */
	private failedCall(operation: string, res: ExecResult): ForgeError {
		const detail = res.stderr.trim() || res.stdout.trim();
		const status = Number(HTTP_STATUS.exec(detail)?.[1]);
		if (!status) {
			if (looksLikeNetworkError(detail)) return fail("unreachable", operation, `${operation}: GitHub is unreachable: ${detail}`);
			return fail("http", operation, `${operation}: gh failed: ${detail}`);
		}
		if (isAuthStatus(status) && !RATE_LIMIT.test(detail)) {
			return fail("auth", operation, `${operation}: GitHub rejected the credentials: ${detail}`, status);
		}
		return fail("http", operation, `${operation}: ${detail}`, status);
	}

	private run(args: string[], input?: string): Promise<ExecResult> {
		return this.exec(this.ghPath, args, input, this.tokenEnv);
	}
}

function fail(code: ForgeErrorCode, operation: string, message: string, status?: number): ForgeError {
	return new ForgeError({ code, operation, message, status });
}

function isDraftRejection(error: unknown): boolean {
	return error instanceof ForgeError && error.code === "http" && error.status === 422 && DRAFT_REJECTED.test(error.message);
}

function looksLikeNetworkError(detail: string): boolean {
	return /error connecting|dial tcp|timeout|timed out|no such host|connection refused|network/i.test(detail);
}

function parseResponse<T>(operation: string, stdout: string, paged: boolean, rawPages: boolean): T {
	if (stdout.trim() === "") return undefined as T;
	let value: unknown;
	try {
		value = JSON.parse(stdout);
	} catch {
		throw fail("http", operation, `${operation}: gh returned invalid JSON`);
	}
	// `--paginate --slurp` yields an array of pages.
	return (paged && !rawPages ? (value as unknown[]).flat() : value) as T;
}

function toComment(raw: JsonComment): Comment {
	const body = raw.body ?? "";
	return {
		id: String(raw.id),
		author: raw.user?.login ?? "",
		body,
		createdAt: raw.created_at,
		updatedAt: raw.updated_at,
		version: bodyVersion(raw.updated_at, body, "gh"),
	};
}

function withUrl(check: Check, url: string | null): Check {
	return url ? { ...check, url } : check;
}

function runState(run: JsonCheckRun): CheckState {
	if (run.status !== "completed") return "pending";
	switch (run.conclusion) {
		case "success":
		case "neutral":
		case "skipped":
			return "success";
		default:
			return "failure";
	}
}
