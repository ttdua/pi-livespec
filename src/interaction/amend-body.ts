// What an amendment does to the plan (design D9a, D2), pure: the `unit-plan` entry data it appends (an edit or
// add holds the replacement with `amends`, a drop holds `dropped: true`), and the units the plan has afterwards.

import type { Unit } from "../core/change.ts";
import { UNIT_HEADING, unitFromBlock } from "../core/unit-parse.ts";
import type { UnitPlanData } from "../ledger/records.ts";
import type { AmendSnapshot } from "./approver.ts";

/** A unit status line: snapshots stored before the ledger held units end with one. */
const STATUS = /^- \[[ xX]\] (pending|done)\s*$/;

/** The snapshot's heading and field lines, without a stored status line. */
function snapshotLines(s: AmendSnapshot): string[] {
	const lines = s.lines ?? [];
	return lines.length > 0 && STATUS.test(lines[lines.length - 1]!) ? lines.slice(0, -1) : lines;
}

/** The `unit-plan` data of an edit or add snapshot; throws on a snapshot without a unit heading. */
function contractData(s: AmendSnapshot, request: string): UnitPlanData {
	const [heading, ...block] = snapshotLines(s);
	const m = UNIT_HEADING.exec(heading ?? "");
	if (!m || m[1] !== s.unit) throw new Error(`the amendment snapshot of ${s.unit} has no unit heading`);
	const unit = unitFromBlock(s.unit, (m[2] as string).trim(), block);
	return {
		unit: s.unit,
		title: unit.title,
		...(unit.difficulty === undefined ? {} : { difficulty: unit.difficulty }),
		...(unit.tags === undefined ? {} : { tags: unit.tags }),
		block,
		amends: request,
	};
}

/** The `unit-plan` entry data the approved amendment `request` appends. */
export function amendPlanData(s: AmendSnapshot, request: string, current: Unit | undefined): UnitPlanData {
	if (s.action !== "drop") return contractData(s, request);
	const block = (current?.block ?? []).slice(1);
	return { unit: s.unit, title: current?.title ?? s.unit, block, dropped: true, amends: request };
}

/** The units after the amendment: the edited unit replaced (keeping its done state), an added one appended, a dropped one removed. */
export function amendedUnits(units: Unit[], s: AmendSnapshot): Unit[] {
	if (s.action === "drop") return units.filter((u) => u.id !== s.unit);
	const data = contractData(s, "");
	const next = unitFromBlock(s.unit, data.title, data.block);
	const current = units.find((u) => u.id === s.unit);
	if (current === undefined) return [...units, next];
	next.done = current.done;
	return units.map((u) => (u.id === s.unit ? next : u));
}
