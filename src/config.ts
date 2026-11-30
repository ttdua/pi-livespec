// Project and user config files. Unknown keys and invalid values become
// warnings, never errors. `detectForge` keeps its own reader.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { ADAPTER_NAMES, type AdapterName } from "./interaction/approver.ts";

export type Channel = "auto" | "notify" | "pinned";
export const DEFAULT_CHANNEL: Channel = "auto";
const CHANNELS: readonly string[] = ["auto", "notify", "pinned"];
const FORGES: readonly string[] = ["github", "gitea"];

export interface ProjectConfig {
	forge?: "github" | "gitea";
	host?: string;
	githubHosts: string[];
	giteaUrl?: string;
	integrationBranch?: string;
	testCommand?: string;
	agentSkillsChannelSet: boolean;
	interaction?: InteractionConfig;
	verify?: VerifyConfig;
	ledger: LedgerConfig;
	ship: ShipConfig;
}

export interface ShipConfig {
	/** Logins requested as reviewers when `change_ship` makes the pull request ready. */
	reviewers: string[];
}

export interface LedgerConfig {
	/** Keep the change ledger after `change_close`; `false` deletes it locally and on origin. */
	retain: boolean;
}

export interface VerifyConfig {
	setup?: string;
	timeoutS: number;
}

export interface InteractionConfig {
	adapter?: AdapterName[];
	/** Minutes a 👍 or 👎 must age before a poll counts it; unset uses the next layer, then the default. */
	gateQuietMinutes?: number;
}

export interface UserConfig {
	agentSkills: { channel: Channel };
	interaction?: InteractionConfig;
	lanes: number;
	packetBudgetTokens: number;
	isolation: { excludePackages: string[] };
}

export interface LoadedConfig {
	project: ProjectConfig | null;
	user: UserConfig;
	warnings: string[];
}

const PROJECT_KEYS = ["forge", "host", "githubHosts", "giteaUrl", "integrationBranch", "agentSkills", "interaction", "verify", "testCommand", "ledger", "ship"];
const VERIFY_KEYS = ["setup", "timeout"];
const LEDGER_KEYS = ["retain"];
const SHIP_KEYS = ["reviewers"];
export const DEFAULT_LEDGER_RETAIN = true;
export const DEFAULT_VERIFY_TIMEOUT_S = 600;
export const DEFAULT_LANES = 3;
export const DEFAULT_PACKET_BUDGET_TOKENS = 24000;
export const DEFAULT_GATE_QUIET_MINUTES = 2;
const USER_KEYS = ["agentSkills", "interaction", "lanes", "packetBudgetTokens", "isolation"];
const DEFAULT_CHAIN: readonly AdapterName[] = ["in-session"];
const ADAPTERS: readonly string[] = ADAPTER_NAMES;

type Doc = Record<string, unknown>;

interface ReadResult {
	exists: boolean;
	doc: Doc;
}

async function readDoc(file: string, warnings: string[]): Promise<ReadResult> {
	let text: string;
	try {
		text = await readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, doc: {} };
		warnings.push(`${file}: cannot read (${(error as Error).message}); using defaults`);
		return { exists: true, doc: {} };
	}
	let value: unknown;
	try {
		value = parse(text);
	} catch (error) {
		warnings.push(`${file}: invalid YAML (${(error as Error).message.split("\n")[0]}); using defaults`);
		return { exists: true, doc: {} };
	}
	if (value === null || value === undefined) return { exists: true, doc: {} };
	if (typeof value !== "object" || Array.isArray(value)) {
		warnings.push(`${file}: expected a mapping at the top level; using defaults`);
		return { exists: true, doc: {} };
	}
	return { exists: true, doc: value as Doc };
}

/** Formats an untrusted YAML value for a warning without calling its methods. */
function describeValue(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return `${value}`;
	if (Array.isArray(value)) return "a list";
	if (value !== null && typeof value === "object") return "a mapping";
	return "null";
}

function warnUnknownKeys(file: string, doc: Doc, known: string[], warnings: string[]): void {
	for (const key of Object.keys(doc)) {
		if (!known.includes(key)) warnings.push(`${file}: unknown key "${key}"`);
	}
}

