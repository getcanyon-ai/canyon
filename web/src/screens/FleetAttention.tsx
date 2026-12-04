import { useState } from "react";
import { getFleet, said, type FleetPage, type FleetRow, type Need, type Reduced } from "../api";
import { FAST, S } from "../strings";
import { Icon } from "../ui/Icon";
import { DoneLine, NeedLine, OrgNeedLine, type Done } from "../ui/Need";
import { fleetHref, freshQuery } from "./query";

// What needs a person, one line a need (design/EXPERIENCE.md D15; contracts/routes.md, *What needs a person*): the needs
// of the rows the server's needs_you selects, by the rank each carries, then since. The count is tiles.needs_you; five lines,
// then the rest on a click. A line acts in place where the reader may, and says what it did with what undoes it. While the
// read couldn't check whether some deployments run, it says so, and never that nothing needs the reader. Two or more apps
// carrying one kind (needs_kinds, every page's) read as one line in the place of the first, opening to their lines (the
// big-moves design, D3); the five are lines so grouped.
const SHOWN = 5;
const LISTED = 50; // the rows one read lists: past them, the fleet's own needs_you filter

type App = FleetRow | Reduced;
const count = (n: number) => n.toLocaleString("en-US");
// Every app counted passed: one is one, and a member's counts are their own apps (the fleet read's stats), so said as theirs.
const allPassed = (n: number, admin: boolean) =>
  (n === 1 ? (admin ? S.needsNoneOne : S.needsNoneOneYours) : (admin ? S.needsNoneAll : S.needsNoneAllYours)).replace("<n>", count(n));

// What a needs_you read answered: the rows that carry needs and the org's own, or why it couldn't be read.
export type NeedsRead = { apps: App[]; org: Need[] } | { failed: string };
// The lines' read, which the fleet starts with its own so the two come together (#444), and asks again when the counts
// move or a line is acted on.
export const readNeeds = (): Promise<NeedsRead> => getFleet(new URLSearchParams({ needs_you: "true", limit: String(LISTED) }).toString()).then(
  (answer) => ({ apps: answer.apps, org: answer.org_needs ?? [] }),
  (err: unknown) => ({ failed: said(err).replace(/\.$/, "") }), // the count stands, and the line says why
);

// Needs you's place while the fleet's first reads are out: its title and the line saying what it waits on, as tall as
// its first lines will be, so nothing under it moves when they come (#444).
export function NeedsSkeleton() {
  return (
    <div aria-hidden="true" className="rounded-[10px] border border-border bg-surface">{/* the page says it is busy; this only holds the place */}
      <div className="border-b border-border px-4 py-2.5"><p className="text-lg font-semibold">Needs you</p></div>
      <p className="border-b border-border px-4 py-3 text-base text-text-dim">{FAST.needsReading}</p>
      {[0, 1].map((at) => <div key={at} className="border-b border-border px-4 py-3 last:border-b-0"><div className="h-5 w-2/3 animate-pulse rounded bg-surface-2" /></div>)}
    </div>
  );
}

