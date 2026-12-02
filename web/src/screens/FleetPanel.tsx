import { useEffect, useRef, useState, type ReactNode } from "react";
import { askForAccess, entries, getRun, getStatus, reduced, said, version, waiting, type Env, type FleetRow, type Reduced, type RunRead, type Status, type TeamAccess, type Viewer, type ViewerEnv } from "../api";
import { FAST, FLEET, S, STATUS } from "../strings";
import { Actor } from "../ui/Actor";
import { AppName } from "../ui/AppName";
import { Button } from "../ui/Button";
import { EnvCard } from "../ui/EnvCards";
import { down } from "../ui/EnvLink";
import { tally } from "../ui/Headline";
import { Icon } from "../ui/Icon";
import { NeedList } from "../ui/Need";
import { StatusPill } from "../ui/StatusPill";
import { TONE, verdict } from "../ui/Verdict";
import { Claim } from "./Claim";
import { HoldCell } from "./FleetHold";
import type { Acting } from "./HoldDialog";
import { ownerHref } from "./Owner";

const H3 = "text-sm font-semibold tracking-wide text-text-faint uppercase";
const LINK = "inline-flex h-[34px] items-center gap-1.5 rounded-[7px] px-3 text-base no-underline";
const FIRST = `${LINK} bg-accent font-semibold text-accent-ink hover:brightness-110`;
const OTHER = `${LINK} border border-border-strong bg-surface font-medium text-text hover:bg-surface-2`;
const running = (env: Env | { pending: unknown } | undefined): Env | null => (env !== undefined && !waiting(env as Env) ? (env as Env) : null);

// The reader's own place on a team row, then how far it is shared (EXPERIENCE.md D5): Owner · shared with 2. An admin
// sees every row, and a row with no grant of theirs says only how far it is shared.
const YOU: Partial<Record<TeamAccess["level"], string>> = { owner: FLEET.owner, contributor: FLEET.contributor };
export function shared(access: TeamAccess): string {
  const n = access.people + access.groups;
  const you = YOU[access.level];
  if (you === undefined) return access.everyone ? "Everyone" : n === 0 ? "Private" : FLEET.sharedWithAdmin.replace("<n>", String(n));
  return `${you} · ${access.everyone ? FLEET.sharedEveryone : n === 0 ? FLEET.private : FLEET.sharedWith.replace("<n>", String(n))}`;
}

function Owners({ app }: { app: FleetRow | Reduced }) {
  if (app.owners.length === 0) return <span className="text-amber">No owner</span>;
  return <>{app.owners.map((owner, at) => (
    <span key={owner.subject}>{at > 0 && ", "}<a className="text-link no-underline hover:underline" href={ownerHref(owner.subject)}><Actor actor={owner} /></a></span>
  ))}</>;
}

// A row the reader can't open whole asks for more: Ask to join its team at viewer, Ask for access at none, the app page's
// words. Both send the app's access request, which the server files at the asker's level (contracts/routes.md).
export function Asking({ app }: { app: Reduced }) {
  const [asked, setAsked] = useState<boolean | string>(false);
  const ask = app.access.level === "viewer" ? S.askToJoin : S.askForAccess;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {asked === true ? <span className="text-text-faint">{FLEET.asked}</span>
        : <Button variant="secondary" size="sm" label={`${ask} ${app.name}`} onClick={() => void askForAccess(app.id).then(() => setAsked(true), (err: unknown) => setAsked(said(err)))}>{ask}</Button>}
      {typeof asked === "string" && <span role="alert" className="w-full text-critical">{asked}</span>}
    </span>
  );
}

// The latest review in a few lines: its verdict, how many problems block and warn, and the three rules with the most.
function Review({ run, shown }: { run: RunRead; shown?: string }) {
  const blocking = entries(run.findings.filter((one) => one.properties.canyon.blocks));
  const warnings = entries(run.findings.filter((one) => !one.properties.canyon.blocks));
  const byRule = new Map<string, Set<number>>();
  for (const one of run.findings) {
    const rule = one.properties.canyon.policy_name ?? one.ruleId;
    byRule.set(rule, (byRule.get(rule) ?? new Set()).add(one.entry));
  }
  const done = run.state !== "pending" && run.state !== "running";
  const top = !done ? [] : [...byRule].map(([rule, at]) => [rule, at.size] as const).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
    <>
      <p className={`text-base font-medium ${TONE[run.state]}`}>{verdict(run, shown)}</p>
      {done && <p className="text-md text-text-dim">{FAST.counts.replace("<b>", String(blocking)).replace("<w>", String(warnings))}</p>}
      {top.length > 0 && <ul className="text-md text-text-dim">{top.map(([rule, n]) => <li key={rule}>{rule} · {n}</li>)}</ul>}
    </>
  );
}