function optionalString(file: string, doc: Doc, key: string, warnings: string[]): string | undefined {
	const value = doc[key];
	if (value === undefined) return undefined;
	if (typeof value === "string") return value;
	warnings.push(`${file}: "${key}" must be a string; ignored`);
	return undefined;
}

function stringList(file: string, doc: Doc, key: string, warnings: string[]): string[] {
	const value = doc[key];
	if (value === undefined) return [];
	if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value as string[];
	warnings.push(`${file}: "${key}" must be a list of strings; ignored`);
	return [];
}

/** The `agentSkills.channel` entry: whether it is set, and its value when valid. */
function readChannel(file: string, doc: Doc, warnings: string[]): { set: boolean; channel?: Channel } {
	const section = doc.agentSkills;
	if (section === undefined) return { set: false };
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "agentSkills" must be a mapping; ignored`);
		return { set: false };
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (key !== "channel") warnings.push(`${file}: unknown key "agentSkills.${key}"`);
	}
	if (entry.channel === undefined) return { set: false };
	if (typeof entry.channel === "string" && CHANNELS.includes(entry.channel)) {
		return { set: true, channel: entry.channel as Channel };
	}
	warnings.push(
		`${file}: invalid agentSkills.channel "${describeValue(entry.channel)}" (expected auto, notify or pinned); using ${DEFAULT_CHANNEL}`,
	);
	return { set: true };
}

const INTERACTION_KEYS = ["adapter", "gateQuietMinutes"];

/**
 * The `interaction` section: `adapter` must be a list of adapter names (unknown names are dropped), and
 * `gateQuietMinutes` a non-negative integer. Undefined when neither is set validly.
 */
function readInteraction(file: string, doc: Doc, warnings: string[]): InteractionConfig | undefined {
	const section = doc.interaction;
	if (section === undefined) return undefined;
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "interaction" must be a mapping; ignored`);
		return undefined;
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (!INTERACTION_KEYS.includes(key)) warnings.push(`${file}: unknown key "interaction.${key}"`);
	}
	const out: InteractionConfig = {};
	const adapter = readAdapterList(file, entry, warnings);
	if (adapter !== undefined) out.adapter = adapter;
	const quiet = readQuietMinutes(file, entry, warnings);
	if (quiet !== undefined) out.gateQuietMinutes = quiet;
	return Object.keys(out).length === 0 ? undefined : out;
}

/** `interaction.gateQuietMinutes`: a non-negative integer; any other value warns and is left unset (the default applies). */
function readQuietMinutes(file: string, entry: Doc, warnings: string[]): number | undefined {
	const value = entry.gateQuietMinutes;
	if (value === undefined) return undefined;
	if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
	warnings.push(`${file}: invalid interaction.gateQuietMinutes "${describeValue(value)}" (expected a non-negative integer of minutes); using ${DEFAULT_GATE_QUIET_MINUTES}`);
	return undefined;
}

function readAdapterList(file: string, entry: Doc, warnings: string[]): AdapterName[] | undefined {
	if (entry.adapter === undefined) return undefined;
	if (!Array.isArray(entry.adapter)) {
		warnings.push(`${file}: "interaction.adapter" must be a list of adapter names (in-session, forge); ignored`);
		return undefined;
	}
	const adapter: AdapterName[] = [];
	for (const name of entry.adapter as unknown[]) {
		if (typeof name === "string" && ADAPTERS.includes(name)) adapter.push(name as AdapterName);
		else warnings.push(`${file}: unknown adapter "${describeValue(name)}" in interaction.adapter (expected in-session or forge); dropped`);
	}
	return adapter;
}

