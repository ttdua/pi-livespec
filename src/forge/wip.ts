// Draft marker shared by the adapters: forges without a native draft state
// (Gitea, GitHub plans without drafts) mark a draft with a title prefix.

export const WIP_PREFIX = "WIP: ";

const WIP_TITLE = /^(wip:|\[wip\])\s*/i;

/** True when the title starts with `WIP:` or `[WIP]`, case-insensitive. */
export function isWipTitle(title: string): boolean {
	return WIP_TITLE.test(title);
}

/** The title without its WIP marker; a title with no marker is returned as is. */
export function stripWip(title: string): string {
	return title.replace(WIP_TITLE, "");
}