// An environment a reader below the team reads: its address, and whether it runs.
function ViewerEnvLine({ name, env }: { name: string; env: ViewerEnv }) {
  return (
    <li className="grid gap-0.5">
      <span className={H3}>{name}</span>
      <a className="truncate text-base text-link no-underline hover:underline" href={env.url} target="_blank" rel="noreferrer">{env.url}</a>
      <span className="text-md text-text-dim">{down(env) ? STATUS.notRunning : STATUS.running}</span>
    </li>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="grid gap-1.5"><h3 className={H3}>{title}</h3>{children}</section>;
}

// The peek drawer (the big-moves design, D5): what a row is, what it needs and where it stands, without leaving the query
// that got you here. The app page is the workbench: the name and every step open it. A team reader's peek reads the app's
// status and its latest run on open; read-only, it is the name, owner and addresses; with no access, the way to ask.
export function FleetPanel({ app, display, close, viewer, signedIn, lift, act }: {
  app: FleetRow | Reduced; display: string; close: () => void; viewer: Viewer; signedIn: boolean; lift: (app: FleetRow | Reduced) => void;
  act: (acting: Omit<Acting, "asked">) => void; // stopping, holding or lifting production, which the row no longer offers (the UX review)
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.focus(); }, [app.id]);
  const href = "#/apps/" + app.id;
  const head = (chip: ReactNode, line: ReactNode) => (
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        {chip}
        <button type="button" aria-label="Close" className="ml-auto grid size-7 place-items-center rounded-[7px] text-text-dim hover:bg-surface-2" onClick={close}><Icon name="close" size={14} /></button>
      </div>
      <h2 className="text-lg font-semibold wrap-anywhere"><AppName app={app} /></h2>
      <p className="text-md text-text-dim">{line}</p>
    </div>
  );
  return (
    <aside ref={panel} tabIndex={-1} aria-label={"Details for " + app.name} onKeyDown={(event) => { if (event.key === "Escape") close(); }}
      className="fixed inset-y-0 right-0 z-20 grid w-[420px] max-w-full content-start gap-4 overflow-y-auto border-l border-border bg-surface px-5 py-4 shadow-overlay outline-none">
      {reduced(app) ? (
        <>
          {head(<span className="text-md font-medium text-text-dim">{app.access.level === "viewer" ? FLEET.readOnly : FLEET.noAccess}</span>, <Owners app={app} />)}
          {app.access.level === "viewer" && (app.envs?.preview ?? app.envs?.prod) !== undefined && (
            <Block title={FAST.envs}>
              <ul className="grid gap-2">
                {app.envs?.preview !== undefined && <ViewerEnvLine name="Preview" env={app.envs.preview} />}
                {app.envs?.prod !== undefined && <ViewerEnvLine name="Production" env={app.envs.prod} />}
              </ul>
            </Block>
          )}
          <HoldCell app={app} role={viewer.role} act={act}>{null}</HoldCell>{/* a responder's Stop, Hold or Lift */}
          <div className="flex flex-wrap items-center gap-2">
            {app.access.level === "viewer" && app.envs?.preview !== undefined && !down(app.envs.preview) && <a className={OTHER} href={app.envs.preview.url} target="_blank" rel="noreferrer">{FAST.openPreview}<Icon name="external" size={14} /></a>}
            {signedIn && viewer.role !== "responder" && <Asking app={app} />}
          </div>
        </>
      ) : <TeamPeek app={app} display={display} viewer={viewer} signedIn={signedIn} lift={lift} act={act} href={href} head={head} />}
    </aside>
  );
}