/** The `verify` section: `setup` is a shell command, `timeout` a positive integer of seconds (default 600). */
function readVerify(file: string, doc: Doc, warnings: string[]): VerifyConfig | undefined {
	const section = doc.verify;
	if (section === undefined) return undefined;
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "verify" must be a mapping; ignored`);
		return undefined;
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (!VERIFY_KEYS.includes(key)) warnings.push(`${file}: unknown key "verify.${key}"`);
	}
	const verify: VerifyConfig = { timeoutS: DEFAULT_VERIFY_TIMEOUT_S };
	if (typeof entry.setup === "string") verify.setup = entry.setup;
	else if (entry.setup !== undefined) warnings.push(`${file}: "verify.setup" must be a string; ignored`);
	const timeout = entry.timeout;
	if (typeof timeout === "number" && Number.isInteger(timeout) && timeout > 0) verify.timeoutS = timeout;
	else if (timeout !== undefined) {
		warnings.push(
			`${file}: invalid verify.timeout "${describeValue(timeout)}" (expected a positive integer of seconds); using ${DEFAULT_VERIFY_TIMEOUT_S}`,
		);
	}
	return verify;
}

/** The `ledger` section: `retain` must be a boolean (default true); any other value warns and uses the default. */
function readLedger(file: string, doc: Doc, warnings: string[]): LedgerConfig {
	const section = doc.ledger;
	if (section === undefined) return { retain: DEFAULT_LEDGER_RETAIN };
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "ledger" must be a mapping; ignored`);
		return { retain: DEFAULT_LEDGER_RETAIN };
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (!LEDGER_KEYS.includes(key)) warnings.push(`${file}: unknown key "ledger.${key}"`);
	}
	if (entry.retain === undefined) return { retain: DEFAULT_LEDGER_RETAIN };
	if (typeof entry.retain === "boolean") return { retain: entry.retain };
	warnings.push(`${file}: invalid ledger.retain "${describeValue(entry.retain)}" (expected true or false); using ${DEFAULT_LEDGER_RETAIN}`);
	return { retain: DEFAULT_LEDGER_RETAIN };
}

