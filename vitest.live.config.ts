import { defineConfig } from "vitest/config";

// Live tests against a real forge; opt-in, never part of the default suite.
export default defineConfig({
	test: { include: ["tests/**/*.live.ts"], testTimeout: 300_000, hookTimeout: 120_000, fileParallelism: false },
});
