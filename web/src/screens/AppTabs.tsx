import { useEffect, useRef, useState, type ReactNode } from "react";
import { listAudit, type App as AppRead, type AuditEvent } from "../api";
import { APP_TAB, RENAME, S, TEARDOWN } from "../strings";
import { Actor } from "../ui/Actor";
import { Age } from "../ui/Age";
import { sentence } from "../ui/Audit";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Mark } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { AppSource } from "./AppSource";
import { RenameApp } from "./Rename";
import { DeleteApp } from "./Teardown";

// The app page as a release view (big move B): its tabs, each its own address, #/apps/<id>/<tab>, which the hash router
// serves without drawing the page anew. Overview is the page's own; ?run= with no tab opens Review, where a run is read.
export const TAB_IDS = ["overview", "review", "outbound", "secrets", "access", "history", "settings"] as const;
export type TabId = (typeof TAB_IDS)[number];
export const tabOf = (section: string | undefined, run: string | null): TabId =>
  TAB_IDS.includes(section as TabId) ? (section as TabId) : run !== null ? "review" : "overview";
export const tabHref = (id: string, tab: TabId, run: string | null) =>
  `#/apps/${encodeURIComponent(id)}${tab === "overview" ? "" : `/${tab}`}${run === null ? "" : `?run=${encodeURIComponent(run)}`}`;
// Going to a tab is going to its address: the router hands the page the tab, and Back returns to the one before.
export const goTab = (id: string, tab: TabId, run: string | null) => { window.location.hash = tabHref(id, tab, run); };

export type Tab = { id: TabId; badge?: string; tone?: "critical" | "amber" };

// The tab bar: links, so each tab is an address a person can share or open in a new window, marked as tabs for a screen
// reader; the arrow keys move between them as the tabs pattern does. Where its tabs don't fit their column it wraps onto a
// second line: a bar that scrolled cut its last tab off under the rail at 1280, with nothing to say it scrolled (#432).
export function Tabs({ id, tab, tabs, pinned }: { id: string; tab: TabId; tabs: Tab[]; pinned: string | null }) {
  const bar = useRef<HTMLDivElement>(null);
  const step = (from: number, by: number) => {
    const next = tabs[(from + by + tabs.length) % tabs.length]!;
    goTab(id, next.id, pinned);
    bar.current?.querySelector<HTMLElement>(`#app-tab-${next.id}`)?.focus();
  };
  return (
    <div ref={bar} role="tablist" aria-label={S.appTabs} className="flex flex-wrap gap-x-4 border-b border-border">
      {tabs.map((one, at) => (
        <a key={one.id} id={`app-tab-${one.id}`} role="tab" href={tabHref(id, one.id, pinned)} aria-selected={tab === one.id} aria-describedby={one.id === "outbound" ? "app-tab-outbound-beta" : undefined} aria-controls={`app-panel-${one.id}`} tabIndex={tab === one.id ? 0 : -1}
          onKeyDown={(event) => { if (event.key === "ArrowRight") { event.preventDefault(); step(at, 1); } else if (event.key === "ArrowLeft") { event.preventDefault(); step(at, -1); } }}
          className={`-mb-px inline-flex items-baseline gap-1.5 py-2 text-base font-medium whitespace-nowrap no-underline ${tab === one.id ? "text-text shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-text-dim hover:text-text"}`}>
          {APP_TAB[one.id]}
          {one.id === "outbound" && <>{" "}<Chip tone="beta" why="app-tab-outbound-beta">{S.beta}</Chip></>}
          {one.badge !== undefined && <span className={`rounded-full px-1.5 text-sm font-medium ${one.tone === "critical" ? "bg-critical-dim text-critical" : one.tone === "amber" ? "bg-amber-dim text-amber" : "bg-surface-2 text-text-dim"}`}>{one.badge}</span>}
        </a>
      ))}
    </div>
  );
}

// A tab's panel: every panel stays drawn, the ones not chosen hidden, so what a tab holds keeps its reads and its typing
// while another is shown.
export function TabPanel({ id, tab, children }: { id: TabId; tab: TabId; children: ReactNode }) {
  return <section id={`app-panel-${id}`} role="tabpanel" aria-labelledby={`app-tab-${id}`} hidden={tab !== id} className="grid min-w-0 content-start gap-6">{children}</section>;
}

// The review in one line a rule on Overview: each rule's findings counted as the Review tab shows them, blocking or warning,
// and the way to them.
export type RuleLine = { name: string; n: number; blocks: boolean };
export function ReviewSummary({ id, pinned, titled, lines, verdict }: { id: string; pinned: string | null; titled: string | null; lines: RuleLine[]; verdict: string | null }) {
  if (titled === null) return null;
  return (
    <section aria-label={S.reviewSummary} className="grid gap-1.5">
      <h2 className="text-lg font-semibold">
        {`Review of ${titled}`}
        {verdict !== null && <span className="ml-2 text-md font-regular text-text-faint">{verdict}</span>}
      </h2>
      {lines.length > 0 && (
        <ul className="grid gap-1 text-base">
          {lines.map((line) => (
            <li key={line.name} className="flex flex-wrap items-baseline gap-x-2">
              <span className={line.blocks ? "font-medium text-critical" : "text-text"}>{line.name}</span>
              <span className="text-text-dim">{`· ${line.n} ${line.blocks ? "blocking" : line.n === 1 ? "warning" : "warnings"}`}</span>
            </li>
          ))}
        </ul>
      )}
      <a className="text-md text-link no-underline hover:underline" href={tabHref(id, "review", pinned)}>{S.seeReview}</a>
    </section>
  );
}

