// Where a prose gate comment lives: the change issue or its pull request (a pull request
// conversation is an issue thread, so both are read and written by number).

export type GateSurface = { kind: "issue" | "pull"; number: number };
