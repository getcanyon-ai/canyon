import { useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { getFleet, reduced, version, waiting, type FleetPage, type FleetRow, type Need, type Reduced, type AppStatus } from "../api";
import { FAST, FLEET, S, STATUS } from "../strings";
import { actorName, anonymous } from "../ui/Actor";
import { Age } from "../ui/Age";
import { Avatar } from "../ui/Avatar";
import { checkIn, EnvOpen, EnvVersion, notRunning, shortPending } from "../ui/EnvLink";
import { Icon } from "../ui/Icon";
import { needInk, needShort } from "../ui/Need";
import { StatusPill, statusLabel, statusRed } from "../ui/StatusPill";
import { useMedia } from "../ui/media";
import { PAGE_SIZE, Pager } from "../ui/Pager";
import { Rail, RailContext } from "../ui/Rail";
import { HEAD } from "../ui/Table";
import { Patched } from "../ui/Patched";
import { Assign, Claim } from "./Claim";
import { NeedsAttention, NeedsSkeleton, readNeeds, type NeedsRead } from "./FleetAttention";
import { FleetFilters } from "./FleetFilters";
import { HealthBar, HealthSkeleton, type Group } from "./FleetHealth";
import { HoldCell } from "./FleetHold";
import { GetStartedCard } from "./GetStarted";
import { HoldDialog, type Acting } from "./HoldDialog";
import { Asking, FleetPanel, shared } from "./FleetPanel";
import { OwnerApps, ownerHref, ownerName } from "./Owner";
import { fleetHref, hashQuery, keptScope } from "./query";
import { poll } from "../ui/poll";

// Each column answers one question (the big-moves design, D4), on one line: its status, which app, which version, what runs
// in preview and in production, who owns it, when it last moved; the last cell is the row's own way into its peek.
// App first, taking what the others leave, at least 240px at every width (#405); the rest shares of the table, never pixels,
// so the table is never wider than the page. At 1280px (a 992px table) Status, Owner and Changed hold what they say whole:
// the longest chips most rows carry, a name, an age (#453); narrower, a chip, a name or an age that doesn't fit ends in an
// ellipsis, whole in its title and the peek, and no cell cuts a word without one. Version gives way below 1440px, Changed
// below 1280px and Owner below 1000px (the rail takes 224px), all three said by the peek, Status taking a larger share of
// what they leave. The shares leave App 240px or more: 25% of a 1152px table less 40px, 32% of 992px less 40px, 40% of
// 712px less 40px, 50% of 572px less 40px.
// A column gives way below its `under` by leaving the table, never by CSS hiding it: a section's heading spans the table's
// columns, and one hidden by CSS stayed in that span as an empty column, taking half of what App was left (#453).
type Column = { key: string; label: string; width: string; under?: 1000 | 1280 | 1440 };
const COLUMNS: Column[] = [
  { key: "app", label: "App", width: "" },
  { key: "status", label: "Status", width: "w-[20%] max-[1280px]:w-[24%] max-[1000px]:w-[28%]" },
  { key: "version", label: "Version", width: "w-[7%]", under: 1440 },
  { key: "preview", label: "Preview", width: "w-[11%]" },
  { key: "prod", label: "Production", width: "w-[11%]" },
  { key: "owner", label: "Owner", width: "w-[15%]", under: 1000 },
  { key: "changed", label: FAST.changed, width: "w-[11%]", under: 1280 },
  { key: "details", label: "", width: "w-[40px]" },
];
const RESPONDER = new Set(["app", "prod", "owner", "details"]); // a responder off every team: the name, production and its owner
// A member's All apps is a directory (D1): what each app is, whose, and the one way to ask for more.
const DIRECTORY: Column[] = [
  { key: "app", label: "App", width: "w-[30%]" }, { key: "summary", label: "Summary", width: "", under: 1000 },
  { key: "owner", label: "Owner", width: "w-[24%]" }, { key: "ask", label: "", width: "w-[180px]" },
];

const KBD = "rounded border border-b-2 border-border-strong bg-surface px-1.5 font-mono text-sm text-text";

const DASH = <span className="text-text-faint">—</span>;

// An app's name, and its id beside it only where another app the reader sees has the same name (name_shared; D4), which a
// reduced row never says.
function Name({ app }: { app: FleetRow | Reduced }) {
  return <>{app.name}{"name_shared" in app && app.name_shared === true && <span className="ml-1.5 font-mono text-md font-regular text-text-faint">{app.id}</span>}</>;
}

// The app's status on a row that carries none, as a server before it answers: never one that reads as running.
const UNREAD: AppStatus = { state: "unchecked_env", env: null };
const DECIDED = new Set(["down", "refused", "blocked", "waiting", "didnt_deploy", "preview_trouble"]); // a need says the line
const withWarnings = (said: string, n: number) => (n === 0 ? said : `${said} · ${n} ${n === 1 ? "warning" : "warnings"}`);
// The line under an app's name, by its status (D5; the big-moves design, A): the first need's short line where a need
// decides the state, the state's own line where it has one, null where its summary says it.
function statusLine(app: FleetRow, status: AppStatus): { text: string | null; need?: Need } {
  const needs = app.needs ?? [];
  if (DECIDED.has(status.state) && needs.length > 0) return { text: needShort(needs[0]!), need: needs[0]! };
  const { preview, prod } = app.envs;
  const latest = app.latest.package === null ? null : version(app.latest.package, app.latest.label);
  const at = (env: typeof preview) => (env === undefined || waiting(env) ? null : env);
  switch (status.state) {
    case "unchecked_env": return { text: STATUS.uncheckedLine };
    case "live": {
      const live = at(prod), next = at(preview);
      if (next !== null && live !== null && next.package !== live.package) return { text: STATUS.newerInPreview.replace("<live>", () => version(live.package, live.label)).replace("<version>", () => version(next.package, next.label)) };
      if (latest !== null && live !== null && app.latest.package !== live.package && ["awaiting_review", "reviewing", "building"].includes(app.latest.stage)) return { text: (app.latest.stage === "awaiting_review" ? STATUS.awaitingNewer : STATUS.reviewingNewer).replace("<version>", () => latest) };
      return { text: live === null ? null : withWarnings(version(live.package, live.label), live.package === app.latest.package ? app.warnings ?? 0 : 0) };
    }
    case "working":
    case "approved": return { text: latest };
    case "in_preview": { const next = at(preview); return { text: next === null ? null : withWarnings(version(next.package, next.label), next.package === app.latest.package ? app.warnings ?? 0 : 0) }; }
  }
  // a need ranked 9 to 11, which decides no state, still says itself; else the summary
  return needs.length > 0 ? { text: needShort(needs[0]!), need: needs[0]! } : { text: null };
}

// An org with no apps yet reads how to add the first, either way (the UX review): the CLI, with the panel that connects
// a coding agent, and GitHub; an admin's links where only an admin can act on them.
function EmptyFleet({ admin }: { admin: boolean }) {
  const link = "font-medium text-link no-underline hover:underline";
  return (
    <section aria-label={FLEET.emptyTitle} className="grid gap-2 rounded-[10px] border border-border bg-surface px-4 py-3.5 text-base">
      <h2 className="text-lg font-semibold">{FLEET.emptyTitle}</h2>
      <p className="text-text-dim">{FLEET.emptyLead}</p>
      <ul className="grid list-disc gap-1.5 pl-5">
        <li>{FLEET.emptyCli.split("`").map((part, i) => (i % 2 === 1 ? <code key={i} className="font-mono text-sm">{part}</code> : part))} <a className={link} href="#/connect">{FLEET.emptyCliLink}</a></li>
        <li>{admin ? <>{FLEET.emptyGitHubAdmin} <a className={link} href="#/settings/github">{FLEET.emptyGitHubLink}</a></> : FLEET.emptyGitHubMember}</li>
      </ul>
      {admin && <p className="text-text-dim">{FLEET.emptyRules} <a className={link} href="#/guardrails">{FLEET.emptyRulesLink}</a></p>}
    </section>
  );
}

// The two D5 sentences say this host has no authentication; the banner sits above everything. On a
// host bound to localhost it is a warning, reachable from the network it is critical.
const BANNER: Record<Exclude<FleetPage["banner"], "none">, { line: string; tone: string }> = {
  loopback: { line: S.bannerLoopback, tone: "bg-amber-dim text-amber" },
  exposed: { line: S.bannerExposed, tone: "bg-critical-dim text-critical" },
};

// Remembered in this browser only. A browser that refuses storage shows the strip again on the next
// load, which is the whole cost, so neither access is allowed to break the page.
const DISMISSED = "canyon.demo-strip.dismissed";
const remembered = () => { try { return localStorage.getItem(DISMISSED) === "1"; } catch { return false; } };

// The demo strip (design/specs/screens.md, "How the guided task surfaces"): one line pointing a first
// visitor at the first blocked app in the server's order that is deployed somewhere — a version of an app
// that runs, held back by its review, which the visitor opens and their agent fixes. A blocked app nothing
// was ever deployed from is a seeded row on the demo, which no agent can pull (#2696): Needs you
// lists it, and it is never where to start. Only on a host with no auth — on a company's own host it
// would be telling the people who run it where to look.
function DemoStrip({ page }: { page: FleetPage }) {
  const [dismissed, setDismissed] = useState(remembered);
  const blocked = page.apps.find((app): app is FleetRow => !reduced(app) && app.latest.stage === "blocked" && (app.envs.preview !== undefined || app.envs.prod !== undefined));
  if (dismissed || page.banner === "none" || blocked === undefined) return null;
  const dismiss = () => {
    try { localStorage.setItem(DISMISSED, "1"); } catch { /* dismissed for this visit only */ }
    setDismissed(true);
  };
  const shown = blocked.latest.package === null ? "" : ` ${version(blocked.latest.package, blocked.latest.label)}`;
  return (
    <div className="flex flex-wrap items-center gap-2.5 rounded-[9px] bg-critical-dim px-3.5 py-2.5 text-base">
      <span className="text-critical"><Icon name="blocked" /></span>
      <span className="min-w-0 flex-1 basis-[240px] wrap-anywhere"><b className="font-semibold">Start here:</b> {blocked.name}{shown} is blocked.</span>
      <a className="ml-auto min-w-0 font-medium wrap-anywhere text-link no-underline hover:underline" href={"#/apps/" + blocked.id}>Open {blocked.name} →</a>
      <button type="button" aria-label="Dismiss" className="grid size-7 flex-none place-items-center rounded-[7px] text-text-dim hover:bg-surface" onClick={dismiss}><Icon name="close" size={14} /></button>
    </div>
  );
}


// Who owns a row, or the two ways it gets an owner: an admin assigns one where people sign in,
// anyone with access claims it.
function Owner({ app, page }: { app: FleetRow | Reduced; page: FleetPage }) {
  const first = app.owners[0];
  if (first !== undefined) {
    return (
      <a className="inline-flex min-w-0 max-w-full items-center gap-2 text-text no-underline hover:underline" href={ownerHref(first.subject)} title={actorName(first)}>
        {!anonymous(first) && <Avatar name={actorName(first)} size="sm" />}<span className="min-w-0 truncate">{actorName(first)}</span>
      </a>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-text-faint">No owner</span>
      <Takers app={app} page={page} />
    </span>
  );
}

// The two ways an ownerless app gets an owner: an admin assigns one where people sign in, anyone with
// access claims it.
function Takers({ app, page }: { app: FleetRow | Reduced; page: FleetPage }) {
  return (
    <>
      {page.banner === "none" && page.viewer.role === "admin" && <Assign app={app} />}
      <Claim app={app} display={page.viewer.display} />
    </>
  );
}

// Under 700px the table becomes a list of cards; jsdom has no matchMedia, so tests read the wide table.
const NARROW = "(max-width: 700px)";

// One app as a phone reads it: the name and its review, then what runs and who owns it.
function Card({ app, page, act }: { app: FleetRow | Reduced; page: FleetPage; act: (acting: Omit<Acting, "asked">) => void }) {
  const owner = app.owners[0] === undefined ? "no owner" : actorName(app.owners[0]);
  if (reduced(app)) {
    return (
      <li className="grid gap-1 border-b border-border px-3.5 py-3 last:border-b-0">
        <a className="min-w-0 font-semibold wrap-anywhere text-text no-underline" href={"#/apps/" + app.id}><Name app={app} /></a>
        <small className="text-sm text-text-faint">{app.summary || S.noDescription} · {owner}</small>
        {(app.envs?.preview ?? app.envs?.prod) !== undefined && (
          <span className="flex flex-wrap gap-3 text-sm">
            {app.envs?.preview !== undefined && <EnvOpen env={app.envs.preview} name="preview" />}
            {app.envs?.prod !== undefined && <EnvOpen env={app.envs.prod} name="production" />}
          </span>
        )}
        {page.banner === "none" && page.viewer.role !== "responder" && <span className="flex flex-wrap items-center gap-2 text-sm text-text-dim">{app.access.level === "viewer" ? FLEET.readOnly : FLEET.noAccess}<Asking app={app} /></span>}{/* the reader's level, where people sign in */}
        <HoldCell app={app} role={page.viewer.role} act={act}>{null}</HoldCell>{/* a responder's Stop, Hold or Lift, as their table's Production cell; nothing to a member */}
        {app.owners.length === 0 && <span className="flex flex-wrap gap-2"><Takers app={app} page={page} /></span>}
      </li>
    );
  }
  // what each environment runs now, in the table's short words (the UX review): a stopped app, or one the platform
  // hasn't reported running, is never said to run
  const lower = (line: string) => (line.startsWith("Canyon") ? line : line[0]!.toLowerCase() + line.slice(1));
  const running = (place: string, env: FleetRow["envs"]["preview"]) => {
    if (env === undefined) return null;
    if (waiting(env)) return `${place}: ${lower(shortPending(env.pending))}`;
    const pods = checkIn(env);
    const notes = [notRunning(env), env.pending === undefined ? null : shortPending(env.pending), pods?.silent ? pods.short : null].filter((one) => one !== null);
    return notes.length === 0 ? `${place} runs ${version(env.package, env.label)}` : `${place} ${version(env.package, env.label)}: ${notes.map(lower).join(", ")}`;
  };
  const where = [running("Production", app.envs.prod), running("Preview", app.envs.preview)].filter(Boolean).join(" · ") || "not deployed";
  return (
    <li className="grid gap-1.5 border-b border-border px-3.5 py-3 last:border-b-0">
      <span className="flex items-center justify-between gap-2">
        <a className="min-w-0 font-semibold wrap-anywhere text-text no-underline" href={"#/apps/" + app.id}><Name app={app} /></a>
        <StatusPill status={app.status ?? UNREAD} needs={app.needs ?? []} stage={app.latest.stage} />
      </span>
      <small className="text-sm text-text-faint">
        {app.latest.package !== null && `${version(app.latest.package, app.latest.label)} · `}{where} · {owner}{page.banner === "none" && ` · ${shared(app.access)}`}
      </small>
      {app.hold !== undefined && <span className="inline-flex items-center gap-1 text-sm font-medium text-critical"><Icon name="blocked" size={14} />{S.heldMark}</span>}{/* stopping and lifting are the app page's (#102), never a card's (the UX review) */}
      {app.owners.length === 0 && <span className="flex flex-wrap gap-2"><Takers app={app} page={page} /></span>}
    </li>
  );
}

// One section of the list: under Risk, a group of the health bar (25 rows, then Show all) or the apps shared with a member;
// otherwise the one flat page the address asks for.
interface Section { key: Group | "shared" | "all"; rows: (FleetRow | Reduced)[]; total: number }
type Item = { kind: "head" | "more"; section: Section } | { kind: "row"; section: Section; app: FleetRow | Reduced };
const SECTION_ROWS = 25;
// The fleet is read again every ten seconds while the tab shows (poll; #87).
const POLL_MS = 10_000;
// A column's name, ending in an ellipsis where its column is narrower than it, whole in its title (#453).
const Head = ({ label }: { label: string }) => <span className="block truncate" title={label || undefined}>{label}</span>;

// The table's place while its rows are read: its header and a screenful of one-line rows, so the rows land where it stood.
function TableSkeleton({ columns, height }: { columns: Column[]; height: number }) {
  return (
    <div aria-hidden="true" className="rounded-[10px]">
      <table className="w-full table-fixed border-separate border-spacing-0 rounded-xl border border-border bg-surface text-base">
        <thead><tr>{columns.map(({ key, label, width }) => <th key={key} className={`${HEAD} ${width} first:rounded-tl-xl last:rounded-tr-xl`}><Head label={label} /></th>)}</tr></thead>
        <tbody>{Array.from({ length: 8 }, (_, at) => (
          <tr key={at} style={{ height }}><td colSpan={columns.length} className="border-b border-border px-2.5"><div className="h-3 w-1/2 animate-pulse rounded bg-surface-2" /></td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// Compact rows, as this reader last chose (D16: a per-viewer convenience, never "Saved.").
const COMPACT = "canyon.fleet.compact";
const keptCompact = () => { try { return localStorage.getItem(COMPACT) === "1"; } catch { return false; } };

// Everything after "#/fleet?" is the fleet read's query, so a link reproduces the view: every filter, search and page is a
// request, and the screen never narrows or reorders rows itself. Under Risk the list is the health bar's sections, one read
// of them all (sections=true, 25 rows each); a member's Your apps adds the apps shared with them.
// The heading is the org's name, from the /auth/config read the shell makes before drawing anything.
export function Fleet({ org, auth = null }: { org: string | null; auth?: "oidc" | "off" | null }) {
  const [query, setQuery] = useState(hashQuery);
  const [view, setView] = useState<{ page: FleetPage; sections: Section[]; split: boolean } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Whether people sign in here, kept across queries: the page goes while a new query is asked, and the Access filter
  // must not go with it.
  const [banner, setBanner] = useState<FleetPage["banner"] | null>(null);
  // The last answer, kept across queries for what no query narrows — the counts and what needs doing — so a sort or a
  // page never blanks the top of the screen or asks it again.
  const [top, setTop] = useState<FleetPage | null>(null);
  // Which row the peek is looking at. Not in the hash: the hash IS this screen's query, and an unknown key would be posted
  // to the server — so the peek is not linkable and a link is the app page.
  const [selected, setSelected] = useState<string | null>(null);
  const [compact, setCompact] = useState(keptCompact);
  const [shortcuts, setShortcuts] = useState(false);
  // A stop or a lift being asked, and the button that asked it, where the keyboard goes back after. Each question is
  // counted, so an answer to one closes that one alone, never a newer one asked meanwhile.
  const [acting, setActing] = useState<Acting | null>(null);
  const asker = useRef<Element | null>(null);
  const asked = useRef(0);
  const act = (next: Omit<Acting, "asked">) => { asker.current = document.activeElement; asked.current += 1; setActing({ ...next, asked: asked.current }); };
  const answered = (one: Acting) => () => {
    if (asked.current !== one.asked) return;
    setActing(null);
    (asker.current as HTMLElement | null)?.focus?.();
  };
  const opener = useRef<HTMLElement | null>(null); // what opened the peek, where the keyboard goes back on close
  // A page chosen in the footer gives the keyboard to the heading once that page has come, so the next row read is the
  // new page's first, never the top of the document.
  const heading = useRef<HTMLHeadingElement>(null);
  const paged = useRef(false);
  // The reader's role, whether Risk splits: the shell's, known before this page was drawn, so the first read is the one
  // the view needs (#444: it was a whole read of its own first), else the first read's.
  const rail = useContext(RailContext);
  const role = useRef<FleetPage["viewer"]["role"] | null>(rail.role ?? null);
  const hand = useRef(rail.fleet);
  hand.current = rail.fleet;
  const list = useRef<HTMLDivElement>(null);
  const narrow = useMedia(NARROW);
  const below = { 1000: useMedia("(width < 1000px)"), 1280: useMedia("(width < 1280px)"), 1440: useMedia("(width < 1440px)") };

  useEffect(() => {
    const follow = () => setQuery(hashQuery());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  // The current view is read again every ten seconds while the tab shows, one read at a time (poll; #87). An answer to an
  // older query is dropped, and the view it answered goes with it, so one query's rows are never shown under another.
  // The view a member's first read already answered as Your apps, kept for the address that read leads to (below).
  const adopted = useRef<{ query: string; view: { page: FleetPage; sections: Section[]; split: boolean } } | null>(null);
  useEffect(() => {
    const ready = adopted.current?.query === query ? adopted.current.view : null;
    adopted.current = null;
    setView(ready);
    // An answer is a whole one, counts and sign-in with its rows, or the page waits on the next read (#447: ten seconds).
    if (ready !== null) { setBanner(ready.page.banner); setTop(ready.page); setFailure(null); }
    // Your apps or All apps, as this reader last chose: a URL scope= wins.
    const kept = keptScope();
    const asked = new URLSearchParams(query);
    if (!asked.has("scope") && !asked.has("owner") && (kept === "team" || kept === "all")) {
      window.history.replaceState(null, "", fleetHref(query, { scope: kept }));
      setQuery(hashQuery());
      return;
    }
    let live = true;
    let skip = ready !== null; // the view is the read just made: the next is ten seconds on
    const { stop } = poll(async () => {
      if (skip) { skip = false; return; }
      try {
        // A cursor from an older link is never sent: the screen pages by number (contracts/routes.md, the fleet read).
        const sent = new URLSearchParams(query);
        sent.delete("cursor");
        if (sent.get("scope") === "all") sent.delete("scope"); // All apps, chosen: to the server, all is the key left out
        const risk = !sent.has("group") && !sent.has("owner") && (sent.get("sort") ?? "risk") === "risk";
        // The Risk view is one read (contracts/routes.md, the fleet read's sections): each group's first 25 and its count.
        const sections = async (scope: string | null) => {
          const one = new URLSearchParams(sent);
          if (scope !== null) one.set("scope", scope);
          one.set("sections", "true");
          one.set("limit", String(SECTION_ROWS));
          one.delete("page");
          const answer = await getFleet(one.toString());
          return { page: answer, split: true, sections: (answer.sections ?? []).map((part) => ({ key: part.group, rows: part.apps, total: part.total })).filter((part) => part.total > 0) };
        };
        const flat = (answer: FleetPage) => ({ page: answer, split: false, sections: [{ key: "all" as const, rows: answer.apps, total: answer.total }] });
        // A member opens on their own apps (the UX review, 2026-12-01: hundreds of rows they can't open), where they have
        // one (stats counts them); All apps stays theirs to choose. With the role known that is the first read itself (#444).
        const unscoped = !sent.has("scope") && !sent.has("owner") && !asked.has("scope");
        let next: { page: FleetPage; sections: Section[]; split: boolean };
        if (role.current === "member" && unscoped && risk) {
          next = await sections("team");
          if (live && next.page.banner === "none" && next.page.stats.apps > 0) {
            hand.current?.read(next.page);
            window.history.replaceState(null, "", fleetHref(query, { scope: "team" }));
            adopted.current = { query: hashQuery(), view: next };
            setQuery(hashQuery());
            return;
          }
          next = flat(await getFleet(sent.toString()));
        } else if (role.current !== null && risk && (role.current === "admin" || sent.get("scope") === "team")) { // every row read whole
          next = await sections(null);
        } else {
          const answer = await getFleet(sent.toString()); // the role unknown, or a flat view
          role.current = answer.viewer.role;
          if (live && unscoped && answer.banner === "none" && answer.viewer.role === "member" && answer.stats.apps > 0) {
            window.history.replaceState(null, "", fleetHref(query, { scope: "team" }));
            setQuery(hashQuery());
            return;
          }
          next = risk && (answer.viewer.role === "admin" || sent.get("scope") === "team") ? await sections(null) : flat(answer);
        }
        role.current = next.page.viewer.role;
        if (live) { setView(next); setBanner(next.page.banner); setTop(next.page); setFailure(null); hand.current?.read(next.page); }
      } catch (err) {
        if (live) { setView(null); setFailure((err as Error).message); }
      }
    }, POLL_MS);
    return () => { live = false; stop(); };
  }, [query]);

  // Needs you's lines, read with the fleet's own from the start, never after it (#444), and again when the counts move or a
  // line is acted on; one person's view has none.
  const [needGen, setNeedGen] = useState(0);
  const [needs, setNeeds] = useState<{ gen: number; read: NeedsRead } | null>(null);
  const counts = useRef<string | null>(null);
  const tiles = top === null ? null : JSON.stringify(top.tiles);
  useEffect(() => {
    if (tiles === null) return;
    if (counts.current !== null && counts.current !== tiles) setNeedGen((n) => n + 1);
    counts.current = tiles;
  }, [tiles]);
  const ownerView = new URLSearchParams(query).has("owner");
  useEffect(() => {
    if (ownerView) return;
    let live = true;
    void readNeeds().then((read) => { if (live) setNeeds({ gen: needGen, read }); });
    return () => { live = false; };
  }, [needGen, ownerView]);
  // The bar, Needs you and the table hold their places with skeletons until the fleet's read and Needs you's have both
  // answered, then come together, so nothing on the page moves when the data lands (#444).
  const settled = useRef(false);
  if (top !== null && (needs !== null || ownerView)) settled.current = true;

  useEffect(() => {
    if (view === null || !paged.current) return;
    paged.current = false;
    heading.current?.focus();
  }, [view]);

  const page = view?.page ?? null;
  const apps = view?.sections.flatMap((one) => one.rows) ?? [];
  const params = new URLSearchParams(query);
  // No filter, only how the list is ordered and paged: an empty answer is an empty fleet, not one that matches nothing.
  const unfiltered = [...params.keys()].every((key) => ["page", "limit", "cursor", "sort"].includes(key));
  // One person's apps is this same read, asked with ?owner=<subject>: the rows are the server's answer either way, and
  // only the presentation of them changes.
  const owner = params.get("owner");
  // The rows a page holds as the server served them: what the address asks for, past 200 clamped to 200.
  const limit = Math.min(Number(params.get("limit")) || PAGE_SIZE, 200);
  // Found in the view the server last answered, never a copy taken at click time: a poll that moves the row moves the
  // peek with it, and an answer without that id leaves no peek.
  const open = apps.find((app) => app.id === selected);
  // Whether people sign in here, from the shell's own read before the first fleet read answers, so the header's controls
  // (Your apps or All apps) are drawn from the first paint and never push the page down when the data lands (#444).
  const signedIn = banner !== null ? banner === "none" : auth === "oidc";
  // A responder off every team reads an app's name, owner and production, and stops or lifts it there (the UX review:
  // their fleet was mostly "—"); a page with a team row on it keeps every column.
  const offTeams = page !== null && page.viewer.role === "responder" && apps.length > 0 && apps.every(reduced);
  // A member's All apps is a directory of what each app is and whose (D1).
  const directory = page !== null && signedIn && page.viewer.role === "member" && params.get("scope") !== "team" && owner === null;
  // An org with no apps: No apps yet comes first, with no bar of zeros and no empty Needs panel above it (the UX review);
  // the org's own needs, an admin's, still show.
  const none = page !== null && unfiltered && apps.length === 0;
  const columns = (directory ? DIRECTORY : offTeams ? COLUMNS.filter(({ key }) => RESPONDER.has(key)) : COLUMNS).filter(({ under }) => under === undefined || !below[under]);
  const height = compact ? 32 : 40;
  const items: Item[] = (view?.sections ?? []).flatMap((section) => [
    ...(view!.split ? [{ kind: "head" as const, section }] : []),
    ...section.rows.map((app) => ({ kind: "row" as const, section, app })),
    ...(view!.split && section.total > section.rows.length ? [{ kind: "more" as const, section }] : []),
  ]);

  // The fleet as a triage list (the big-moves design, D4): j and k move the peek down and up the rows, Space opens or closes
  // it on the row the keys are on, Enter opens that app, Esc closes, / searches, [ and ] go to the previous or next
  // section, ? lists the keys. Only while the keyboard is in the list or its peek (WCAG 2.1.4: a one-letter key works
  // where it is meant), and never while typing; Space and Enter leave a focused link or button to do its own job.
  const onRow = useRef<string | null>(null); // the row the keys are on, kept when the peek closes so Space reopens it
  useEffect(() => { if (selected !== null) onRow.current = selected; }, [selected]);
  const ids = apps.map((app) => app.id);
  const keyed = !narrow && owner === null && ids.length > 0;
  // Every row is drawn (#405: a find in the page finds any app), so the keys scroll the row itself into view.
  const reveal = (id: string) => document.querySelector(`tr[data-app="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  const close = () => { setSelected(null); opener.current?.focus(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!keyed || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.shiftKey && event.key !== "?") return;
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea, [contenteditable]") !== null) return;
    const control = target.closest("a, button, summary") !== null;
    const at = ids.indexOf(selected ?? onRow.current ?? "");
    const go = (id: string | undefined) => {
      event.preventDefault();
      if (id === undefined) return;
      if (selected === null) opener.current = list.current;
      setSelected(id);
      reveal(id);
    };
    const sections = view?.sections ?? [];
    const here = sections.findIndex((one) => one.rows.some((app) => app.id === ids[at]));
    if (event.key === "j") go(ids[Math.min(at + 1, ids.length - 1)]);
    else if (event.key === "k") go(ids[Math.max(at - 1, 0)]);
    else if (event.key === "]") go(sections[Math.min(here + 1, sections.length - 1)]?.rows[0]?.id);
    else if (event.key === "[") go(sections[Math.max(here - 1, 0)]?.rows[0]?.id);
    else if (event.key === "/") { event.preventDefault(); document.querySelector<HTMLInputElement>("input[aria-label='Search apps']")?.focus(); }
    else if (event.key === "?") { event.preventDefault(); setShortcuts((was) => !was); }
    else if (event.key === "Escape" && shortcuts) { event.preventDefault(); setShortcuts(false); }
    else if (event.key === "Escape" && open !== undefined) { event.preventDefault(); close(); }
    else if (control) return;
    else if (event.key === " ") { if (open !== undefined) { event.preventDefault(); close(); } else go(ids[Math.max(at, 0)]); }
    else if (event.key === "Enter" && open !== undefined) { event.preventDefault(); window.location.hash = "#/apps/" + open.id; }
  };
  // A click anywhere on a row opens its peek, except on what the row already links or acts on.
  const peek = (app: FleetRow | Reduced) => (event: MouseEvent<HTMLTableRowElement>) => {
    if ((event.target as HTMLElement).closest("a, button, input, form") !== null) return;
    opener.current = event.currentTarget.querySelector<HTMLButtonElement>("button[aria-label^='Details for']");
    setSelected(app.id);
  };
  const toggleCompact = (on: boolean) => { setCompact(on); try { localStorage.setItem(COMPACT, on ? "1" : "0"); } catch { /* this visit only */ } };

  const row = (app: FleetRow | Reduced) => {
    const needs = app.needs ?? [];
    const cell = (key: string, content: ReactNode) => (
      <td key={key} className="border-b border-border px-2.5 align-middle">
        <span className="flex items-center overflow-hidden whitespace-nowrap">{content}</span>{/* one line: what doesn't fit is cut, the peek says it whole */}
      </td>
    );
    // the id beside it, never cut by the line after it; a name wider than its cell ends in an ellipsis, whole in its title
    const link = <a className="max-w-full shrink-0 truncate font-semibold text-text no-underline hover:underline" href={"#/apps/" + app.id} title={app.name}><Name app={app} /></a>;
    const details = (
      <button type="button" className="grid size-7 place-items-center rounded-[7px] text-text-faint hover:bg-surface" aria-label={"Details for " + app.name} onClick={(event) => { opener.current = event.currentTarget; setSelected(app.id); }}>
        <Icon name="chevron" />
      </button>
    );
    let cells: Record<string, ReactNode>;
    if (directory) {
      cells = { app: link, summary: <span className="text-text-dim">{app.summary || S.noDescription}</span>, owner: <Owner app={app} page={page!} />, ask: reduced(app) ? <Asking app={app} /> : null };
    } else if (reduced(app)) {
      // An app off the reader's teams is its name, owners and where a read-only member opens it; the peek has the rest.
      cells = {
        status: <span className="text-md text-text-dim">{app.access.level === "viewer" ? FLEET.readOnly : FLEET.noAccess}</span>, app: link, version: null, changed: null, details,
        preview: app.envs?.preview === undefined ? DASH : <EnvOpen env={app.envs.preview} name="preview" />,
        prod: <HoldCell app={app} role={page!.viewer.role} act={act}>{app.envs?.prod === undefined ? DASH : <EnvOpen env={app.envs.prod} name="production" />}</HoldCell>,
        owner: <Owner app={app} page={page!} />,
      };
    } else {
      // Beside the name, the line its status gives (D5; the big-moves design, A); red once a row: where the chip is red,
      // the line is grey (the UX review, 2026-12-01).
      const status = app.status ?? UNREAD;
      const line = statusLine(app, status);
      // Cut with an ellipsis where the cell runs out, whole in its title (#453).
      const more = needs.length > 1 ? S.needRowMore.replace("<n>", String(needs.length - 1)) : "";
      const said = line.need !== undefined ? <span className={`ml-2 min-w-0 truncate text-md font-medium ${statusRed(status) ? "text-text-dim" : needInk(line.need)}`} title={`${line.text}${more}`}>{line.text}{more}</span>
        : line.text !== null ? <span className="ml-2 min-w-0 truncate text-md text-text-dim" title={line.text}>{line.text}</span> : <span className="ml-2 min-w-0 truncate text-md text-text-faint" title={app.summary || S.noDescription}>{app.summary || S.noDescription}</span>;
      // An environment's refused calls, in a word beside what it runs, so colour is never the only signal.
      const refused = (env: "preview" | "prod") => {
        const refusing = needs.filter((need) => need.kind === "refused" && need.env === env);
        return refusing.length === 0 ? null : <span className={`text-md font-medium ${needInk(refusing[0]!)}`}>{S.needEnvRefused.replace("<n>", String(refusing.length))}</span>;
      };
      // What runs, then its words (not running, patched, refused) after it on the line, the version too ending in an ellipsis
      // where the cell runs out, whole in its title (#453).
      const runs = (env: "preview" | "prod", name: string) => (
        <span className="flex min-w-0 items-center gap-1.5 [&>span]:min-w-0 [&>span]:truncate">
          <EnvVersion env={app.envs[env]} name={name} /><Patched env={app.envs[env]} />{refused(env)}
        </span>
      );
      cells = {
        status: <span className="flex min-w-0" title={statusLabel({ status, needs, stage: app.latest.stage })}><StatusPill status={status} needs={needs} stage={app.latest.stage} /></span>,
        app: <>{link}{said}</>,
        version: <span className="tnum text-text-dim">{app.latest.package === null ? DASH : version(app.latest.package, app.latest.label)}</span>,
        preview: runs("preview", "preview"),
        // Held, the mark alone: stopping and lifting are the row's peek's, never every row's (the UX review)
        prod: app.hold !== undefined ? <span className="inline-flex items-center gap-1 font-medium text-critical"><Icon name="blocked" size={14} />{S.heldMark}</span>
          : runs("prod", "production"),
        owner: <Owner app={app} page={page!} />,
        changed: <span className="min-w-0 truncate"><Age at={app.latest.since} long /></span>,
        details,
      };
    }
    return (
      <tr key={app.id} data-app={app.id} onClick={directory ? undefined : peek(app)} style={{ height }} className={`${directory ? "" : "cursor-pointer hover:bg-surface-2"} ${selected === app.id ? "bg-surface-2" : ""}`}>
        {columns.map(({ key }) => cell(key, cells[key]))}
      </tr>
    );
  };
  const groupWord = (key: Section["key"]) => (key === "shared" ? FAST.shared : key === "all" ? "" : FAST.groups[key]);
  const showAll = (section: Section) => fleetHref(query, section.key === "shared" ? { scope: "shared", page: null } : { group: section.key, page: null });

  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
      <Rail current="fleet" />
      <main aria-busy={!settled.current && failure === null && owner === null ? true : undefined} className="mx-auto grid max-w-[1280px] min-w-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 px-8 pt-7 pb-24 max-[860px]:px-4 max-[860px]:pt-4">
        {page !== null && page.banner !== "none" && (
          <div className={`flex flex-wrap items-center gap-2.5 rounded-[9px] px-3.5 py-2.5 text-base font-medium ${BANNER[page.banner].tone}`}>
            <Icon name="alert" />
            <span>{BANNER[page.banner].line}</span>
            <a className="ml-auto text-link no-underline hover:underline" href="#/settings/people">Turn on sign-in →</a>
          </div>
        )}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid gap-1">
            <h1 ref={heading} tabIndex={-1} className="text-title font-semibold tracking-tight outline-none">{owner === null ? org : ownerName(apps, owner)}</h1>
            {owner === null && <p className="text-md text-text-dim">{params.get("scope") !== "team" ? (page !== null && page.viewer.role !== "admin" && !offTeams && !none ? FLEET.allScopeMember : "Every app in the org") : page?.viewer.role === "admin" ? "The apps you own or work on. The counts are the whole org's." : "The apps you own or work on"}</p>}
          </div>
          {owner === null && !none && <FleetFilters query={query} signedIn={signedIn} scoped={signedIn && !offTeams} />}
        </div>
        {owner === null && <GetStartedCard />}{/* the reader's checklist while it is open (big move C; #387) */}
        {failure !== null && <p className="text-base text-critical">{failure}</p>}
        {/* What needs doing is the whole fleet's: org counts no filter narrows would read as this person's over their three
            apps, so one person's view leaves it out. */}
        {owner !== null ? (page !== null && <OwnerApps apps={apps} />) : (
          <>
            {!settled.current && failure === null ? (
              <>
                {!(role.current === "member" && params.get("scope") !== "team") && <HealthSkeleton />}
                <NeedsSkeleton />
                {!narrow && <TableSkeleton columns={columns} height={height} />}
              </>
            ) : (
              <>
                {top !== null && !offTeams && !none && !directory && <HealthBar page={top} query={query} />}{/* a responder off every team has no team counts: zeros help no one */}
                {page !== null && <DemoStrip page={{ ...page, apps }} />}
                {top !== null && !(none && (top.org_needs ?? []).length === 0) && <NeedsAttention page={top} read={needs !== null && needs.gen === needGen ? needs.read : null}
                  again={() => setNeedGen((n) => n + 1)} query={query} signedIn={signedIn} lift={(app) => act({ app, kind: "lift" })} />}
              </>
            )}
            {settled.current && page === null && failure === null && !narrow && <TableSkeleton columns={columns} height={height} />}{/* a new view's rows on their way */}
            {settled.current && none && <EmptyFleet admin={page.viewer.role === "admin"} />}
            {settled.current && page !== null && narrow && !none && (
              <ul aria-label="Apps" className="rounded-[10px] border border-border bg-surface">
                {apps.length === 0 ? <li className="px-3.5 py-3 text-text-faint">{unfiltered ? "No apps yet" : "No apps match"}</li>
                  : apps.map((app) => <Card key={app.id} app={app} page={page} act={act} />)}
              </ul>
            )}
            {settled.current && page !== null && !narrow && !none && (
              <div ref={list} role="group" aria-label="Apps" aria-describedby={keyed ? "fleet-keys" : undefined} tabIndex={keyed ? 0 : undefined} onKeyDown={keys}
                className="rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <table className="w-full table-fixed border-separate border-spacing-0 rounded-xl border border-border bg-surface text-base">
                  <thead className="sticky top-0 z-[5]">
                    <tr>{columns.map(({ key, label, width }) => <th key={key} scope="col" className={`${HEAD} ${width} first:rounded-tl-xl last:rounded-tr-xl`}><Head label={label} /></th>)}</tr>
                  </thead>
                  <tbody>
                    {items.length === 0 && <tr><td colSpan={columns.length} className="px-2.5 py-3 text-text-faint">{unfiltered ? "No apps yet" : "No apps match"}</td></tr>}
                    {items.map((item) => item.kind === "row" ? row(item.app)
                      : item.kind === "head" ? (
                        <tr key={`head-${item.section.key}`} style={{ height }}>
                          <th colSpan={columns.length} scope="colgroup" className="border-b border-border bg-bg px-2.5 text-left text-md font-semibold text-text">{groupWord(item.section.key)} · <span className="tnum">{item.section.total.toLocaleString("en-US")}</span></th>
                        </tr>
                      ) : (
                        <tr key={`more-${item.section.key}`} style={{ height }}>
                          <td colSpan={columns.length} className="border-b border-border px-2.5"><a className="text-md font-medium text-link no-underline hover:underline" href={showAll(item.section)}>{FAST.showAll.replace("<n>", item.section.total.toLocaleString("en-US"))}</a></td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-md text-text-dim">
                  {keyed && <p id="fleet-keys">
                    <kbd className={KBD}>j</kbd> <kbd className={KBD}>k</kbd> move · <kbd className={KBD}>Space</kbd> peek · <kbd className={KBD}>Enter</kbd> open the app · <kbd className={KBD}>Esc</kbd> close · <kbd className={KBD}>/</kbd> search · <kbd className={KBD}>?</kbd> shortcuts
                  </p>}
                  <label className="ml-auto flex items-center gap-2"><input type="checkbox" role="switch" checked={compact} onChange={(event) => toggleCompact(event.target.checked)} />{FAST.compact}</label>
                </div>
                {shortcuts && (
                  <div role="dialog" aria-label={FAST.keysTitle} className="fixed top-24 left-1/2 z-30 grid w-[320px] -translate-x-1/2 gap-2 rounded-[10px] border border-border bg-surface p-4 shadow-overlay">
                    <div className="flex items-center"><h2 className="text-lg font-semibold">{FAST.keysTitle}</h2>
                      <button type="button" aria-label="Close" className="ml-auto grid size-7 place-items-center rounded-[7px] text-text-dim hover:bg-surface-2" onClick={() => setShortcuts(false)}><Icon name="close" size={14} /></button></div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-base">
                      {FAST.keys.map(([key, does]) => <div key={key} className="contents"><dt><kbd className={KBD}>{key}</kbd></dt><dd className="text-text-dim">{does}</dd></div>)}
                    </dl>
                  </div>
                )}
                {open !== undefined && <FleetPanel key={open.id} app={open} display={page.viewer.display} close={close}
                  viewer={page.viewer} signedIn={signedIn} lift={(app) => act({ app, kind: "lift" })} act={act} />}
              </div>
            )}
          </>
        )}
        {page !== null && view !== null && !view.split && page.page !== null && (
          <Pager label="Fleet pages" noun={["app", "apps"]} total={page.total} page={page.page} limit={limit}
            go={(to) => {
              const href = fleetHref(hashQuery(), { page: to.page === 1 ? null : String(to.page), limit: to.limit === PAGE_SIZE ? null : String(to.limit), cursor: null });
              if (href === fleetHref(hashQuery(), {})) return; // the page already shown: nothing comes, so nothing takes the keyboard
              paged.current = true;
              window.location.hash = href;
            }} />
        )}
        {acting !== null && <HoldDialog key={acting.asked} acting={acting} now={apps.find((app) => app.id === acting.app.id)} close={answered(acting)} />}
      </main>
    </div>
  );
}
