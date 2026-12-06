import type { AppStatus, Latest, Need } from "../api";
import { STATUS as W } from "../strings";
import { Icon, type IconName } from "./Icon";

// The app's one status (contracts/routes.md, *The app's status*; the big-moves design, A): a chip of an icon, a colour and
// D5's label, never filled, the same on the fleet's row and the app's header. A state this dashboard doesn't know reads
// Couldn't check, grey, never green. On its way is info, never the accent, which is only what you can act on.
type Look = { icon: IconName; tone: "critical" | "amber" | "ok" | "info" | "neutral" };
const LOOK: Record<string, Look> = {
  held: { icon: "blocked", tone: "critical" }, down: { icon: "blocked", tone: "critical" }, refused: { icon: "blocked", tone: "critical" },
  blocked: { icon: "blocked", tone: "critical" }, didnt_deploy: { icon: "blocked", tone: "critical" },
  waiting: { icon: "waiting", tone: "amber" }, preview_trouble: { icon: "alert", tone: "amber" },
  live: { icon: "live", tone: "ok" },
  working: { icon: "working", tone: "info" }, approved: { icon: "alert", tone: "info" }, in_preview: { icon: "live", tone: "info" },
  platform_pending: { icon: "waiting", tone: "info" },
  unchecked_env: { icon: "never", tone: "neutral" }, checked: { icon: "passed", tone: "neutral" }, never_reviewed: { icon: "never", tone: "neutral" },
  empty: { icon: "never", tone: "neutral" },
};
const UNKNOWN: Look = { icon: "never", tone: "neutral" };
const INK: Record<Look["tone"], string> = {
  critical: "border-critical text-critical", amber: "border-amber text-amber", ok: "border-ok text-ok", info: "border-info text-info", neutral: "border-border-strong text-neutral",
};

// What the label reads beside the state: the first need's (down's state, preview's kind), and the stage working names.
export interface StatusOf { status: AppStatus; needs?: Need[]; stage?: Latest["stage"] }

export function statusLabel({ status, needs = [], stage }: StatusOf): string {
  const first = needs.find((need) => (status.env === null || need.env === status.env) && ["down", "refused", "refused_code"].includes(need.kind));
  switch (status.state) {
    case "held": return W.held;
    case "down": return first?.state === "restarting" ? W.restarting : W.down;
    case "refused": return W.refused;
    case "blocked": return W.blocked;
    case "waiting": return W.waiting;
    case "didnt_deploy": return W.didnt_deploy;
    case "preview_trouble": return first === undefined || first.kind !== "down" ? W.previewRefused : first.state === "restarting" ? W.previewRestarting : W.previewDown;
    case "unchecked_env": return W.unchecked_env;
    case "live": return W.live;
    case "working": return stage === "building" ? W.building : stage === "reviewing" ? W.reviewing : W.awaitingReview;
    case "approved": return W.approved;
    case "in_preview": return W.in_preview;
    case "platform_pending": return W.platform_pending;
    case "checked": return W.checked;
    case "never_reviewed": return W.never_reviewed;
    case "empty": return W.empty;
  }
  return W.unchecked_env; // a state this dashboard doesn't know: never green
}

// Red, the states the people using the app hit or a version stuck: the line under the name is grey beside it (red once).
export const statusRed = (status: AppStatus) => (LOOK[status.state] ?? UNKNOWN).tone === "critical";

// The pill's look on its own, for a word that is no app's status: a finding's Warning (the second pass, 2026-12-02).
// One line, never wider than where it stands: words that don't fit end in an ellipsis (#453), whole where it is read.
export function Pill({ icon, tone, children }: Look & { children: string }) {
  return (
    <span className={`inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-full border pr-2.5 pl-2 text-sm font-medium whitespace-nowrap ${INK[tone]}`}>
      <Icon name={icon} size={14} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

export function StatusPill({ label, ...of }: StatusOf & { label?: string }) {
  return <Pill {...(LOOK[of.status.state] ?? UNKNOWN)}>{label ?? statusLabel(of)}</Pill>;
}