/** The `ship` section: `reviewers` must be a list of strings (default empty); any other value warns and is ignored. */
function readShip(file: string, doc: Doc, warnings: string[]): ShipConfig {
	const section = doc.ship;
	if (section === undefined) return { reviewers: [] };
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "ship" must be a mapping; ignored`);
		return { reviewers: [] };
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (!SHIP_KEYS.includes(key)) warnings.push(`${file}: unknown key "ship.${key}"`);
	}
	const { reviewers } = entry;
	if (reviewers === undefined) return { reviewers: [] };
	if (Array.isArray(reviewers) && reviewers.every((v) => typeof v === "string")) return { reviewers: reviewers as string[] };
	warnings.push(`${file}: "ship.reviewers" must be a list of strings; ignored`);
	return { reviewers: [] };
}

function buildProject(file: string, doc: Doc, warnings: string[]): ProjectConfig {
	warnUnknownKeys(file, doc, PROJECT_KEYS, warnings);
	const project: ProjectConfig = { githubHosts: stringList(file, doc, "githubHosts", warnings), agentSkillsChannelSet: false, ledger: { retain: DEFAULT_LEDGER_RETAIN }, ship: { reviewers: [] } };
	if (typeof doc.forge === "string" && FORGES.includes(doc.forge)) project.forge = doc.forge as "github" | "gitea";
	else if (doc.forge !== undefined) warnings.push(`${file}: invalid forge "${describeValue(doc.forge)}" (expected github or gitea); ignored`);
	const host = optionalString(file, doc, "host", warnings);
	if (host !== undefined) project.host = host;
	const giteaUrl = optionalString(file, doc, "giteaUrl", warnings);
	if (giteaUrl !== undefined) project.giteaUrl = giteaUrl;
	const branch = optionalString(file, doc, "integrationBranch", warnings);
	if (branch !== undefined) project.integrationBranch = branch;
	const testCommand = optionalString(file, doc, "testCommand", warnings);
	if (testCommand !== undefined) project.testCommand = testCommand;
	project.agentSkillsChannelSet = readChannel(file, doc, warnings).set;
	const interaction = readInteraction(file, doc, warnings);
	if (interaction !== undefined) project.interaction = interaction;
	const verify = readVerify(file, doc, warnings);
	if (verify !== undefined) project.verify = verify;
	project.ledger = readLedger(file, doc, warnings);
	project.ship = readShip(file, doc, warnings);
	return project;
}

/** A positive integer setting: any other value warns and yields `fallback`. */
function positiveInt(file: string, doc: Doc, key: string, fallback: number, warnings: string[]): number {
	const value = doc[key];
	if (value === undefined) return fallback;
	if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
	warnings.push(`${file}: invalid ${key} "${describeValue(value)}" (expected a positive integer); using ${fallback}`);
	return fallback;
}

/** A blank package source names nothing to exclude: it warns once and is dropped. */
function withoutBlanks(file: string, list: string[], warnings: string[]): string[] {
	const kept = list.filter((v) => v.trim() !== "");
	if (kept.length < list.length) warnings.push(`${file}: "isolation.excludePackages" has ${list.length - kept.length} blank entr${list.length - kept.length === 1 ? "y" : "ies"}; ignored`);
	return kept;
}

/** The `isolation` section: `excludePackages` is a list of package sources; any other value is ignored. */
function readIsolation(file: string, doc: Doc, warnings: string[]): string[] {
	const section = doc.isolation;
	if (section === undefined) return [];
	if (section === null || typeof section !== "object" || Array.isArray(section)) {
		warnings.push(`${file}: "isolation" must be a mapping; ignored`);
		return [];
	}
	const entry = section as Doc;
	for (const key of Object.keys(entry)) {
		if (key !== "excludePackages") warnings.push(`${file}: unknown key "isolation.${key}"`);
	}
	const list = entry.excludePackages;
	if (list === undefined) return [];
	if (Array.isArray(list) && list.every((v) => typeof v === "string")) return withoutBlanks(file, list as string[], warnings);
	warnings.push(`${file}: "isolation.excludePackages" must be a list of strings; ignored`);
	return [];
}

function buildUser(file: string, doc: Doc, warnings: string[]): UserConfig {
	warnUnknownKeys(file, doc, USER_KEYS, warnings);
	const user: UserConfig = {
		agentSkills: { channel: readChannel(file, doc, warnings).channel ?? DEFAULT_CHANNEL },
		lanes: positiveInt(file, doc, "lanes", DEFAULT_LANES, warnings),
		packetBudgetTokens: positiveInt(file, doc, "packetBudgetTokens", DEFAULT_PACKET_BUDGET_TOKENS, warnings),
		isolation: { excludePackages: readIsolation(file, doc, warnings) },
	};
	const interaction = readInteraction(file, doc, warnings);
	if (interaction !== undefined) user.interaction = interaction;
	return user;
}

/** Reads `<root>/.pi/livespec/config.yaml` and `<home>/.pi/agent/livespec/config.yaml`. `project === null` means not initialized. */
export async function loadConfig(root: string, home: string): Promise<LoadedConfig> {
	const warnings: string[] = [];
	const projectPath = join(root, ".pi", "livespec", "config.yaml");
	const userPath = join(home, ".pi", "agent", "livespec", "config.yaml");
	const projectFile = await readDoc(projectPath, warnings);
	const userFile = await readDoc(userPath, warnings);
	return {
		project: projectFile.exists ? buildProject(projectPath, projectFile.doc, warnings) : null,
		user: buildUser(userPath, userFile.doc, warnings),
		warnings,
	};
}

/** The gate quiet period in minutes: project, then user config, then the default 2. */
export function gateQuietMinutes(config: LoadedConfig): number {
	return config.project?.interaction?.gateQuietMinutes ?? config.user.interaction?.gateQuietMinutes ?? DEFAULT_GATE_QUIET_MINUTES;
}

export type ChainSource = "project" | "user" | "default";

/**
 * The ordered adapter chain: the first non-empty list of project, then user.
 * An empty list (written empty, or empty after unknown names were dropped on
 * load) counts as unset. When neither layer has a non-empty list, the chain is
 * `[in-session]` with source `default`.
 */
export function adapterChain(config: LoadedConfig): { chain: AdapterName[]; source: ChainSource } {
	const projectList = config.project?.interaction?.adapter ?? [];
	if (projectList.length > 0) return { chain: [...projectList], source: "project" };
	const userList = config.user.interaction?.adapter ?? [];
	if (userList.length > 0) return { chain: [...userList], source: "user" };
	return { chain: [...DEFAULT_CHAIN], source: "default" };
}
