// Alert blocks of a status note: a GitHub alert when the adapter renders them, a plain block quote otherwise.

export type AlertKind = "note" | "warning";

const quote = (text: string): string => text.split("\n").map((l) => (l === "" ? ">" : `> ${l}`)).join("\n");

/** `> [!NOTE]` form when `alerts` is true, else `> **Note:**` with the same text. */
export function renderAlert(kind: AlertKind, text: string, alerts: boolean): string {
	const head = alerts ? `> [!${kind.toUpperCase()}]` : `> **${kind === "note" ? "Note" : "Warning"}:**`;
	return `${head}\n${quote(text)}`;
}
