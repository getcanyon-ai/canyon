import type { AppStatus, Latest, Need } from "../api";

// The app's one status (contracts/routes.md, *The app's status*): declarations alone on the red head, so the tests compile
// and fail on what they assert.
export interface StatusOf { status: AppStatus; needs?: Need[]; stage?: Latest["stage"] }
export const statusLabel = (_: StatusOf): string => "";
export const statusRed = (_: AppStatus) => false;
export function StatusPill(_: StatusOf & { label?: string }) { return null; }
