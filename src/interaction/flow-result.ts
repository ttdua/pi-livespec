// Result types shared by the in-session flows and the dialog.

import type { Answered } from "./approver.ts";

/** Returned when the human cancels any dialog; the request turns into `dismissed`. */
export const CANCELLED = Symbol("cancelled");
export type Cancelled = typeof CANCELLED;

/** The answer fields a flow decides; `by`, `at` and `adapter` are added by the adapter. */
export type Verdict = Omit<Answered, "status" | "by" | "at" | "adapter">;

/** Returned when the human picks "Answer on the forge" on a prose gate: the ask ends `pending` and the forge is read at once. */
export const ON_FORGE = Symbol("on-forge");
export type OnForge = typeof ON_FORGE;

/** Returned when the human cancels a prose gate: the ask ends `pending` and the forge is not read. */
export const LEFT_PENDING = Symbol("left-pending");
export type LeftPending = typeof LEFT_PENDING;
