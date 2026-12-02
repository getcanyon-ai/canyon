import type { FleetPage } from "../api";

// The fleet's four sections of the app's sixteen states (contracts/routes.md, the fleet read's group=; the big-moves design, D2).
export const GROUPS = {
  needs_person: ["held", "down", "refused", "blocked", "waiting", "didnt_deploy", "preview_trouble", "unchecked_env"],
  in_progress: ["working", "approved", "in_preview", "platform_pending"],
  live: ["live"],
  not_deployed: ["checked", "never_reviewed", "empty"],
} as const;
export type Group = keyof typeof GROUPS;
export const GROUP_KEYS = Object.keys(GROUPS) as Group[];

// Declared, not yet drawn.
export function HealthBar(_: { page: FleetPage; query: string }) {
  return null;
}