// The app's newest five rows on its trail, with who and when (big move B), Canyon's own patches, reverts and promotions of
// its patch among them, each led by Canyon's mark and name: its contributors' and up, as the trail answers
// them (contracts/routes.md, the audit read); a reader it refuses, or an app with none, gets nothing here. The same row
// back to back, the same actor saying the same sentence, is one row, the newest, with how many (the second pass): twenty
// read, so five stand after folding.
const READ = 20;
const SHOWN = 5;
type Repeated = { event: AuditEvent; times: number };
export const foldRepeats = (events: AuditEvent[]) => events.reduce<Repeated[]>((rows, event) => {
  const last = rows.at(-1);
  if (last !== undefined && last.event.actor.kind === event.actor.kind && last.event.actor.subject === event.actor.subject && sentence(last.event) === sentence(event)) last.times += 1;
  else rows.push({ event, times: 1 });
  return rows;
}, []);
export function RecentActivity({ id, after }: { id: string; after: string }) {
  const [rows, setRows] = useState<{ key: string; events: AuditEvent[] } | null>(null);
  const key = `${id} ${after}`;
  useEffect(() => {
    let live = true;
    listAudit(`project=${encodeURIComponent(id)}&limit=${READ}`).then(
      (page) => { if (live) setRows({ key, events: Array.isArray(page?.events) ? page.events : [] }); },
      () => { if (live) setRows({ key, events: [] }); }); // an answer it can't read draws nothing
    return () => { live = false; };
  }, [key]); // read again when the page's facts move: a deploy, a review, a patch
  if (rows === null || rows.key !== key || rows.events.length === 0) return null;
  return (
    <section aria-label={S.recentActivity} className="grid gap-1.5">
      <h2 className="text-lg font-semibold">{S.recentActivity}</h2>
      <ul className="grid gap-1 text-md">
        {foldRepeats(rows.events).slice(0, SHOWN).map(({ event, times }) => (
          <li key={event.id} className="flex flex-wrap items-baseline gap-x-1.5 text-text-dim">
            {/* Canyon's own work leads with its mark and its name (what Canyon did, folded in here) */}
            {event.actor.kind === "canyon" ? <span className="inline-flex items-center gap-1 self-center font-medium text-text"><Mark size={16} />Canyon</span> : <Actor actor={event.actor} />}
            {" "}<span>{sentence(event)}{times > 1 && <span className="tnum">{` ×${times}`}</span>}</span>{" "}<span>·</span>{" "}<Age at={event.ts} long />
          </li>
        ))}
      </ul>
    </section>
  );
}

// The Settings tab, its owners' and admins' (design/PERMISSIONS.md): where its code comes from and whether pushes deploy,
// its name, and deleting it, in the Danger zone, each control keeping its own rule (D16): rename's named Save, auto-deploy and the hand-over
// asking first, delete asking first with its typed confirm.
export function AppSettings({ id, project, live, changed }: { id: string; project: AppRead; live?: string; changed: () => Promise<void> | void }) {
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  // A question closed gives the keyboard back to the button that asked it.
  const rename = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const back = useRef<"rename" | "delete" | null>(null);
  // Rename's panel takes its button's place, and comes into view there once, as it opens, clear of the window's edges.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (renaming) panel.current?.scrollIntoView?.({ block: "nearest" }); }, [renaming]);
  useEffect(() => {
    if (back.current === "rename" && !renaming) rename.current?.focus();
    if (back.current === "delete" && !deleting) remove.current?.focus();
    back.current = null;
  }, [renaming, deleting]);
  return (
    <>
      {project.repository !== undefined && (
        <section aria-label={S.settingsSource} className="grid gap-2">
          <h2 className="text-lg font-semibold">{S.settingsSource}</h2>
          <AppSource id={id} link={project.repository} autoDeploy={project.auto_deploy ?? false} owner={project.access.level === "owner"} team changed={() => void changed()} />
        </section>
      )}
      <section aria-label={RENAME.name} className="grid gap-2">
        <h2 className="text-lg font-semibold">{RENAME.name}</h2>
        {!renaming && <p className="text-base"><bdi>{project.name}</bdi></p>}
        {renaming
          ? <div ref={panel} className="max-w-[420px] scroll-my-6" onKeyDown={(event) => { if (event.key === "Escape") { back.current = "rename"; setRenaming(false); } }}><RenameApp id={id} name={project.name} done={async () => { await changed(); back.current = "rename"; setRenaming(false); }} cancel={() => { back.current = "rename"; setRenaming(false); }} /></div>
          : <div><Button ref={rename} size="sm" onClick={() => setRenaming(true)}>{RENAME.title}</Button></div>}
      </section>
      {/* Delete apart from the rest, in its own red-bordered card (the second pass, 2026-12-02) */}
      <section aria-label={S.dangerZone} className="grid gap-2 rounded-[10px] border border-critical/40 p-4">
        <h2 className="text-lg font-semibold">{S.dangerZone}</h2>
        <p className="text-base text-text-dim">{S.deleteLine.replace("<app>", () => project.name)}</p>
        <div><Button ref={remove} size="sm" variant="danger" onClick={() => setDeleting(true)}>{TEARDOWN.deleteTitle}</Button></div>
        {deleting && <Modal label={TEARDOWN.deleteButton.replace("<app>", () => project.name)} close={() => { back.current = "delete"; setDeleting(false); }}><DeleteApp id={id} name={project.name} live={live} cancel={() => { back.current = "delete"; setDeleting(false); }} /></Modal>}
      </section>
    </>
  );
}
