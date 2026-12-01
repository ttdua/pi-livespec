import { describe, expect, it } from "vitest";
import { renderAlert } from "../../src/forge/alerts.ts";
import { CachedForge } from "../../src/forge/cache.ts";
import { GiteaForge } from "../../src/forge/gitea.ts";
import { RedactingForge } from "../../src/forge/redact.ts";
import { MemoryWorld } from "./memory-forge.ts";

describe("renderAlert", () => {
	it("uses the GitHub alert form when the adapter renders alerts", () => {
		expect(renderAlert("note", "- a\n- b", true)).toBe("> [!NOTE]\n> - a\n> - b");
		expect(renderAlert("warning", "careful", true)).toBe("> [!WARNING]\n> careful");
	});

	it("falls back to a plain block quote with the same text", () => {
		const out = renderAlert("note", "- a\n- b", false);
		expect(out.startsWith("> **Note:**")).toBe(true);
		expect(out).not.toContain("[!");
		expect(out).toBe("> **Note:**\n> - a\n> - b");
		expect(renderAlert("warning", "careful", false).startsWith("> **Warning:**")).toBe(true);
	});
});

function giteaAt(version: string | "fail"): GiteaForge {
	const fetchFn = (async (url: string | URL | Request) => {
		const path = new URL(String(url)).pathname;
		if (path === "/api/v1/version") {
			return version === "fail" ? new Response("no", { status: 500 }) : new Response(JSON.stringify({ version }), { status: 200 });
		}
		return new Response(JSON.stringify({ login: "bot" }), { status: 200 });
	}) as typeof fetch;
	return new GiteaForge({ baseUrl: "http://gitea.test", owner: "o", repo: "r", fetch: fetchFn, env: { GITEA_TOKEN: "t" }, teaConfigPath: "/nonexistent" });
}

describe("supportsAlerts", () => {
	it("Gitea 1.21.5 is false", async () => {
		const forge = giteaAt("1.21.5");
		await forge.whoami();
		expect(forge.supportsAlerts()).toBe(false);
	});

	it("Gitea 1.22.0 is true", async () => {
		const forge = giteaAt("1.22.0");
		await forge.whoami();
		expect(forge.supportsAlerts()).toBe(true);
	});

	it("an unreadable version is false", async () => {
		const forge = giteaAt("fail");
		await forge.whoami();
		expect(forge.supportsAlerts()).toBe(false);
	});

	it("is false before the version was read", () => {
		expect(giteaAt("1.22.0").supportsAlerts()).toBe(false);
	});

	it("wrapper forges delegate", async () => {
		const inner = giteaAt("1.22.0");
		await inner.whoami();
		expect(new RedactingForge(inner, () => []).supportsAlerts()).toBe(true);
		const w = new MemoryWorld();
		expect(w.forge.supportsAlerts()).toBe(true);
		expect(new CachedForge(w.forge, { host: "h", owner: "o", repo: "r", cacheRoot: "/tmp/livespec-alerts-cache" }).supportsAlerts()).toBe(true);
	});
});
