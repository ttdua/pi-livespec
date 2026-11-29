// The pull request title and body (design D5): a thin wrapper that renders the change state through the surface renderer.

import type { ChangeState } from "../engine/state-types.ts";
import { renderPullRequest, surfaceInput } from "./pr-surface.ts";

export { closingReferences, neutralizeClosing } from "./surface-escape.ts";

export function pullRequestBody(state: ChangeState, review: string): { title: string; body: string } {
	return renderPullRequest({ ...surfaceInput(state), ...(review.trim() === "" ? {} : { review }) });
}
