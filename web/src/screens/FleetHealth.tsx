import type { FleetPage } from "../api";
import { FAST } from "../strings";
import { fleetHref, freshQuery } from "./query";

// The fleet's four sections of the app's sixteen states (contracts/routes.md, the fleet read's group=; the big-moves design, D2).
export const GROUPS = {
  needs_person: ["held", "down", "refused", "blocked", "waiting", "didnt_deploy", "preview_trouble", "unchecked_env"],
  in_progress: ["working", "approved", "in_preview", "platform_pending"],
  live: ["live"],
  not_deployed: ["checked", "never_reviewed", "empty"],
} as const;
export type Group = keyof typeof GROUPS;
export const GROUP_KEYS = Object.keys(GROUPS) as Group[];

const TONE: Record<Group, string> = { needs_person: "bg-critical", in_progress: "bg-info", live: "bg-ok", not_deployed: "bg-border-strong" };
const count = (n: number) => n.toLocaleString("en-US");
// The first group said as apps, "7 apps need a person" (#405): the bar counts apps, Needs you and the rail count needs.
const people = (n: number) => (n === 1 ? FAST.needsPerson : FAST.needsPeople.replace("<n>", count(n)));
export const groupCount = (status: Record<string, number> | undefined, group: Group) => GROUPS[group].reduce((n, state) => n + (status?.[state] ?? 0), 0);

// One segmented bar of the counts' apps by section (stats.status: the whole org's for an admin, the reader's team apps'
// otherwise), its legend the group= filter, a chosen one again its way off; an admin's secrets exposed in red beside it.
export function HealthBar({ page, query }: { page: FleetPage; query: string }) {
  const status = page.stats.status;
  const on = new URLSearchParams(query).get("group");
  const all = GROUP_KEYS.reduce((n, group) => n + groupCount(status, group), 0);
  const secrets = page.viewer.role === "admin" ? page.tiles.secrets_exposed ?? 0 : 0;
  const deploys = (page.stats.deploys_7d === 1 ? FAST.deploysOne : FAST.deploys.replace("<n>", count(page.stats.deploys_7d))).replace("<p>", count(page.stats.production_7d));
  const legend = "inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-md no-underline hover:bg-surface-2";
  return (
    <section aria-label={FAST.bar} className="grid gap-2 rounded-[10px] border border-border bg-surface px-4 py-3">
      <div role="img" aria-label={GROUP_KEYS.map((group) => (group === "needs_person" ? people(groupCount(status, group)) : `${FAST.groups[group]} ${count(groupCount(status, group))}`)).join(", ")} className="flex h-2.5 overflow-hidden rounded-full bg-surface-2">
        {all > 0 && GROUP_KEYS.map((group) => <span key={group} className={TONE[group]} style={{ width: `${(groupCount(status, group) / all) * 100}%` }} />)}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {GROUP_KEYS.map((group) => (
          <a key={group} aria-current={on === group ? "true" : undefined} className={`${legend} ${on === group ? "bg-surface-2 font-semibold text-text" : "text-text-dim"}`}
            href={fleetHref(query, { group: on === group ? null : group, page: null, cursor: null })}>
            <span className={`size-2.5 rounded-full ${TONE[group]}`} />
            {group === "needs_person" ? people(groupCount(status, group)) : <>{FAST.groups[group]} <span className="tnum font-semibold text-text">{count(groupCount(status, group))}</span></>}
          </a>
        ))}
        {secrets > 0 && (
          <a className={`${legend} font-medium text-critical`} href={fleetHref(freshQuery(query), { tile: "secrets_exposed" })}>
            <span className="size-2.5 rounded-full bg-critical" />{FAST.secrets} <span className="tnum font-semibold">{count(secrets)}</span>
          </a>
        )}
        <span className="ml-auto text-md text-text-dim">{deploys}</span>
      </div>
    </section>
  );
}

// The bar's place while the fleet's first read is out: the same box, bar and line, with nothing in them yet (#444).
export function HealthSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-2 rounded-[10px] border border-border bg-surface px-4 py-3">
      <div className="h-2.5 animate-pulse rounded-full bg-surface-2" />
      <div className="flex py-0.5 text-md"><span className="w-1/2 animate-pulse rounded bg-surface-2">&nbsp;</span></div>
    </div>
  );
}