export function NeedsAttention({ page, read: answered, again, query, signedIn, lift }: {
  page: FleetPage; read: NeedsRead | null; again: () => void; query: string; signedIn: boolean; lift: (app: App) => void;
}) {
  const total = page.tiles.needs_you ?? 0;
  const unchecked = page.unchecked ?? 0;
  const [done, setDone] = useState<Done[]>([]);
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<string[]>([]); // the kinds whose lines are open
  // Most urgent first across apps: the server's rank, then the oldest first, none last; a tie keeps the server's order.
  // Only this read's rows: a line just acted on is gone until the list is read again, its done line in its place.
  const read = total === 0 ? null : answered;
  const failed = read !== null && "failed" in read ? read.failed : null;
  // the org's own needs (org_needs, an admin's) rank among the apps' by the same rank and since
  const lines = (read === null || "failed" in read ? [] : [...read.org.map((need) => ({ app: null as App | null, need })), ...read.apps.flatMap((app) => (app.needs ?? []).map((need) => ({ app: app as App | null, need })))])
    .sort((a, b) => a.need.rank - b.need.rank || (a.need.since === null ? 1 : 0) - (b.need.since === null ? 1 : 0) || (a.need.since ?? "").localeCompare(b.need.since ?? ""));
  type Line = (typeof lines)[number];
  const kinds = page.needs_kinds ?? {};
  const grouped = (line: Line) => line.app !== null && (kinds[line.need.kind] ?? 0) >= 2 && FAST.kinds[line.need.kind] !== undefined;
  const items: Line[][] = []; // one line, or a kind's lines under its count
  const byKind = new Map<string, Line[]>();
  for (const line of lines) {
    const at = grouped(line) ? byKind.get(line.need.kind) : undefined;
    if (at !== undefined) { at.push(line); continue; }
    items.push([line]);
    if (grouped(line)) byKind.set(line.need.kind, items.at(-1)!);
  }
  const shown = all ? items : items.slice(0, SHOWN);
  const more = Math.max(total, lines.length) - shown.reduce((n, item) => n + item.length, 0);
  const title = "Needs you"; // everyone's, an admin's too (the UX review, 2026-12-01)
  const did = (what: Done) => { setDone((was) => [what, ...was]); again(); };
  return (
    <section aria-label={title} className="rounded-[10px] border border-border bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border px-4 py-2.5">
        <h2 className="text-lg font-semibold">{total > 0 ? FAST.needsTitle.replace("<n>", count(total)) : title}</h2>{/* the rail's count (#405) */}
        {total > 0 && <span className="text-md text-text-dim">Most urgent first</span>}
      </div>
      {unchecked > 0 && (
        <p role="status" className="border-b border-border px-4 py-3 text-base text-amber">
          {unchecked === 1 ? S.needsUncheckedOne : S.needsUnchecked.replace("<n>", count(unchecked))}
        </p>
      )}
      {total === 0 && done.length === 0 ? (
        unchecked === 0 && (
          <p className="px-4 py-3 text-base text-text-dim">
            {S.needsNone}{page.stats.apps > 0 && page.stats.passed === page.stats.apps && ` ${allPassed(page.stats.apps, page.viewer.role === "admin")}`}
          </p>
        )
      ) : (
        <ul>
          {done.map((what, i) => <DoneLine key={`done-${done.length - i}`} what={what} clear={() => { setDone((was) => was.filter((one) => one !== what)); again(); }} />)}
          {shown.map((item) => {
            const one = ({ app, need }: Line, i: number) => app === null
              ? <OrgNeedLine key={`org-${need.kind}-${need.channel_id ?? i}`} need={need} />
              : <NeedLine key={`${app.id}-${need.kind}-${need.env ?? ""}-${need.destination ?? need.email ?? i}`} app={app} need={need} viewer={page.viewer} signedIn={signedIn} lift={lift} done={did} />;
            const kind = item[0]!.need.kind;
            if (!grouped(item[0]!)) return one(item[0]!, 0);
            const open = opened.includes(kind);
            return (
              <li key={`kind-${kind}`} className="border-b border-border last:border-b-0">
                <button type="button" aria-expanded={open} onClick={() => setOpened((was) => (open ? was.filter((k) => k !== kind) : [...was, kind]))}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-base font-medium hover:bg-surface-2">
                  <span className={`text-text-faint transition-transform ${open ? "rotate-90" : ""}`}><Icon name="chevron" size={14} /></span>
                  {FAST.kinds[kind]!.replace("<n>", count(kinds[kind]!))}
                </button>
                {open && <ul className="border-t border-border bg-bg">{item.map(one)}</ul>}
              </li>
            );
          })}
          {read === null && <li role="status" className="px-4 py-3 text-base text-text-dim">{FAST.needsReading}</li>}{/* its read out: never a count of more with no lines above it (#405) */}
          {read !== null && more > 0 && (
            <li className="px-4 py-2.5">
              {failed !== null && <p role="alert" className="mb-1 text-md text-critical">{S.needsUnread.replace("<error>", failed)}</p>}
              {!all && items.length > SHOWN ? (
                <button type="button" className="text-md font-medium text-link hover:underline" onClick={() => setAll(true)}>{S.needsMore.replace("<n>", count(more))}</button>
              ) : (
                <a className="text-md font-medium text-link no-underline hover:underline" href={fleetHref(freshQuery(query), { needs_you: "true" })}>{S.needsMore.replace("<n>", count(more))}</a>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