function TeamPeek({ app, display, viewer, signedIn, lift, act, href, head }: {
  app: FleetRow; display: string; viewer: Viewer; signedIn: boolean; lift: (app: FleetRow | Reduced) => void; act: (acting: Omit<Acting, "asked">) => void;
  href: string; head: (chip: ReactNode, line: ReactNode) => ReactNode;
}) {
  const [run, setRun] = useState<RunRead | Error | null>(null);
  const [status, setStatus] = useState<Status | Error | null>(null);
  const [again, setAgain] = useState(0); // a need's line acted on: read the app again
  const lastRun = app.last_run;
  const since = app.latest.since; // a run that ends moves its version's stage, and with it since
  // What runs where and who owns it, as the row says them: an app that stops, a release refused, an owner claimed — each
  // changes the status read without a new run.
  const facts = JSON.stringify([app.envs, app.owners]);
  // No timer of its own: the fleet's poll moves the row, and this reads again when it does. The panel is keyed on the app,
  // so a read in flight for the row you just left never lands on this one.
  useEffect(() => setRun(null), [lastRun]); // a new run's verdict is unknown until read: never the last run's
  useEffect(() => {
    let live = true;
    if (lastRun !== null) void getRun(lastRun).then(({ run: at }) => { if (live) setRun(at); }, (err: Error) => { if (live) setRun(err); });
    return () => { live = false; };
  }, [lastRun, since]);
  useEffect(() => {
    let live = true;
    setStatus(null); // fails closed: what runs where changed, so the last read says nothing until the new one comes
    void getStatus(app.id).then((at) => { if (live) setStatus(at); }, (err: Error) => { if (live) setStatus(err); });
    return () => { live = false; };
  }, [app.id, lastRun, since, facts, again]);

  const st = status instanceof Error || status === null ? null : status;
  const preview = running(st?.envs.preview);
  const prod = running(st?.envs.prod);
  const read = run === null || run instanceof Error || run.id !== lastRun ? null : run;
  const needs = st?.needs ?? [];
  const review = read === null ? href : `${href}?run=${encodeURIComponent(read.id)}`;
  const shown = read !== null && read.package === app.latest.package && app.latest.package !== null ? version(app.latest.package, app.latest.label) : undefined;
  return (
    <>
      {head(<StatusPill status={st?.status ?? app.status ?? { state: "unchecked_env", env: null }} needs={st?.needs ?? app.needs ?? []} stage={app.latest.stage} />,
        <><Owners app={app} />{signedIn && <>{" · "}{shared(app.access)}</>}</>)}
      {app.owners.length === 0 && !needs.some((need) => need.kind === "unowned") && <Claim app={app} display={display} />}{/* else its need's line carries it */}
      {/* Stop production, Hold production or Lift the hold, where the reader may; while Needs lists the hold, its line carries the Lift (#145). */}
      {!(app.hold !== undefined && needs.some((need) => need.kind === "held" && need.you)) && <HoldCell app={app} role={viewer.role} act={act}>{null}</HoldCell>}
      {status instanceof Error && <p className="text-base text-critical">{status.message}</p>}
      {needs.length > 0 && (
        <Block title={FAST.needs}>
          <div className="rounded-[10px] border border-border"><NeedList app={{ ...app, needs }} needs={needs} viewer={viewer} signedIn={signedIn} lift={lift} changed={() => setAgain((n) => n + 1)} /></div>
        </Block>
      )}
      {st !== null && (
        <Block title={FAST.envs}>
          <EnvCard name="Preview" env={st.envs.preview} empty="Nothing is in preview." who={preview?.deployed_by === undefined || preview.deployed_by === null ? undefined : <Actor actor={preview.deployed_by} />} />
          <EnvCard name="Production" env={st.envs.prod} preview={st.envs.preview} {...(st.hold === undefined ? { empty: "Nothing is in production." } : { blank: S.heldSince.replace("<date>", () => st.hold!.at.slice(0, 10)), empty: "" })}
            who={prod?.promoted_by === undefined || prod.promoted_by === null ? undefined : <>promoted by <Actor actor={prod.promoted_by} /></>} />
        </Block>
      )}
      {run instanceof Error && <p className="text-base text-critical">{run.message}</p>}
      {read !== null && <Block title={FAST.review}><Review run={read} shown={shown} /></Block>}
      {st !== null && (
        <Block title={FAST.goLive}>
          <p className="text-md text-text-dim">{st.receipt.waiting ?? tally(st.receipt)}</p>
          <a className="text-md font-medium text-link no-underline hover:underline" href={href}>{FAST.promote}</a>
        </Block>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <a className={FIRST} href={href}>{FAST.openApp}</a>
        <a className={OTHER} href={review}>{FAST.openReview}</a>
        {preview !== null && !down(preview) && <a className={OTHER} href={preview.url} target="_blank" rel="noreferrer">{FAST.openPreview}<Icon name="external" size={14} /></a>}
      </div>
    </>
  );
}
