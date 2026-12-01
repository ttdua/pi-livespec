// Fixed comment templates (forge-markers "Fixed comment templates"): one template per human comment kind, with
// named slots. A computed slot takes text built by code; a prose slot takes agent or human text only through
// `quoteAgentText`, so one escaping path exists. Pure.

import { neutralise } from "../interaction/briefing.ts";
import { escapeBlock } from "../ship/surface-escape.ts";

export type TemplateName = "gate" | "question" | "blocked" | "close-summary" | "initiative-summary" | "status";

type Template = { text: string; prose: readonly string[] };

const TEMPLATES: Record<TemplateName, Template> = {
	gate: { text: "{marker}\n{body}", prose: [] },
	question: { text: "## ❓ Question {id} ({class})\n\n{text}", prose: ["text"] },
	blocked: { text: "{body}", prose: [] },
	"close-summary": {
		text: "## ✅ Change closed\n\n**Shipped**\n\n{shipped}\n\n**Pull request:** {pr} (merged {mergedAt})\n\n**Specs updated:** {specs}\n\n**Follow-ups**\n\n{followUps}",
		prose: ["shipped", "followUps"],
	},
	"initiative-summary": { text: "## ✅ Initiative closed\n\n**Changes**\n\n{changes}\n\n**Follow-ups**\n\n{followUps}", prose: ["followUps"] },
	status: { text: "{note}", prose: [] },
};

const SLOT = /\{(\w+)\}/g;
const ZWSP = "\u200b";
// A line that could pass as a title, a settlement line, a fence or an item id.
const FORGEABLE = /^\s*(<!--\s*livespec:|##|Answered by|Dismissed by|Superseded:|`{3,}|~{3,}|[A-Z]+\d+\b)/;

/** Agent text as a block quote: neutralised by the existing rules, then no line can act as structure and none escapes the quote. */
export function quoteAgentText(text: string): string {
	const safe = escapeBlock(neutralise(text.replace(/\r\n?/g, "\n").trimEnd()));
	return safe
		.split("\n")
		.map((line) => (FORGEABLE.test(line) ? ZWSP + line : line))
		.map((line) => (line === "" ? ">" : `> ${line}`))
		.join("\n");
}

/** The template `name` with every slot filled; prose slots are quoted. Throws on an unknown or a missing slot. */
export function renderTemplate(name: TemplateName, slots: Record<string, string>): string {
	const template = TEMPLATES[name];
	const named = new Set([...template.text.matchAll(SLOT)].map((m) => m[1] ?? ""));
	for (const key of Object.keys(slots)) {
		if (!named.has(key)) throw new Error(`template ${name} has no slot ${key}`);
	}
	return template.text.replace(SLOT, (_, key: string) => {
		const value = slots[key];
		if (value === undefined) throw new Error(`template ${name} needs slot ${key}`);
		return template.prose.includes(key) ? quoteAgentText(value) : value;
	});
}
