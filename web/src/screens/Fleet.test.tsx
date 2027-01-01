import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stamp } from "../ui/Age";
import type { AuditPage, FleetPage, FleetRow, Need } from "../api";
import { FLEET, S } from "../strings";
import { needInk } from "../ui/Need";
import { RailContext } from "../ui/Rail";
import { Fleet } from "./Fleet";
import { sectioned } from "./fleet-sections.testing";

const golden = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet/page.json"), "utf8"),
) as FleetPage;
// The org's trail as the app page's golden carries it: the strip reads the same route with no project.
const audit = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/app-page/claims-portal.json"), "utf8")) as { audit: AuditPage[] }).audit[0];

// The server is a function of the query it is sent, its sections answered as the server would (fleet-sections.testing.ts),
// and the trail read answers the golden's first page; the returned reader lists every URL asked for.
function server(answer: (query: URLSearchParams) => unknown, ok = true, status = 200) {
  const fetch = vi.fn(async (url: string) => {
    const query = new URL(url, "http://canyon").searchParams;
    return ({ ok, status, json: async () => (url.startsWith("/api/v1/audit") ? audit : sectioned(answer(query), query)) }) as unknown as Response;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url]) => url);
}

const rows = () => [...document.querySelectorAll<HTMLTableRowElement>("tr[data-app]")];
// The first cell carries the name and, when nobody has reviewed the app, the mark beside it; the
// name is the link, so a row is found by what its link says and never by the whole cell.
const named = (row: HTMLTableRowElement) => row.querySelector("a[href^='#/apps/']")?.textContent;
const names = () => rows().map(named);
const cell = (name: string, column: number) => rows().find((row) => named(row) === name)?.cells[column]?.textContent;

// Each test gets its own browser storage: Node 25's own localStorage global shadows jsdom's and
// answers nothing, so the screen is handed one that behaves the same on every Node.
function storage(refuse = false) {
  const held = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => { if (refuse) throw new Error("denied"); return held.get(key) ?? null; },
    setItem: (key: string, value: string) => { if (refuse) throw new Error("denied"); held.set(key, value); },
  });
}

const answering = (page: unknown) => ({ ok: true, status: 200, json: async () => page }) as unknown as Response;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("the fleet screen", () => {
  // Under Risk the list is the health bar's four sections, each the server's read of its group in the server's order
  // (the big-moves design, D4), headed by its name and count; an empty one is left out.
  it("shows the server's sections in the server's order, a blocked app first", async () => {
    const asked = server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(names()).toEqual(["claims-archive", "claims-portal", "commission-calc", "endorsement-hub", "premium-ledger", "quote-engine", "fnol-intake"]);
    expect(screen.getAllByRole("columnheader").filter((head) => head.getAttribute("scope") === "colgroup").map((head) => head.textContent))
      .toEqual(["Needs a person · 3", "In progress · 1", "Live · 1", "Not deployed · 2"]);
    // one read of every section, 25 rows each (contracts/routes.md, the fleet read's sections), never one a section
    expect(asked().filter((url) => url.includes("sections=true"))).toEqual(["/api/v1/fleet?sections=true&limit=25"]);
    expect(asked().filter((url) => url.includes("group="))).toEqual([]);
    expect([cell("commission-calc", 2), cell("commission-calc", 1)]).toEqual(["v0.9", "Blocked"]); // its status (the big-moves design, A)
    expect(rows().find((row) => named(row) === "claims-archive")!.cells[1]!.querySelector("[title]")?.getAttribute("title")).toBe("Down in production"); // whole where 120px cuts it (#405)
    expect(cell("claims-portal", 4)).toBe("—"); // nothing runs; holding it is the row's peek's, never every row's (the UX review)
    expect(cell("claims-portal", 3)).toBe("v1.3"); // the version preview runs, named as the server names it
    expect(cell("quote-engine", 5)).toBe("No ownerClaim");
    expect(screen.getAllByRole("columnheader").filter((head) => head.getAttribute("scope") === "col").map((head) => head.textContent)).toEqual(["App", "Status", "Version", "Preview", "Production", "Owner", "Changed", ""]); // the last is the row's way into its peek
  });

  // Two people can carry one name, so the link to a person's apps carries the subject: here the
  // second Priya Raman is somebody else, and her apps are not the first one's.
  it("links an owner to their view by subject, never by their display name", async () => {
    const namesake = { kind: "person" as const, subject: "priya.raman@meridian.example", display: "Priya Raman" };
    server(() => ({ ...golden, apps: golden.apps.map((app) => (app.id === "endorsement-hub" ? { ...app, owners: [namesake] } : app)) }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.getAllByRole("link", { name: "Priya Raman" }).map((link) => link.getAttribute("href")))
      .toEqual(["#/fleet?owner=priya%40meridian.example", "#/fleet?owner=priya.raman%40meridian.example"]);
  });


  // The Status column is the app's one status, the server's (contracts/routes.md, *The app's status*; the big-moves design,
  // A), in D5's words, and the line under the name the one that state gives: a need's where a need decides it, a live
  // app's version and its warnings, a never-reviewed app's summary.
  it("says each row's status and the line it gives, in the server's words", async () => {
    server(() => ({ ...golden, apps: golden.apps.map((app) => (app.id === "premium-ledger" ? { ...app, warnings: 2 } : app)) }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    const line = (name: string) => rows().find((row) => named(row) === name)!.cells[0]!.querySelector("a")!.nextElementSibling!.textContent;
    expect(golden.apps.map((app) => [app.name, cell(app.name, 1), line(app.name)])).toEqual([
      ["claims-archive", "Down in production", "Down in production"],
      ["claims-portal", "Blocked", "A secret is in its code"],
      ["commission-calc", "Blocked", "A secret is in its code"],
      ["quote-engine", "Not reviewed yet", "No owner"], // never reviewed is its status alone, no need (#405)
      ["fnol-intake", "Reviewed, not deployed", "No description yet"],
      ["endorsement-hub", "In preview", "v1.0"],
      ["premium-ledger", "Live", "v5.0 · 2 warnings"],
    ]);
  });

  // The words a state's chip says beside it: a working app by its stage, preview's trouble by its need, a live app's newer
  // version, and a state this dashboard doesn't know as Couldn't check, never green.
  it("words each state as its stage, its need or its environments say it", async () => {
    const hub = golden.apps.find((app) => app.id === "endorsement-hub") as FleetRow;
    const ledger = golden.apps.find((app) => app.id === "premium-ledger") as FleetRow;
    const stopped: Need = { kind: "down", env: "preview", rank: 7, since: null, you: true, ask: [], state: "restarting" };
    server(() => ({ ...golden, apps: [
      { ...hub, id: "a1", name: "a1", latest: { ...hub.latest, stage: "building" }, status: { state: "working", env: null }, needs: [] },
      { ...hub, id: "a2", name: "a2", status: { state: "preview_trouble", env: "preview" }, needs: [stopped] },
      { ...ledger, id: "a3", name: "a3", envs: { ...ledger.envs, preview: { ...hub.envs.preview!, package: "pkg_ffff", label: "v5.2" } }, status: { state: "live", env: null } },
      { ...hub, id: "a4", name: "a4", status: { state: "brand_new", env: null } },
      { ...hub, id: "a5", name: "a5", latest: { ...hub.latest, stage: "approved" }, status: { state: "approved", env: null }, needs: [] },
      ...(["awaiting_review", "reviewing"] as const).map((stage, i) => ({ ...ledger, id: `a${6 + i}`, name: `a${6 + i}`, envs: { prod: ledger.envs.prod! }, latest: { ...ledger.latest, package: "pkg_ffff", label: "v5.3", stage }, status: { state: "live" as const, env: null }, needs: [] })),
    ] }));
    window.location.hash = "#/fleet?sort=name"; // one flat page: a state no section names is still a row
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("a1");
    expect(["a1", "a2", "a3", "a4", "a5"].map((name) => cell(name, 1))).toEqual(["Building", "Keeps restarting in preview", "Live", "Couldn't check", "Approved to deploy"]);
    expect(rows().find((row) => named(row) === "a3")!.cells[0]!.textContent).toContain("v5.0 in production · v5.2 in preview, not promoted");
    expect(rows().find((row) => named(row) === "a6")!.cells[0]!.textContent).toContain("v5.3 is waiting for review"); // no review runs (#549)
    expect(rows().find((row) => named(row) === "a7")!.cells[0]!.textContent).toContain("Reviewing v5.3");
    expect(rows().find((row) => named(row) === "a4")!.cells[1]!.innerHTML).not.toContain("text-ok");
  });

  // Below contributor the server answers an app as its name, owners and summary and nothing else,
  // after every row of the viewer's own teams (contracts/routes.md, App teams).
  const nora = { kind: "person", subject: "nora@meridian.example", display: "Nora Lind" };
  const reduced = { id: "pricing-lab", name: "pricing-lab", owners: [nora], owner_groups: [], summary: "Tries new premium curves", claimable: false, access: { level: "none" } };
  const member = { banner: "none", viewer: { display: "Tomas Berg", role: "member", github_logins: [], github_link: false } };

  // A member's All apps is a directory (the big-moves design, D1): what each app is and whose, and the one way to ask for
  // more on a row they can't open whole.
  it("lists a member's All apps as a directory: name, summary, owner and the way to ask", async () => {
    server(() => ({ ...golden, ...member, apps: [...golden.apps, reduced] }));
    window.location.hash = "#/fleet?scope=all";
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("pricing-lab");
    expect(names()).toEqual([...golden.apps.map((app) => app.name), "pricing-lab"]);
    expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["App", "Summary", "Owner", ""]);
    expect([...rows().find((one) => named(one) === "pricing-lab")!.cells].map((one) => one.textContent)).toEqual(["pricing-lab", "Tries new premium curves", "NLNora Lind", S.askForAccess]);
    expect(rows().find((one) => named(one) === "commission-calc")!.cells[3]!.textContent).toBe(""); // theirs already: nothing to ask
    expect(screen.queryByRole("region", { name: "Apps by status" })).toBeNull(); // the counts are their apps', not this list's
  });

  // A member's Your apps (D1): their team apps in the bar's sections, then Shared with you, the apps they read at viewer,
  // read-only; an app they have no access to is in neither.
  const memberPage = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet/member.json"), "utf8")) as FleetPage;
  it("opens a member on their team apps by section, then the apps shared with them", async () => {
    const asked = server(() => memberPage);
    render(<Fleet org="Meridian" />);
    await screen.findByText("claims-portal");
    expect(window.location.hash).toBe("#/fleet?scope=team");
    expect(names()).toEqual(["claims-archive", "broker-portal", "fnol-intake", "claims-portal"]);
    expect(screen.getAllByRole("columnheader").filter((head) => head.getAttribute("scope") === "colgroup").map((head) => head.textContent))
      .toEqual(["In progress · 2", "Not deployed · 1", "Shared with you · 1"]);
    expect(rows().find((one) => named(one) === "claims-portal")!.cells[1]!.textContent).toBe(FLEET.readOnly);
    expect(asked()).toContain("/api/v1/fleet?scope=team&sections=true&limit=25"); // the same one read: Shared with you is its last section
    expect(asked().filter((url) => url.includes("scope=shared"))).toEqual([]);
  });

  // Your apps or All apps is the reader's own, kept in this browser (D16): the next visit opens where they left it, and a
  // link's own scope= wins.
  it("keeps Your apps or All apps as the reader last chose, a link's scope winning", async () => {
    storage();
    server(() => memberPage);
    window.location.hash = "#/fleet?scope=team";
    render(<Fleet org="Meridian" />);
    fireEvent.click(await screen.findByRole("button", { name: "All apps" }));
    expect(localStorage.getItem("canyon.fleet.scope")).toBe("all");
    cleanup();
    window.location.hash = "#/fleet";
    render(<Fleet org="Meridian" />);
    await screen.findByText("quote-engine");
    expect(window.location.hash).toBe("#/fleet?scope=all");
    cleanup();
    window.location.hash = "#/fleet?scope=team";
    render(<Fleet org="Meridian" />);
    await screen.findByText("claims-portal");
    expect(window.location.hash).toBe("#/fleet?scope=team");
  });

  // A row the reader can't open whole asks from the directory, in the words the app page uses (the UX review, 2026-12-01):
  // Ask for access with no access, Ask to join its team read-only. Both send the app's access request, which the server
  // files at the asker's level, and say Asked.
  it("asks for access, or to join its team, from its row, once", async () => {
    const sent = server(() => memberPage);
    window.location.hash = "#/fleet?scope=all";
    render(<Fleet org="Meridian" />);
    await screen.findByText("claims-archive");
    const row = rows().find((one) => named(one) === "quote-engine")!;
    fireEvent.click(within(row).getByRole("button", { name: `${S.askForAccess} quote-engine` }));
    expect(await within(row).findByText(FLEET.asked)).toBeDefined();
    expect(sent()).toContain("/api/v1/projects/quote-engine/access-requests");
    expect(within(row).queryByRole("button", { name: `${S.askForAccess} quote-engine` })).toBeNull();
    const viewer = rows().find((one) => named(one) === "claims-portal")!;
    fireEvent.click(within(viewer).getByRole("button", { name: `${S.askToJoin} claims-portal` }));
    expect(await within(viewer).findByText(FLEET.asked)).toBeDefined();
    expect(sent()).toContain("/api/v1/projects/claims-portal/access-requests");
  });

  // A member's counts are their own apps while the table lists the whole org: the line under the title says both.
  // A responder off every team (the UX review: their fleet was mostly "—"): no tiles, which would all be 0, and the table
  // is what they read and act on — the app, its production with its hold, its owner.
  it("gives a responder off every team no tiles and only the columns they read", async () => {
    const responder = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet/responder.json"), "utf8")) as FleetPage;
    server(() => responder);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("claims-archive");
    expect(document.querySelector("dl")).toBeNull(); // no team, so no counts: zeros help no one
    expect(screen.getByText("Every app in the org")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Your apps" })).toBeNull(); // none of theirs: no scope to choose
    expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["App", "Production", "Owner", ""]);
    expect(rows().find((row) => named(row) === "claims-archive")!.cells[1]!.textContent).toBe(`${S.running}Open production${S.stopProduction}`);
    expect(within(rows().find((row) => named(row) === "claims-archive")!).getByRole("button", { name: "Stop production of claims-archive" })).toBeDefined();
    expect(within(rows().find((row) => named(row) === "claims-portal")!).getByRole("button", { name: "Lift the hold on claims-portal" })).toBeDefined();
  });

  it("says a member's counts are their apps' while the table is every app in the org", async () => {
    server(() => memberPage);
    window.location.hash = "#/fleet?scope=all"; // their choice: they open on their own apps
    render(<Fleet org="Meridian" />);
    expect(await screen.findByText(FLEET.allScopeMember)).toBeDefined();
  });

  // claims-portal is shared with the member read-only: its row opens the app where it runs, and says
  // so in the team's words where it does not — one that stopped opens nothing (contracts/routes.md).
  it("opens a read-only member's app from its row where it runs, on a table and on a phone", async () => {
    server(() => memberPage);
    const { unmount } = render(<Fleet org="Meridian" />);
    await screen.findByText("claims-archive");
    const row = rows().find((one) => named(one) === "claims-portal")!;
    expect(within(row.cells[3]!).getByRole("link", { name: "Open preview" }).getAttribute("href")).toBe("http://claims-portal.preview.localhost:7777");
    expect(cell("claims-portal", 4)).toBe("—");
    unmount();
    const stopped = { ...memberPage, apps: memberPage.apps.map((app) => (app.id === "claims-portal" ? { ...app, envs: { preview: { url: "http://claims-portal.preview.localhost:7777", state: "stopped" } } } : app)) } as FleetPage;
    server(() => stopped);
    const again = render(<Fleet org="Meridian" />);
    await screen.findByText("claims-archive");
    expect(cell("claims-portal", 3)).toBe("Open previewStopped");
    expect(within(rows().find((one) => named(one) === "claims-portal")!.cells[3]!).queryByRole("link")).toBeNull();
    again.unmount();
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    server(() => memberPage);
    render(<Fleet org="Meridian" />);
    const card = (await screen.findAllByRole("link", { name: "claims-portal" }))[0]!.closest("li") as HTMLElement;
    expect(within(card).getByRole("link", { name: "Open preview" }).getAttribute("href")).toBe("http://claims-portal.preview.localhost:7777");
  });

  // claims-archive's prod runs v3.1 while its removal waits on the org: both are said.
  it("says the release a running environment waits on beside what runs there", async () => {
    server(() => memberPage);
    render(<Fleet org="Meridian" />);
    await screen.findByText("claims-archive");
    expect(cell("claims-archive", 4)).toContain("v3.1");
    expect(cell("claims-archive", 4)).toContain(S.removingShort); // the short form: the table's cells stay a line or two (the UX review)
    expect(cell("claims-archive", 4)).not.toContain(S.removingPlatform);
    expect(within(rows().find((row) => named(row) === "claims-archive")!.cells[4]!).getByRole("link").getAttribute("href")).toBe("http://claims-archive.prod.localhost:7777");
  });

  // broker-portal, the contract's app waiting on its first release: its preview says what it waits on, not a link.
  it("draws a row whose preview waits on its first release by the release it waits on", async () => {
    server(() => memberPage);
    render(<Fleet org="Meridian" />);
    await screen.findByText("broker-portal");
    const clock = stamp("2026-09-02T10:00:00Z");
    expect([cell("broker-portal", 4), cell("broker-portal", 3)]).toEqual(["—", `Sent ${clock} · not running yet`]);
  });

  it("draws a fleet of apps the viewer is on no team of, a missing summary said so", async () => {
    server(() => ({ ...golden, ...member, apps: [{ ...reduced, summary: "" }] }));
    window.location.hash = "#/fleet?scope=all";
    render(<Fleet org="Meridian Insurance" />);
    expect(await screen.findByText(S.noDescription)).toBeDefined();
    expect(names()).toEqual(["pricing-lab"]);
  });

  it("shows an owner's app off the viewer's teams as its name and summary in the owner view", async () => {
    window.location.hash = "#/fleet?owner=nora%40meridian.example";
    server(() => ({ ...golden, ...member, apps: [reduced] }));
    render(<Fleet org="Meridian Insurance" />);
    const card = within((await screen.findByRole("link", { name: "pricing-lab" })).closest("li") as HTMLElement);
    expect(card.getByText("Tries new premium curves")).toBeDefined();
    expect(card.queryByText("Production")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nora Lind");
  });

  // The strip is the org's trail, newest first, in the plain words strings.ts gives each action:
  // who did what, and to which app, with no route pattern and no version id in sight.
  // The health bar (the big-moves design, D2): the server's counts by section, whatever page or filter is shown, each a
  // filter, the chosen one its way off; this week's deploys beside it; an admin's exposed secrets in red.
  it("counts the fleet by section from the server's stats, each its filter, on any page and under any filter", async () => {
    const status = { ...golden.stats.status!, down: 40, blocked: 60, working: 7, live: 900, checked: 3 };
    server(() => ({ ...golden, stats: { ...golden.stats, deploys_7d: 3150, production_7d: 288, status }, tiles: { ...golden.tiles, secrets_exposed: 2 }, total: 3, page: 2 }));
    window.location.hash = "#/fleet?stage=blocked&page=2";
    render(<Fleet org="Meridian Insurance" />);
    const bar = within(await screen.findByRole("region", { name: "Apps by status" }));
    expect(bar.getAllByRole("link").map((one) => one.textContent)).toEqual(["100 apps need a person", "In progress 8", "Live 900", "Not deployed 4", "Secrets in code 2"]);
    expect(bar.getByText("3,150 deploys this week · 288 to production")).toBeDefined();
    expect(bar.getByRole("link", { name: "Live 900" }).getAttribute("href")).toBe("#/fleet?stage=blocked&group=live");
    expect(bar.getByRole("link", { name: "Secrets in code 2" }).getAttribute("href")).toBe("#/fleet?tile=secrets_exposed");
    cleanup();
    window.location.hash = "#/fleet?scope=team&group=live";
    server(() => ({ ...golden, ...member, stats: { ...golden.stats, deploys_7d: 1, status } }));
    render(<Fleet org="Meridian Insurance" />);
    const theirs = within(await screen.findByRole("region", { name: "Apps by status" }));
    expect(theirs.getByRole("link", { name: "Live 900" }).getAttribute("href")).toBe("#/fleet?scope=team"); // chosen: its way off
    expect(theirs.getByRole("link", { name: "Live 900" }).getAttribute("aria-current")).toBe("true");
    expect(theirs.queryByText(/Secrets in code/)).toBeNull(); // an admin's alone
    expect(theirs.getByText("1 deploy this week · 0 to production")).toBeDefined();
  });

  // The fleet draws no feed (#444, the owner's review: it loaded first, then the fleet pushed it far down; Audit is the
  // record): no Recent activity, and nothing asked of the trail.
  it("draws no feed and asks nothing of the trail", async () => {
    const sent = server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.queryByRole("region", { name: "Recent activity" })).toBeNull();
    expect(sent().filter((url) => url.startsWith("/api/v1/audit") || url.startsWith("/api/v1/policies"))).toEqual([]);
  });

  // The fleet's reads start together (#444: on the bed they ran one after another, about 3.9s to the first full page): with
  // the reader's role from the shell, the Risk view's one read and Needs you's go out at once, before either answers, and
  // nothing else of the fleet; each answer goes to the rail, which asks nothing of its own here.
  it("starts its reads together, and hands the rail its count", async () => {
    const asked: string[] = [];
    const answers: (() => void)[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      asked.push(url);
      const query = new URL(url, "http://canyon").searchParams;
      return new Promise<Response>((done) => { answers.push(() => done(answering(sectioned(golden, query)))); });
    }));
    const read = vi.fn();
    render(<RailContext value={{ org: "Meridian Insurance", viewer: null, admin: true, role: "admin", fleet: { read } }}><Fleet org="Meridian Insurance" /></RailContext>);
    await waitFor(() => expect(asked.filter((url) => url.startsWith("/api/v1/fleet")).sort()).toEqual(["/api/v1/fleet?needs_you=true&limit=50", "/api/v1/fleet?sections=true&limit=25"].sort()));
    expect(read).not.toHaveBeenCalled(); // nothing answered yet: both out at once
    await act(async () => { for (const answer of answers) answer(); await new Promise((done) => setTimeout(done, 0)); });
    expect(await screen.findByText("commission-calc")).toBeDefined();
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ tiles: golden.tiles }));
    expect(asked.filter((url) => url.startsWith("/api/v1/fleet"))).toHaveLength(2); // no first read to learn the role, no count of the rail's own
  });

  // The header's controls are drawn from the first paint where the shell knows people sign in: at a phone's width Your apps
  // or All apps takes a row of its own, which appearing with the data pushed the page down 42px (#444, the oidc suite at 390).
  it("draws Your apps or All apps before the fleet's read answers, where people sign in", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))); // nothing answers
    render(<Fleet org="Meridian Insurance" auth="oidc" />);
    expect(await screen.findByRole("button", { name: "Your apps" })).toBeDefined();
    expect(screen.getByRole("button", { name: "All apps" })).toBeDefined();
  });

  // Until the fleet's read and Needs you's have both answered, the bar, Needs you and the table hold their places with
  // skeletons, then come together, so nothing moves when the data lands (#444); the page says it is busy meanwhile.
  it("holds each section's place until its data lands, then draws them together", async () => {
    let release: () => void = () => {};
    const waited = new Promise<void>((done) => { release = done; });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const query = new URL(url, "http://canyon").searchParams;
      return query.get("needs_you") === "true" ? waited.then(() => answering(golden)) : answering(sectioned(golden, query));
    }));
    render(<Fleet org="Meridian Insurance" />);
    await waitFor(() => expect(document.querySelector("main")!.getAttribute("aria-busy")).toBe("true"));
    expect(screen.getByText("Checking what needs you…")).toBeDefined(); // Needs you's place
    expect(screen.queryByRole("region", { name: "Apps by status" })).toBeNull(); // the bar waits for Needs you
    expect(screen.queryByText("commission-calc")).toBeNull(); // and so do the rows
    await act(async () => { release(); await waited; });
    expect(await screen.findByRole("region", { name: "Apps by status" })).toBeDefined();
    expect(screen.getByText("commission-calc")).toBeDefined();
    expect(document.querySelector("main")!.hasAttribute("aria-busy")).toBe(false);
  });

  // With the shell's role, a member's first read is already Your apps (#444), and that answer is the page: the bar, Needs
  // you and the rows land with it, never on the skeletons until the read ten seconds on (#447: 11s on the bed). An admin's
  // first read, no scope, lands the same way.
  it.each([
    { role: "member" as const, page: memberPage, row: "claims-portal", read: "/api/v1/fleet?scope=team&sections=true&limit=25" },
    { role: "admin" as const, page: golden, row: "commission-calc", read: "/api/v1/fleet?sections=true&limit=25" },
  ])("shows a $role's first answers as they land, with the shell's role", async ({ role, page, row, read }) => {
    const asked = server(() => page);
    render(<RailContext value={{ org: "Meridian", viewer: null, admin: role === "admin", role, fleet: { read: () => {} } }}><Fleet org="Meridian" auth="oidc" /></RailContext>);
    expect(await screen.findByText(row)).toBeDefined();
    await waitFor(() => expect(document.querySelector("main")!.hasAttribute("aria-busy")).toBe(false));
    expect(screen.queryByText("Checking what needs you…")).toBeNull();
    expect(asked().filter((url) => url.includes("sections=true"))).toEqual([read]); // the one read, never a second to show it
  });

  // Pagination once showed no total, no page count and no page size.
  it("says where the page sits in the server's total and asks for exactly the page pressed", async () => {
    const sent = server((query) => ({ ...golden, total: 1284, page: Number(query.get("page") ?? 1) }));
    window.location.hash = "#/fleet?sort=changed&stage=blocked"; // one flat list: Risk's sections each show 25, then Show all
    render(<Fleet org="Meridian Insurance" />);
    const pages = within(await screen.findByRole("navigation", { name: "Fleet pages" }));
    expect(pages.getByText(/of 1,284 apps/).textContent).toBe("1–50 of 1,284 apps · Page 1 of 26");
    fireEvent.click(pages.getByRole("button", { name: "Page 26" }));
    await waitFor(() => expect(sent()).toContain("/api/v1/fleet?sort=changed&stage=blocked&page=26"));
    expect((await screen.findByText(/of 1,284 apps/)).textContent).toBe("1,251–1,284 of 1,284 apps · Page 26 of 26");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })); // the keyboard goes to the top of the new page
    fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), { target: { value: "200" } });
    await waitFor(() => expect(sent()).toContain("/api/v1/fleet?sort=changed&stage=blocked&page=7&limit=200")); // row 1,251 is on page 7 at 200 a page
    await screen.findByText(/^1,201–1,284 of 1,284 apps/);
    fireEvent.click(screen.getByRole("button", { name: "First" }));
    expect(window.location.hash).toBe("#/fleet?sort=changed&stage=blocked&limit=200"); // the first page is the key left out
  });

  // The page already shown asks nothing, so the next poll must not pull the keyboard to the heading.
  it("leaves the keyboard where it is when the page already shown is pressed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server(() => ({ ...golden, total: 1284, page: 1 }));
    window.location.hash = "#/fleet?sort=changed";
    render(<Fleet org="Meridian Insurance" />);
    const pages = within(await screen.findByRole("navigation", { name: "Fleet pages" }));
    fireEvent.click(pages.getByRole("button", { name: "Page 1" }));
    const search = screen.getByRole("searchbox");
    search.focus();
    await vi.advanceTimersByTimeAsync(2500);
    expect(document.activeElement).toBe(search);
  });

  it("reads an older link's cursor as the first page, with its footer", async () => {
    const sent = server((query) => ({ ...golden, total: 120, page: query.has("cursor") ? null : 1 }));
    window.location.hash = "#/fleet?sort=changed&stage=blocked&cursor=c_after_premium";
    render(<Fleet org="Meridian Insurance" />);
    expect((await screen.findByText(/of 120 apps/)).textContent).toBe("1–50 of 120 apps · Page 1 of 3");
    expect(sent()).toContain("/api/v1/fleet?sort=changed&stage=blocked");
  });

  it("reads the page the server served, never the one the address asked for", async () => {
    server(() => ({ ...golden, total: 120, page: 3 }));
    window.location.hash = "#/fleet?sort=changed&page=40";
    render(<Fleet org="Meridian Insurance" />);
    expect((await screen.findByText(/of 120 apps/)).textContent).toBe("101–120 of 120 apps · Page 3 of 3");
  });



  it("drops an answer to a query the screen has already left", async () => {
    let release: (page: unknown) => void = () => {};
    const blocked = { ...golden, apps: golden.apps.filter((app) => app.id === "claims-portal") };
    vi.stubGlobal("fetch", vi.fn((url: string) => url.includes("q=slow")
      ? new Promise((resolve) => { release = (page) => resolve(answering(page)); })
      : Promise.resolve(answering(url.startsWith("/api/v1/audit") ? audit : blocked))));
    window.location.hash = "#/fleet?sort=changed&q=slow";
    render(<Fleet org="Meridian Insurance" />);
    window.location.hash = "#/fleet?sort=changed&tile=blocked";
    await waitFor(() => expect(names()).toEqual(["claims-portal"]));
    await act(async () => { release(golden); await new Promise((done) => setTimeout(done, 0)); });
    expect(names()).toEqual(["claims-portal"]);
  });

  // The fleet read costs seconds on a large fleet (#87): the table is read again every ten seconds, never two seconds after
  // each answer, which kept one read always in flight; none while the tab is hidden; Needs you's lines only when the
  // counts move.
  it("reads the fleet again every ten seconds, and not while the tab is hidden", async () => {
    vi.useFakeTimers();
    const sent = server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    const table = () => sent().filter((url) => url.startsWith("/api/v1/fleet") && !url.includes("needs_you")).length;
    const needs = () => sent().filter((url) => url.includes("needs_you")).length;
    await vi.advanceTimersByTimeAsync(100);
    const first = table();
    await vi.advanceTimersByTimeAsync(9_800);
    expect([table(), needs()]).toEqual([first, 1]); // nothing again inside ten seconds
    await vi.advanceTimersByTimeAsync(20_200);
    expect([table(), needs()]).toEqual([first + 3, 1]); // the sections' one read at 10, 20 and 30 seconds; the counts never moved
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(table()).toBe(first + 3);
    hidden.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(100);
    expect(table()).toBe(first + 4); // shown again, read at once
  });

  it("stops asking the server once the screen is gone", async () => {
    vi.useFakeTimers();
    const sent = server(() => golden);
    const { unmount } = render(<Fleet org="Meridian Insurance" />);
    await vi.advanceTimersByTimeAsync(10_000);
    // at once the fleet (which, with no shell here, says the reader's role), its sections' one read, Needs you's lines and
    // the reader's Get started checklist; ten seconds on the sections again
    expect(sent()).toHaveLength(5);
    unmount();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent()).toHaveLength(5);
  });

  for (const [banner, shown, hidden] of [
    ["loopback", S.bannerLoopback, S.bannerExposed],
    ["exposed", S.bannerExposed, S.bannerLoopback],
  ] as const) {
    it(`shows the ${banner} banner when the server says ${banner}`, async () => {
      server(() => ({ ...golden, banner }));
      render(<Fleet org="Meridian Insurance" />);
      expect(await screen.findByText(shown)).toBeDefined();
      expect(screen.queryByText(hidden)).toBeNull();
    });
  }

  // The two D5 lines say the host has no auth. On one that has, neither shows; the rail names the
  // person (ui/Rail.test.tsx).
  it("shows no demo line when the server says none", async () => {
    server(() => ({ ...golden, banner: "none", viewer: { display: "Dana Whitfield", role: "member", github_logins: [], github_link: false } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.queryByText(S.bannerLoopback)).toBeNull();
    expect(screen.queryByText(S.bannerExposed)).toBeNull();
  });

  // The no-auth sentence is a banner above everything, with the way out beside it.
  it("puts the no-auth sentence in a banner above the page, with the way to turn sign-in on", async () => {
    server(() => ({ ...golden, banner: "exposed" }));
    render(<Fleet org="Meridian Insurance" />);
    const banner = (await screen.findByText(S.bannerExposed)).parentElement as HTMLElement;
    expect(banner.className).toContain("text-critical");
    expect(within(banner).getByRole("link", { name: "Turn on sign-in →" }).getAttribute("href")).toBe("#/settings/people");
  });






  // On a phone each app is a two-line card: its name and review, then what runs and who owns it.
  // What runs now, never what the last deploy recorded: the golden's claims-archive prod has
  // stopped, so its cell says so and opens nothing, its card never says it runs, and it is not counted in production.
  it("says a stopped app stopped wherever the fleet shows it, and never counts it as running", async () => {
    server(() => golden);
    const { unmount } = render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("claims-archive");
    expect(cell("claims-archive", 4)).toBe("v3.1Stopped");
    expect(within(rows().find((row) => named(row) === "claims-archive")!.cells[4]!).queryByRole("link")).toBeNull();
    expect(cell("premium-ledger", 4)).toBe("v5.0");
    unmount();
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    render(<Fleet org="Meridian Insurance" />);
    const card = (await screen.findAllByRole("link", { name: "claims-archive" }))[0]!.closest("li") as HTMLElement;
    expect(card.textContent).toContain("Production v3.1: stopped");
  });

  // One Canyon could not check may well run: it keeps its way to open it, says it could not check,
  // and stays in the production count, which only a stopped app leaves.
  it("keeps an app Canyon could not check openable and in production", async () => {
    const unchecked = { ...golden, apps: golden.apps.map((app) => (app.id === "premium-ledger" ? { ...app, envs: { prod: { ...(app as FleetRow).envs.prod, state: "unknown" } } } : app)) } as FleetPage;
    server(() => unchecked);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    expect(cell("premium-ledger", 4)).toBe("v5.0Couldn't check whether it runs");
    expect(within(rows().find((row) => named(row) === "premium-ledger")!.cells[4]!).getByRole("link").getAttribute("href")).toBe("http://premium-ledger.prod.localhost:7777");
  });

  it("draws each app as a card on a phone", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    const card = (await screen.findAllByRole("link", { name: "claims-portal" }))[0]!.closest("li") as HTMLElement; // the first: the activity below names it too
    expect(screen.queryByRole("table")).toBeNull();
    expect(card.textContent).toBe("claims-portalBlockedv1.4 · Preview runs v1.3 · Dana Whitfield"); // an admin's card: holding is the app page's, never the card's (the UX review)
  });

  // A phone's card says what the table says (the UX review): the platform's state in the short form, never that
  // production runs what the platform hasn't reported, and a reduced card the reader's level with Ask to join.
  it("says on a phone's card what the table says of the platform, and the reader's level on a reduced one", async () => {
    vi.setSystemTime(new Date("2026-09-02T12:00:00Z"));
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    server(() => memberPage);
    window.location.hash = "#/fleet?scope=all";
    render(<Fleet org="Meridian" />);
    const card = async (name: string) => (await screen.findAllByRole("link", { name }))[0]!.closest("li") as HTMLElement;
    const clock = stamp;
    const archive = (await card("claims-archive")).textContent!;
    expect(archive).toContain(`Production v3.1: being removed, not reported since ${clock("2026-09-02T11:29:12Z")}`);
    expect(archive).not.toContain("Production runs");
    expect(archive).toContain("Tomas Neri · Owner · shared with 2"); // the reader's place, as the peek says it
    expect((await card("fnol-intake")).textContent).toContain("Marcus Bell · Contributor · shared with 2");
    expect((await card("broker-portal")).textContent).toContain(`Preview: sent ${clock("2026-09-02T10:00:00Z")} · not running yet`);
    expect(within(await card("claims-portal")).getByText(FLEET.readOnly)).toBeDefined();
    expect(within(await card("claims-portal")).getByRole("button", { name: `${S.askToJoin} claims-portal` })).toBeDefined();
    expect(within(await card("quote-engine")).getByText(FLEET.noAccess)).toBeDefined();
  });

  // A click on a row opens its panel; a click on what the row links or acts on does only that.
  it("opens the panel from a click on the row, never from a click on its links", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    const portal = rows().find((row) => named(row) === "claims-portal")!;
    fireEvent.click(within(portal).getByRole("link", { name: "claims-portal" }));
    expect(screen.queryByRole("complementary", { name: "Details for claims-portal" })).toBeNull();
    fireEvent.click(portal.cells[2]!);
    expect(screen.getByRole("complementary", { name: "Details for claims-portal" })).toBeDefined();
  });

  // Below contributor a row is name, owners and summary, whatever else arrives with it; a phone card
  // says the same and no more.
  it("draws a reduced row as a card with its summary and owner and nothing of the team's", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    server(() => ({ ...golden, ...member, apps: [reduced] }));
    window.location.hash = "#/fleet?scope=all";
    render(<Fleet org="Meridian Insurance" />);
    const card = (await screen.findByRole("link", { name: "pricing-lab" })).closest("li") as HTMLElement;
    expect(card.textContent).toBe(`pricing-labTries new premium curves · Nora Lind${FLEET.noAccess}${S.askForAccess}`); // the reader's level, as the peek says it
  });

  it("offers an admin Assign on an ownerless row off their teams, and a member only Claim", async () => {
    const orphan = { ...reduced, owners: [], claimable: true };
    for (const [role, assign] of [["member", false], ["admin", true]] as const) {
      window.location.hash = "#/fleet?scope=all&sort=name"; // one flat list, every row in it
      server(() => ({ ...golden, banner: "none", viewer: { display: "Tomas Berg", role, github_logins: [], github_link: false }, apps: [orphan], tiles: { secrets_exposed: 0, blocked: 0, approved: 0, never_reviewed: 0, unowned: 0, failed: 0, refused: 0 } }));
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      await screen.findByText("pricing-lab");
      expect(screen.getByRole("button", { name: "Claim pricing-lab" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Assign an owner to pricing-lab" }) !== null).toBe(assign);
      unmount();
    }
  });

  // A section past 25 rows ends in Show all, its group's own flat view (the big-moves design, D4).
  it("ends a section past 25 rows with Show all, its group's view", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...(golden.apps.find((app) => app.id === "premium-ledger") as FleetRow), id: `live-${i}`, name: `live-${i}` }));
    server(() => ({ ...golden, apps: [...golden.apps, ...many] }));
    render(<Fleet org="Meridian Insurance" />);
    const all = await screen.findByRole("link", { name: "Show all 31" });
    expect(all.getAttribute("href")).toBe("#/fleet?group=live");
    expect(screen.getByText("Live ·", { exact: false }).textContent).toBe("Live · 31");
    expect(rows().filter((row) => named(row)?.startsWith("live-") || named(row) === "premium-ledger")).toHaveLength(25);
    expect(screen.getAllByRole("link", { name: /^Show all/ })).toHaveLength(1); // the other sections fit
  });

  // The id beside a name only where another app the reader sees carries the same name (name_shared; D4).
  it("names an app's id only where another app shares its name", async () => {
    server(() => ({ ...golden, apps: golden.apps.map((app) => ({ ...app, name_shared: app.id === "claims-portal" })) }));
    window.location.hash = "#/fleet?sort=name";
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(names()).toContain("claims-portalclaims-portal");
    expect(names()).toContain("commission-calc");
  });

  // Rows are one height, 40px or 32px compact, kept per reader without a "Saved." (D4, D16).
  it("draws compact rows when the reader asks, and keeps the choice", async () => {
    storage();
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(rows()[0]!.style.height).toBe("40px");
    fireEvent.click(screen.getByRole("switch", { name: "Compact rows" }));
    expect(rows()[0]!.style.height).toBe("32px");
    expect(localStorage.getItem("canyon.fleet.compact")).toBe("1");
    expect(screen.queryByText("Saved.")).toBeNull();
    cleanup();
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(rows()[0]!.style.height).toBe("32px");
  });

  // Every row is in the page, however long (#405: a capture of the whole page, and a find in it, missed every row past the
  // window): 200 rows on one page, the first and the last among them.
  it("draws every row of a long page, so a find in the page finds any app", async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ ...(golden.apps[6] as FleetRow), id: `app-${i}`, name: `app-${i}` }));
    server(() => ({ ...golden, apps: many, total: 200, page: 1 }));
    window.location.hash = "#/fleet?sort=name&limit=200";
    const box = vi.spyOn(HTMLTableSectionElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -4000, height: 8000 } as DOMRect); // scrolled far down
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("app-100");
    expect(screen.getByText("app-0")).toBeDefined();
    expect(screen.getByText("app-199")).toBeDefined();
    expect(rows()).toHaveLength(200);
    box.mockRestore();
  }, 20_000); // 200 whole rows in jsdom

  // The keys (D4): / searches, ] and [ go to the next and previous section, ? lists the keys, Esc closes the list.
  it("searches on /, moves by section on [ and ], and lists the keys on ?", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    const list = screen.getByRole("group", { name: "Apps" });
    fireEvent.keyDown(list, { key: "]" });
    expect(screen.getByRole("complementary", { name: "Details for claims-archive" })).toBeDefined(); // from nowhere: the first section's first
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "]" });
    expect(screen.getByRole("complementary", { name: "Details for endorsement-hub" })).toBeDefined(); // In progress' first
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "]" });
    expect(screen.getByRole("complementary", { name: "Details for premium-ledger" })).toBeDefined();
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "[" });
    expect(screen.getByRole("complementary", { name: "Details for endorsement-hub" })).toBeDefined();
    fireEvent.keyDown(list, { key: "?", shiftKey: true });
    const keys = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(keys).getAllByRole("definition").map((one) => one.textContent)).toEqual(["Move", "Peek", "Open the app", "Close", "Search", "Previous or next section", "Shortcuts"]);
    fireEvent.keyDown(list, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    fireEvent.keyDown(list, { key: "/" });
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search apps" }));
  });

  // The reader's Get started checklist heads the fleet while a required step is open and they haven't dismissed it (big
  // move C, #387; the big-moves design, D), above the health bar; done or dismissed, nothing.
  it("heads the fleet with the reader's open checklist, and nothing once it's done or dismissed", async () => {
    const started = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/getting-started/meridian.json"), "utf8")) as { admin: { steps: { id: string; done: boolean }[]; dismissed: boolean } }).admin;
    for (const [read, shown] of [[started, true], [{ ...started, dismissed: true }, false], [{ ...started, steps: started.steps.map((step) => ({ ...step, done: true })) }, false]] as const) {
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const query = new URL(url, "http://canyon").searchParams;
        return answering(url === "/api/v1/getting-started" ? read : url.startsWith("/api/v1/audit") ? audit : sectioned(golden, query));
      }));
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      const bar = await screen.findByRole("region", { name: "Apps by status" });
      const card = screen.queryByRole("region", { name: "Get Canyon ready · 3 of 6" });
      expect(card !== null).toBe(shown);
      if (card !== null) expect(card.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      unmount();
    }
  });

  it("heads the fleet with the org's name", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Meridian Insurance");
  });

  // The golden's first blocked row is the spec's claims-portal, the story's hero: the strip names
  // whatever the server put first, and never sorts for itself.
  for (const banner of ["loopback", "exposed"] as const) {
    it(`points a visitor on a ${banner} host at the server's first blocked app`, async () => {
      server(() => ({ ...golden, banner }));
      render(<Fleet org="Meridian Insurance" />);
      const link = await screen.findByRole("link", { name: "Open claims-portal →" });
      expect(link.getAttribute("href")).toBe("#/apps/claims-portal");
      expect(link.parentElement?.textContent).toContain("Start here: claims-portal v1.4 is blocked.");
    });
  }

  // The tour (#2696): commission-calc, blocked on a seeded row nothing was ever deployed from, comes first by
  // risk, but the visitor can't pull it or fix it. The strip names the first blocked app that is deployed.
  it("points past a blocked app nothing was deployed from, at the first blocked app that is deployed", async () => {
    const portal = golden.apps.find((app) => app.id === "claims-portal")!;
    const calc = golden.apps.find((app) => app.id === "commission-calc")!;
    server(() => ({ ...golden, banner: "loopback", apps: [calc, portal, ...golden.apps.filter((app) => app !== calc && app !== portal)] }));
    render(<Fleet org="Meridian Insurance" />);
    const link = await screen.findByRole("link", { name: "Open claims-portal →" });
    expect(link.parentElement?.textContent).toContain("Start here: claims-portal v1.4 is blocked.");
  });

  // Once the tour's fix passed, the only blocked app is one nothing was deployed from: no strip, and
  // Needs you still lists it.
  it("shows no strip when no blocked app is deployed", async () => {
    const passed = golden.apps.map((app) => (app.id === "claims-portal" && "latest" in app ? { ...app, latest: { ...app.latest, stage: "passed" as const } } : app));
    server(() => ({ ...golden, banner: "loopback", apps: passed }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.queryByText(/Start here/)).toBeNull();
  });

  it("shows no demo strip to someone signed in to their company's host", async () => {
    server(() => ({ ...golden, banner: "none", viewer: { display: "Dana Whitfield", role: "member", github_logins: [], github_link: false } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.queryByText(/Start here/)).toBeNull();
  });

  it("remembers a dismissed strip", async () => {
    storage();
    server(() => golden);
    const { unmount } = render(<Fleet org="Meridian Insurance" />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Start here/)).toBeNull();
    unmount();
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(screen.queryByText(/Start here/)).toBeNull();
  });

  it("still draws the strip and dismisses it when storage refuses", async () => {
    storage(true);
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Start here/)).toBeNull();
  });

  it("never puts the machine's words on screen", async () => {
    server(() => golden);
    const { container } = render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(container.textContent).not.toMatch(/pkg_|package|receipt|stage|fingerprint/i);
  });

  // An org with no apps reads the two ways to add one, never a bare "No apps yet" (the UX review): the CLI, with the
  // panel that connects an agent, and GitHub; an admin is pointed at connecting GitHub and at the rules, a member is not.
  it("says how to add the first app when there is none, the admin's links where they are an admin's", async () => {
    server(() => ({ ...golden, apps: [], total: 0 }));
    const { unmount } = render(<Fleet org="Meridian Insurance" />);
    const empty = within(await screen.findByRole("region", { name: FLEET.emptyTitle }));
    expect(empty.getByRole("link", { name: FLEET.emptyCliLink }).getAttribute("href")).toBe("#/connect"); // straight to Connect an agent (the big-moves design, D)
    expect(screen.queryByRole("region", { name: "Apps by status" })).toBeNull(); // no bar and no Needs panel: No apps yet comes first (the UX review)
    expect(screen.queryByText(/^Nothing needs you/)).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull(); // nothing to search, filter or sort yet
    expect(screen.queryByRole("button", { name: /Filter/ })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(empty.getByRole("link", { name: FLEET.emptyGitHubLink }).getAttribute("href")).toBe("#/settings/github");
    expect(empty.getByRole("link", { name: FLEET.emptyRulesLink }).getAttribute("href")).toBe("#/guardrails");
    unmount();
    server(() => ({ ...golden, ...member, apps: [], total: 0, stats: { ...golden.stats, apps: 0, passed: 0 } })); // no apps: none of them theirs
    render(<Fleet org="Meridian Insurance" />);
    const theirs = within(await screen.findByRole("region", { name: FLEET.emptyTitle }));
    expect(theirs.getByText(FLEET.emptyGitHubMember)).toBeDefined();
    expect(screen.queryByText(FLEET.allScopeMember)).toBeNull(); // no counts on the page
    expect(screen.getByText("Every app in the org")).toBeDefined();
    expect(theirs.queryByRole("link", { name: FLEET.emptyGitHubLink })).toBeNull();
    expect(theirs.queryByRole("link", { name: FLEET.emptyRulesLink })).toBeNull();
  });

  // The org's own needs, which no app carries, still show over an org with no apps.
  it("keeps the org's own needs above No apps yet", async () => {
    server(() => ({ ...golden, apps: [], total: 0, org_needs: [{ kind: "licence", env: null, rank: 2, since: "2026-11-01T00:00:00Z", you: true, ask: [], licence: "lapsed" }] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: FLEET.emptyTitle });
    expect(screen.getByRole("heading", { name: /^Needs (attention|you)/ })).toBeDefined();
    expect(screen.queryByText(/^Nothing needs you/)).toBeNull();
  });

  it("says no app matches a filter that matches none, without the first-app guide", async () => {
    window.location.hash = "#/fleet?stage=blocked";
    server(() => ({ ...golden, apps: [], total: 0 }));
    render(<Fleet org="Meridian Insurance" />);
    expect(await screen.findByText("No apps match")).toBeDefined();
    expect(screen.queryByRole("region", { name: FLEET.emptyTitle })).toBeNull();
  });

  it("says why when the read fails, and shows no fleet it cannot vouch for", async () => {
    server(() => null, false, 503);
    render(<Fleet org="Meridian Insurance" />);
    expect(await screen.findByText("GET /api/v1/fleet answered 503")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  // Who reads the pods' check-in on the fleet (design/PERMISSIONS.md; #2455): claims-archive's owner reads it on
  // the team row, its pods last seen at 11:29, half an hour before noon; a read-only member reads it where the
  // row carries seen_at; a member with no access to quote-engine reads its name, owner and summary and no environment.
  it("says where the org's pods stopped checking in to whoever reads the environment, and to nobody else", async () => {
    vi.setSystemTime(new Date("2026-09-02T12:00:00Z"));
    const seen = "2026-09-02T11:29:12Z";
    const clock = stamp(seen);
    const line = `not reported since ${clock}`; // the table's short form; the pane and the app page say it whole
    const page = { ...memberPage, apps: memberPage.apps.map((app) => (app.id === "claims-portal" ? { ...app, envs: { preview: { url: "http://claims-portal.preview.localhost:7777", seen_at: seen } } } : app)) } as FleetPage;
    server(() => page);
    render(<Fleet org="Meridian" />);
    await screen.findByText("claims-archive");
    const row = (name: string) => rows().find((one) => named(one) === name)!;
    expect(within(row("claims-archive")).getByText(line).closest("span")?.className).toContain("text-amber");
    expect(row("claims-archive").cells[4]!.textContent).toContain(`v3.1 · ${line}`);
    expect(row("claims-archive").cells[4]!.querySelector(".rounded-full")?.className).toContain("bg-amber"); // never the running dot on what the platform hasn't reported
    expect(row("claims-portal").cells[3]!.textContent).toBe(`Open preview · ${line}`);
    expect(rows().find((one) => named(one) === "quote-engine")).toBeUndefined(); // no access: in neither of Your apps' parts
  });

  // design/PATCHING.md §8: no new column. A row read whole says under the version when Canyon's patch reached
  // the environment, or that a fix waits for the reader, linked to its approval; a reduced row carries no patch.
  it("says a patch under the version on a team row, and nothing on a reduced row", async () => {
    const patch = (state: string, extra = {}) => ({ state, since: "2026-10-10T09:00:00Z", identity: "sha256:" + "5f".repeat(32), ...extra });
    const page = {
      ...golden,
      apps: golden.apps.map((app) => {
        if (app.id === "claims-portal") return { ...app, envs: { preview: { ...(app as FleetRow).envs.preview, patch: patch("patched_preview") } } };
        if (app.id === "claims-archive") return { ...app, envs: { prod: { ...(app as FleetRow).envs.prod, patch: patch("patched") } } };
        if (app.id === "premium-ledger") return { ...app, envs: { prod: { ...(app as FleetRow).envs.prod, patch: patch("asked", { approval: "K7QF-2M9X" }) } } };
        if (app.id === "endorsement-hub") return { id: app.id, name: app.name, owners: app.owners, owner_groups: [], summary: app.summary, claimable: false, access: { level: "viewer" },
          envs: { preview: { url: "http://endorsement-hub.preview.localhost:7777", state: "running", patch: patch("patched_preview") } } };
        return app;
      }),
    } as FleetPage;
    server(() => page);
    window.location.hash = "#/fleet?sort=name"; // one flat list, the reduced row in it
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    expect(cell("claims-portal", 3)).toBe(`v1.3patched by Canyon · ${stamp("2026-10-10T09:00:00Z")}`);
    expect(cell("claims-archive", 4)).toContain("patched by Canyon · 10 Oct");
    const waiting = within(rows().find((row) => named(row) === "premium-ledger")!).getByRole("link", { name: "fix ready for production" });
    expect(waiting.getAttribute("href")).toBe("#/approve?code=K7QF-2M9X");
    expect(waiting.className).toContain("text-amber");
    expect(rows().find((row) => named(row) === "endorsement-hub")!.textContent).not.toContain("patched by Canyon");
    expect(cell("commission-calc", 3)).toBe("—"); // nothing deployed: no line
  });
});

// What needs a person (design/EXPERIENCE.md D15; contracts/routes.md, *What needs a person*; #2724): one line a need of the
// rows needs_you selects, in the server's order, each its fix where the reader may act and who acts where they can't.
describe("what needs a person, on the fleet", () => {
  const none = { secrets_exposed: 0, blocked: 0, approved: 0, never_reviewed: 0, unowned: 0, failed: 0, refused: 0, needs_you: 0 };
  const box = () => within(screen.getByRole("region", { name: "Needs you" }));
  const items = () => box().queryAllByRole("listitem").map((one) => one.textContent);
  // A row's status as the server derives it from its first need ranked 1 to 8 (contracts/routes.md, *The app's status*),
  // else one no need decides: the row's chip agrees with its needs.
  const decided = (needs: Need[]): FleetRow["status"] => {
    const n = needs.find((one) => one.rank <= 8 && !["blocked_prod", "will_refuse"].includes(one.kind));
    if (n === undefined) return { state: "checked", env: null };
    if (["down", "refused", "refused_code"].includes(n.kind)) return n.env === "prod" ? { state: n.kind === "down" ? "down" : "refused", env: "prod" } : { state: "preview_trouble", env: "preview" };
    return { state: ({ held: "held", secret: "blocked", blocked: "blocked", unchecked: "blocked", approval: "waiting", patch: "waiting", failed: "didnt_deploy" } as Record<string, string>)[n.kind] ?? "checked", env: n.kind === "held" ? "prod" : null };
  };
  const app = (id: string, needs: Need[], extra: Partial<FleetRow> = {}) => ({ ...(golden.apps[0] as FleetRow), id, name: id, last_run: `gr_${id}`, needs, status: decided(needs), ...extra });
  const refused = (over: Partial<Need> = {}): Need => ({ kind: "refused", env: "prod", rank: 3, since: "2026-11-08T09:00:00Z", you: true, ask: [], destination: "api.stripe.com", refusals: 14,
    last_refused_at: new Date(Date.now() - 2 * 60_000).toISOString(), other_calls: 212, held: false, ...over });
  // A server that answers the reads with page, records every call with its method, and answers the rest 204.
  // pending: a write's Canyon-Egress-Pending, by its method and URL (#2789)
  // held: a write whose answer waits for the test, by its method and URL (#2789)
  function host(page: (query: URLSearchParams) => unknown, pending: Record<string, string> = {}, held: Record<string, Promise<void>> = {}) {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      await held[`${method} ${url}`];
      const left = pending[`${method} ${url}`];
      if (method !== "GET") return { ok: true, status: 204, json: async () => null, headers: new Headers(left === undefined ? {} : { "Canyon-Egress-Pending": left }) } as unknown as Response;
      const query = new URL(url, "http://canyon").searchParams;
      const out = url.startsWith("/api/v1/audit") ? audit : sectioned(page(query), query);
      return out instanceof Promise || (out !== null && typeof out === "object" && "ok" in out) ? out as Response : answering(out);
    }));
    return calls;
  }

  // A version its secret blocks is the secret's line alone: the server lists no blocked need beside it.
  it("lists each need of the rows that need someone, most urgent first", async () => {
    const calls = host(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(items()).toEqual([
      "claims-archive is down in production. Its last log lines, on its page, say why. Fix the cause, deploy to preview, then promote.Open the app",
      "2 apps have a secret in their code", // two apps of one kind: one line (the big-moves design, D3)
      "quote-engine has no owner.Claim it.Claim",
    ]));
    expect(calls).toContain("GET /api/v1/fleet?needs_you=true&limit=50");
    fireEvent.click(box().getByRole("button", { name: "2 apps have a secret in their code" }));
    expect(box().getByRole("link", { name: "Open review: claims-portal" }).getAttribute("href")).toBe("#/apps/claims-portal?run=gr_8f2a");
  });

  // Needs you counts what the rail counts, tiles.needs_you, in its heading; while its own read of the lines is out it says so,
  // never a count of more with no lines above it (#405: the capture beat the read, about a second on the bed).
  it("heads Needs you with the rail's count, and says it is checking until its lines come", async () => {
    let release: () => void = () => {};
    const waited = new Promise<void>((done) => { release = done; });
    host((query) => (query.get("needs_you") === "true" ? waited.then(() => answering(golden)) : golden));
    render(<Fleet org="Meridian Insurance" />);
    expect(await screen.findByText("Checking what needs you…")).toBeDefined(); // its place held, no count of more
    expect(screen.queryByText(/^Show \d+ more/)).toBeNull();
    await act(async () => { release(); await waited; });
    const needs = await screen.findByRole("region", { name: "Needs you" });
    expect(within(needs).getByRole("heading").textContent).toBe("Needs you · 4");
    expect(within(needs).getByText("2 apps have a secret in their code")).toBeDefined();
    expect(screen.queryByText("Checking what needs you…")).toBeNull();
  });

  // Two or more apps carrying one kind read as one line, counted over every page (needs_kinds), in the place of the first,
  // opening to their own lines with their actions; one app of a kind keeps its own line (the big-moves design, D3).
  it("groups two or more apps of one kind into one line that opens to theirs", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 3 }, needs_kinds: { refused: 2, held: 1 }, apps: [
      app("alpha", [{ kind: "held", env: "prod", rank: 1, since: null, you: true, ask: [] }]),
      app("beta", [refused()]), app("gamma", [refused({ destination: "hooks.slack.com" })]),
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    const group = await within(await screen.findByRole("region", { name: "Needs you" })).findByRole("button", { name: "2 apps can't reach a destination nobody has allowed" });
    expect(items()).toEqual(["alpha's production is held.Lift the hold", "2 apps can't reach a destination nobody has allowed"]);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(box().getAllByRole("button", { name: /^Allow / }).map((one) => one.getAttribute("aria-label") ?? one.textContent)).toHaveLength(2); // each line keeps its own Allow
    fireEvent.click(group);
    expect(box().queryAllByRole("button", { name: /^Allow / })).toHaveLength(0);
  });

  // A down environment's last log lines are on its page, stopped or restarting (#2744, #188), so its need points there.
  it("points a down environment at its page's log lines, stopped or restarting", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 4 }, apps: [
      app("alpha", [{ kind: "down", env: "preview", rank: 7, since: null, you: true, ask: [], state: "restarting" }]),
      app("beta", [{ kind: "down", env: "prod", rank: 2, since: null, you: true, ask: [], state: "restarting" }]),
      app("gamma", [{ kind: "down", env: "preview", rank: 7, since: null, you: true, ask: [], state: "stopped" }]),
      app("delta", [{ kind: "down", env: "prod", rank: 2, since: null, you: true, ask: [], state: "stopped" }]),
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    const line = (title: string) => box().getByText(title).closest("li")!.textContent;
    expect((await box().findByText("alpha keeps restarting in preview.")).closest("li")!.textContent).toContain("Its last log lines, on its page, say why. Fix the cause, then deploy again.");
    expect(line("beta keeps restarting in production.")).toContain("Its last log lines, on its page, say why. Fix the cause, deploy to preview, then promote.");
    expect(line("gamma is down in preview.")).toContain("Its last log lines, on its page, say why. Fix the cause, then deploy again.");
    expect(line("delta is down in production.")).toContain("Its last log lines, on its page, say why. Fix the cause, deploy to preview, then promote.");
  });

  // Each kind's fix where it is: preview's own, a port named with its host, the network a recreation leaves, and the row's
  // short line for each.
  it("words each kind as where it stands says it", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 5 }, apps: [
      app("alpha", [{ kind: "down", env: "preview", rank: 7, since: null, you: true, ask: [], state: "stopped" }]),
      app("beta", [{ kind: "refused_code", env: "prod", rank: 3, since: null, you: true, ask: [], destination: "db.internal", port: 5432, why: "port", calls: 3 }]),
      app("gamma", [{ kind: "recreate", env: null, rank: 11, since: null, you: true, ask: [], network: "unknown", via: "canyon" }]),
      app("delta", [{ kind: "unchecked", env: null, rank: 6, since: null, you: true, ask: [], version: "v2", count: 2, checks: [] }]),
      app("epsilon", [{ kind: "recreate", env: null, rank: 11, since: null, you: true, ask: [], network: "internal", via: "off" }]),
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText("alpha is down in preview.")).closest("li")!.textContent).toContain(S.needDownFixPreview);
    expect(box().getByText("beta can't reach db.internal:5432 in production, and nobody can allow it.")).toBeDefined();
    expect(box().getByText(/how gamma calls out/).closest("li")!.textContent).toContain(S.needRecreateUnknownStopped);
    expect(box().getByRole("link", { name: `${S.openSettingsOutbound}: gamma` }).getAttribute("href")).toBe("#/settings/outbound");
    for (const line of ["How it calls out is unknown", "Still goes through Canyon", "v2 can't deploy: 2 checks couldn't finish"]) expect(screen.getByText(line)).toBeDefined();
  });

  // A failed version is a need, never a silent stage (#367): why it failed by the run's reason, the file a failed start is
  // missing where the need names one, and Open logs, the run on its page; its row says it short, its chip too.
  it("says why a version failed, from its line, its row and its chip", async () => {
    const failed = (version: string, reason?: string, file?: string): Need => ({ kind: "failed", env: null, rank: 6, since: "2026-11-08T09:00:00Z", you: true, ask: [], version,
      ...(reason === undefined ? {} : { reason }), ...(file === undefined ? {} : { file }) });
    const stuck = { latest: { package: "pkg_51a7", label: "v0.1", stage: "failed" as const, since: "2026-11-08T09:00:00Z" }, gate_state: "failed" as const, envs: {} };
    const apps = [["alpha", "start", "Procfile"], ["beta", "build"], ["gamma", "start"], ["delta", "detect"], ["epsilon", "no_room"], ["zeta", "error"], ["eta", "image_gone"], ["theta"]] as const;
    host(() => ({ ...golden, tiles: { ...none, failed: apps.length, needs_you: apps.length }, apps: apps.map(([id, reason, file], at) => app(id, [failed(`v0.${at + 1}`, reason, file)], stuck)) }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: S.needsMore.replace("<n>", "3") }));
    await waitFor(() => expect(items()).toEqual([
      "alpha v0.1 didn't start. It needs a Procfile at its root. Add it, then deploy again.Open logs",
      "beta v0.2 didn't build. Its logs, on its page, say why. Fix the cause, then deploy again.Open logs",
      "gamma v0.3 didn't start. Its logs, on its page, say why. Fix the cause, then deploy again.Open logs",
      "Canyon couldn't tell how to build delta v0.4. Its logs, on its page, say why. Fix the cause, then deploy again.Open logs",
      "Canyon ran out of room for epsilon v0.5. Deploy it again.Open logs",
      "Canyon's review of zeta v0.6 stopped. Deploy it again.Open logs",
      "eta v0.7's image is gone. Deploy it again.Open logs",
      "theta v0.8's run failed. Its logs, on its page, say why. Fix the cause, then deploy again.Open logs",
    ]));
    expect(box().getByRole("link", { name: "Open logs: alpha" }).getAttribute("href")).toBe("#/apps/alpha?run=gr_alpha");
    // its chip, the app's status, says Didn't deploy, and the line why (the big-moves design, A)
    for (const [name, line, chip] of [["alpha", "Didn't start: it needs a Procfile", "Didn't deploy"], ["beta", "Didn't build", "Didn't deploy"], ["gamma", "Didn't start", "Didn't deploy"],
      ["delta", "Canyon couldn't tell how to build it", "Didn't deploy"], ["epsilon", "Canyon ran out of room: deploy again", "Didn't deploy"], ["zeta", "Canyon's review stopped: deploy again", "Didn't deploy"],
      ["eta", "Its image is gone: deploy again", "Didn't deploy"], ["theta", "Its run failed", "Didn't deploy"]] as const) {
      const row = rows().find((one) => named(one) === name)!;
      expect(row.cells[0]!.querySelector("a")!.nextElementSibling!.textContent).toBe(line);
      expect(row.cells[1]!.textContent).toBe(chip);
    }
  });

  it("orders every line by its rank across apps, then the oldest first", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 4 }, apps: [
      app("alpha", [refused(), { kind: "unowned", env: null, rank: 10, since: null, you: true, ask: [] }]),
      app("beta", [{ kind: "held", env: "prod", rank: 1, since: "2026-11-08T09:40:00Z", you: false, ask: [] }], { hold: { by: { kind: "person", subject: "r", display: "Rhea Okafor" }, at: "2026-11-08T09:40:00Z", reason: "INC-1", version: "v1" } }),
      app("gamma", [refused({ destination: "hooks.slack.com", since: "2026-11-08T08:00:00Z" })]), // the same rank as alpha's, an hour older
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(items().map((line) => line?.split(".")[0])).toEqual(["beta's production is held", "gamma can't reach hooks", "alpha can't reach api", "alpha has no owner"]));
  });

  // The org's own needs (the fleet read's org_needs; #2725): a failing chat channel ranks among the apps' needs, with its
  // link to Settings, and a kind this dashboard doesn't know still says something needs a person.
  it("lists the org's own needs among the apps', by rank", async () => {
    const failing: Need = { kind: "notify_failing", env: null, rank: 11, since: new Date(Date.now() - 2 * 3_600_000).toISOString(), you: true, ask: [], channel: "Risk team", channel_id: "risk-team" };
    host(() => ({ ...golden, viewer: { ...golden.viewer, role: "admin" }, tiles: { ...none, needs_you: 3 }, apps: [app("alpha", [refused()])],
      org_needs: [failing, { kind: "stuck", env: null, rank: 11, since: null, you: true, ask: [] }] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(items()).toEqual([
      expect.stringMatching(/^alpha can't reach api\.stripe\.com/),
      `Canyon can't post to Risk team. Its webhook stopped working 2 hours ago, so the channel gets nothing from Canyon until an admin sets a new webhook URL.${S.openSettingsNotifications}`,
      S.needUnknown,
    ]));
    expect(box().getByRole("link", { name: `${S.openSettingsNotifications}: Risk team` }).getAttribute("href")).toBe("#/settings/notifications");
  });

  // The licence in grace, lapsed or invalid is an admin's need (the fleet read's org_needs, licence; #2879): what it means
  // for Enterprise features, and the link to Settings › Licence.
  it("says a lapsed licence, one in grace, and an invalid one, each with Settings › Licence", async () => {
    const licence = (state: "grace" | "lapsed" | "invalid", extra: Partial<Need> = {}): Need => ({ kind: "licence", env: null, rank: 11, since: state === "invalid" ? null : "2027-11-14T00:00:00Z", you: true, ask: [], licence: state, ...extra });
    host(() => ({ ...golden, viewer: { ...golden.viewer, role: "admin" }, tiles: { ...none, needs_you: 3 }, apps: [],
      org_needs: [licence("grace", { grace_until: "2027-12-14T00:00:00Z" }), licence("lapsed"), licence("invalid")] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(items()).toEqual([
      `Canyon's Enterprise licence ended on 14 Nov 2027. Its features stay unlocked until 14 Dec 2027.${S.licenceNeedOpen}`,
      `${S.licenceNeedLapsed}${S.licenceNeedOpen}`,
      `${S.licenceNeedInvalid}${S.licenceNeedOpen}`,
    ]));
    expect(box().getAllByRole("link", { name: S.licenceNeedOpen }).map((link) => link.getAttribute("href"))).toEqual(["#/settings/licence", "#/settings/licence", "#/settings/licence"]);
  });

  // Patching the server is set to do that no licence unlocks is an admin's need too (patching_unlicensed; #2881).
  it("says Canyon patches nothing when the server is set to patch and no licence unlocks it", async () => {
    host(() => ({ ...golden, viewer: { ...golden.viewer, role: "admin" }, tiles: { ...none, needs_you: 1 }, apps: [],
      org_needs: [{ kind: "patching_unlicensed", env: null, rank: 11, since: null, you: true, ask: [] }] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(items()).toEqual([`${S.licenceNeedPatching}${S.licenceNeedOpen}`]));
    expect(box().getByRole("link", { name: S.licenceNeedOpen }).getAttribute("href")).toBe("#/settings/licence");
  });

  it("says the first need under a row's name, and an environment's refused calls beside what it runs", async () => {
    host(() => ({ ...golden, apps: [app("ux-outbound", [refused(), refused({ destination: "hooks.slack.com" })], { envs: (golden.apps.find((one) => one.id === "premium-ledger") as FleetRow).envs })] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await screen.findByText("Can't reach api.stripe.com in production · and 1 more")).getAttribute("title")).toBe("Can't reach api.stripe.com in production · and 1 more"); // whole where the cell cuts it (#453)
    expect(cell("ux-outbound", 4)).toContain("2 refused");
  });

  // Red is for what the people using an app hit, or a version stuck: no owner and a refusal in preview are not.
  it("colours a row's first need as its line is coloured", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 3 }, apps: [
      app("alpha", [{ kind: "unowned", env: null, rank: 10, since: null, you: true, ask: [] }]),
      app("beta", [refused({ env: "preview", rank: 7 })]),
      app("gamma", [refused()]),
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await screen.findByText("No owner")).className).not.toContain("text-critical");
    expect(screen.getByText("Can't reach api.stripe.com in preview").className).toContain("text-amber");
    // production refusing is red on the chip, the app's status, so the line under the name is grey: red once a row
    expect(screen.getByText("Can't reach api.stripe.com in production").className).toContain("text-text-dim");
    expect(rows().find((row) => named(row) === "gamma")!.cells[1]!.innerHTML).toContain("text-critical");
  });

  it("says one line when nothing needs you, and nothing of a zero", async () => {
    host(() => ({ ...golden, tiles: none, stats: { ...golden.stats, apps: 24, passed: 24 } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText(/^Nothing needs you/)).textContent).toBe("Nothing needs you. All 24 apps passed their latest review.");
    expect(box().queryAllByRole("listitem")).toEqual([]);
  });

  // One app is said as one (the UX review, 2026-12-01: "All 1 app passed their latest review"), and a member's counts are
  // their own apps, so the line says so.
  it("says one app passed as one, and a member's as theirs", async () => {
    const one = { ...golden.stats, apps: 1, passed: 1 };
    for (const [role, said] of [["admin", "Nothing needs you. The one app passed its latest review."], ["member", "Nothing needs you. Your one app passed its latest review."]] as const) {
      host(() => ({ ...golden, banner: "none", viewer: { display: "Tomas Berg", role, github_logins: [], github_link: false }, tiles: none, stats: one }));
      const { unmount: gone } = render(<Fleet org="Meridian Insurance" />);
      await screen.findByRole("region", { name: "Needs you" });
      expect((await box().findByText(/^Nothing needs you/)).textContent).toBe(said);
      gone();
    }
    host(() => ({ ...golden, banner: "none", viewer: { display: "Tomas Berg", role: "member", github_logins: [], github_link: false }, tiles: none, stats: { ...golden.stats, apps: 3, passed: 3 } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText(/^Nothing needs you/)).textContent).toBe("Nothing needs you. All 3 of your apps passed their latest review.");
  });

  // Red once a row (the UX review, 2026-12-01): a blocked row's chip is red, so the line under its name is not.
  it("draws a blocked row's red once, on its status chip", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("commission-calc");
    const row = rows().find((one) => named(one) === "commission-calc")!;
    const line = row.cells[0]!.querySelector("a")!.nextElementSibling!;
    expect(line.textContent).toMatch(/secret/i);
    expect(line.className).not.toContain("text-critical");
    expect(line.className).toContain("text-text-dim");
    expect(row.cells[1]!.innerHTML).toContain("critical"); // the chip keeps it
    const quiet = rows().find((one) => named(one) === "quote-engine")!; // a row whose chip isn't red keeps its line's tone
    expect(quiet.cells[0]!.querySelector("a")!.nextElementSibling!.className).toContain(needInk((golden.apps.find((app) => app.id === "quote-engine") as FleetRow).needs![0]!));
  });

  // The fleet read couldn't tell whether some deployments run: a down need may hide among them, so never all clear.
  it("never says nothing needs you while Canyon couldn't check whether deployments run", async () => {
    host(() => ({ ...golden, tiles: none, unchecked: 3 }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect(await box().findByText(S.needsUnchecked.replace("<n>", "3"))).toBeDefined();
    expect(box().queryByText(/Nothing needs you/)).toBeNull();
  });

  // A refused call's Allow and Dismiss act in place, from the routes and with the permission the Outbound card uses, and
  // the line then says what was done, with what undoes it.
  it("allows a refused call from the list, says so, and undoes it", async () => {
    const calls = host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused()])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    const line = await box().findByText("ux-outbound can't reach api.stripe.com in production.");
    expect(line.closest("li")?.textContent).toContain("Nobody has allowed it for production yet, so Canyon refused 14 calls, the last 2 minutes ago. Preview tried to reach it 212 times in the last 30 days.");
    expect(line.closest("li")?.textContent).toContain(S.needAllowWho);
    fireEvent.click(box().getByRole("button", { name: "Allow api.stripe.com in production for ux-outbound" }));
    expect(await box().findByText("Allowed api.stripe.com in production for ux-outbound. Its next call goes through within seconds.")).toBeDefined();
    expect(calls).toContain("PUT /api/v1/projects/ux-outbound/egress/prod/destinations/api.stripe.com");
    fireEvent.click(box().getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls).toContain("DELETE /api/v1/projects/ux-outbound/egress/prod/destinations/api.stripe.com"));
  });

  // #2789: an Allow, or its Undo, a gateway replica hadn't taken when the server stopped waiting is saved, and says so in
  // place of what was done, naming the replica; the Undo's stays rather than clearing the line.
  it("says an Allow and its Undo a gateway replica hasn't taken yet, naming it", async () => {
    const at = "/api/v1/projects/ux-outbound/egress/prod/destinations/api.stripe.com";
    const replica = "canyon-egress-7d9f6c5b8-k2x4q";
    const calls = host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused()])] }), { [`PUT ${at}`]: replica, [`DELETE ${at}`]: replica });
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Allow api.stripe.com in production for ux-outbound" }));
    const line = S.gatewayPending.replace("<replica>", replica);
    expect(await box().findByText(line)).toBeDefined();
    expect(box().queryByText("Allowed api.stripe.com in production for ux-outbound. Its next call goes through within seconds.")).toBeNull();
    fireEvent.click(box().getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls).toContain(`DELETE ${at}`));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(box().getAllByText(line).length).toBe(1);
  });

  // #2789: an Allow, and its Undo, wait for the gateway, up to 30 s: while each answer is out the line says Saving…
  // and offers nothing to click again.
  it("says Saving… while an Allow's answer, and its Undo's, is out", async () => {
    const at = "/api/v1/projects/ux-outbound/egress/prod/destinations/api.stripe.com";
    let allowed: () => void = () => {};
    let undone: () => void = () => {};
    host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused()])] }), {},
      { [`PUT ${at}`]: new Promise<void>((resolve) => { allowed = resolve; }), [`DELETE ${at}`]: new Promise<void>((resolve) => { undone = resolve; }) });
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Allow api.stripe.com in production for ux-outbound" }));
    expect(await box().findByText("Saving…")).toBeDefined();
    expect(box().queryByRole("button", { name: "Allow api.stripe.com in production for ux-outbound" })).toBeNull();
    await act(async () => { allowed(); });
    fireEvent.click(await box().findByRole("button", { name: "Undo" }));
    expect(await box().findByText("Saving…")).toBeDefined();
    expect((box().getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { undone(); });
  });

  it("dismisses a refused call from the list, and offers to allow it instead", async () => {
    const calls = host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused()])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Dismiss api.stripe.com for ux-outbound" }));
    expect(await box().findByText("Dismissed api.stripe.com in production for ux-outbound. Canyon keeps refusing it there and won't ask about it again.")).toBeDefined();
    expect(calls).toContain("POST /api/v1/projects/ux-outbound/egress/prod/requests/api.stripe.com/dismiss");
    fireEvent.click(box().getByRole("button", { name: "Allow it" }));
    await waitFor(() => expect(calls).toContain("PUT /api/v1/projects/ux-outbound/egress/prod/destinations/api.stripe.com"));
  });

  // While production is held an Allow there is refused (409 held): the button stays, disabled, its reason in view.
  it("keeps Allow on a held production disabled with its reason, and Dismiss working", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused({ held: true })])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect(await box().findByText(S.needAllowHeld)).toBeDefined();
    expect((box().getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(box().getByRole("button", { name: "Dismiss api.stripe.com for ux-outbound" }));
    expect(await box().findByText(/^Dismissed api\.stripe\.com in production/)).toBeDefined();
    expect(box().queryByRole("button", { name: S.needAllowInstead })).toBeNull(); // an Allow there would be refused
  });

  // A line acted on is gone at once: its done line stands in its place until the list is read again.
  it("drops a line acted on while the list is read again", async () => {
    let reads = 0;
    host((query) => (query.get("needs_you") === "true" && ++reads > 1 ? new Promise(() => {}) : { ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [refused()])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Allow api.stripe.com in production for ux-outbound" }));
    expect(await box().findByText(/^Allowed api\.stripe\.com/)).toBeDefined();
    expect(box().queryByText("ux-outbound can't reach api.stripe.com in production.")).toBeNull();
  });

  // The count stands while the read of its lines fails, and the line says why, above where the rest are.
  it("says why it couldn't read the lines of what needs you", async () => {
    host((query) => (query.get("needs_you") === "true"
      ? { ok: false, status: 503, json: async () => ({ error: "unavailable", message: "the database didn't answer" }) }
      : { ...golden, tiles: { ...none, needs_you: 3 } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect(await box().findByText("Canyon couldn't read what needs you: the database didn't answer.")).toBeDefined();
    expect(items()).toEqual(["Canyon couldn't read what needs you: the database didn't answer.Show 3 more"]);
  });

  // Only whoever may act gets the buttons: a need the server says the reader can't resolve shows who can, never a button.
  it("offers no Allow to a reader the need says can't, and shows who lifts a hold and who approves", async () => {
    const hold = { by: { kind: "person" as const, subject: "rhea", display: "Rhea Okafor" }, at: "2026-11-08T09:40:00Z", reason: "Exports claimant SSNs", version: "v1.4" };
    host(() => ({ ...golden, tiles: { ...none, needs_you: 4 }, apps: [app("ux-outbound", [
      { kind: "held", env: "prod", rank: 1, since: hold.at, you: false, ask: [{ display: "Elena Vasquez", as: "admin" }] }, refused({ you: false }),
      { kind: "blocked", env: null, rank: 6, since: hold.at, you: false, ask: [{ display: "Elena Vasquez", as: "admin" }], version: "v1.4", count: 1 },
      { kind: "unchecked", env: null, rank: 6, since: hold.at, you: false, ask: [{ display: "Elena Vasquez", as: "admin" }], version: "v1.5", count: 1, checks: [] },
    ], { hold })] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    const held = (await box().findByText("ux-outbound's production is held.")).closest("li")!;
    expect(held.textContent).toContain(`${S.needHeldWho} Canyon's admins: Elena Vasquez.`);
    // A blocked version's fix says who approves; a check that couldn't finish names them to whoever can't.
    expect((await box().findByText("ux-outbound v1.4 is blocked by 1 finding.")).closest("li")!.textContent).toBe(`ux-outbound v1.4 is blocked by 1 finding. ${S.needBlockedFixOne}Open review`);
    expect(box().getByText(/^ux-outbound v1\.5 is blocked/).closest("li")!.textContent).toContain(`${S.approvers} Canyon's admins: Elena Vasquez.`);
    expect(within(held).queryByRole("button", { name: /^Lift the hold/ })).toBeNull();
    expect(box().queryByRole("button", { name: /^Allow/ })).toBeNull();
  });

  it("lifts a hold from the list for whoever the need says lifts it", async () => {
    const hold = { by: { kind: "person" as const, subject: "rhea", display: "Rhea Okafor" }, at: "2026-11-08T09:40:00Z", reason: "Exports claimant SSNs", version: "v1.4" };
    host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [{ kind: "held", env: "prod", rank: 1, since: hold.at, you: true, ask: [] }], { hold })] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Lift the hold on ux-outbound" }));
    expect(screen.getByRole("dialog", { name: S.liftAsk.replace("<app>", "ux-outbound") })).toBeDefined();
  });

  // A request for access is its owners' and admins' to answer, from the list: Add, with Undo, or Dismiss.
  it("adds who asked for access as read-only, and dismisses another", async () => {
    const access = (email: string, display: string): Need => ({ kind: "access", env: null, rank: 9, since: "2026-11-08T09:00:00Z", you: true, ask: [], asked_by: { kind: "person", subject: `sub-${display}`, display }, email });
    const calls = host(() => ({ ...golden, tiles: { ...none, needs_you: 2 }, apps: [app("premium-ledger", [access("tomas@meridian.example", "Tomas Neri"), access("gus@meridian.example", "Gus")])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await box().findByRole("button", { name: "Add as read-only: Tomas Neri on premium-ledger" }));
    expect(await box().findByText("Added Tomas Neri as read-only. They can open it within about a minute.")).toBeDefined();
    expect(calls).toContain("PUT /api/v1/projects/premium-ledger/access/email/tomas%40meridian.example");
    fireEvent.click(await box().findByRole("button", { name: "Dismiss Gus's request for premium-ledger" })); // once the list is read again
    expect(await box().findByText("Dismissed Gus's request. They can ask again.")).toBeDefined();
    expect(calls).toContain("DELETE /api/v1/projects/premium-ledger/access-requests/gus%40meridian.example");
  });

  // A read-only member's request is to join the team (#2774): said so, never that they can't open the app, and its Add makes
  // them a contributor, with Undo beside it, which gives them back read-only, never no access (D16). A request from before
  // the level was recorded claims neither.
  it("words a read-only member's request as joining the team, and adds them to it", async () => {
    const access = (email: string, display: string, level: Need["level"]): Need => ({ kind: "access", env: null, rank: 9, since: "2026-11-08T09:00:00Z", you: true, ask: [], asked_by: { kind: "person", subject: `sub-${display}`, display }, email, level });
    const calls = host(() => ({ ...golden, tiles: { ...none, needs_you: 2 }, apps: [app("premium-ledger", [access("frank@meridian.example", "Frank", "viewer"), access("gus@meridian.example", "Gus", null)])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText("Frank asked to join premium-ledger's team.")).closest("li")!.textContent).toContain("When they asked, they could open it read-only. Asked ");
    expect(box().getByText("Gus asked for access to premium-ledger.").closest("li")!.textContent).not.toContain("can't open it");
    fireEvent.click(box().getByRole("button", { name: "Add to its team: Frank on premium-ledger" }));
    expect(await box().findByText("Added Frank to its team. They can change it now.")).toBeDefined();
    expect(calls).toContain("PUT /api/v1/projects/premium-ledger/access/email/frank%40meridian.example");
    expect(vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT")?.[1]?.body).toBe('{"level":"contributor","roles":[]}');
    fireEvent.click(box().getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => init?.body)).toEqual(['{"level":"contributor","roles":[]}', '{"level":"viewer","roles":[]}']));
    expect(calls).not.toContain("DELETE /api/v1/projects/premium-ledger/access/email/frank%40meridian.example"); // never no access
  });

  it("offers a request for access no Add or Dismiss where the need says the reader can't answer it", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("premium-ledger", [{ kind: "access", env: null, rank: 9, since: "2026-11-08T09:00:00Z", you: false, ask: [],
      asked_by: { kind: "person", subject: "sub-gus", display: "Gus" }, email: "gus@meridian.example" }])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect(await box().findByText("Gus asked for access to premium-ledger.")).toBeDefined();
    expect(box().queryByRole("button", { name: /^Add as read-only/ })).toBeNull();
    expect(box().queryByRole("button", { name: /^Dismiss/ })).toBeNull();
  });

  it("offers the one ownerless app its Assign and Claim, under a member's own heading", async () => {
    const orphan = { ...(golden.apps.find((one) => one.id === "quote-engine") as FleetRow), name: "quote-engine" };
    for (const [role, title, assign, line] of [["member", "Needs you", false, S.needUnownedClaim], ["admin", "Needs you", true, S.needUnownedClaimAdmin]] as const) {
      host(() => ({ ...golden, banner: "none", viewer: { display: "Tomas Berg", role, github_logins: [], github_link: false }, tiles: { ...none, needs_you: 1 },
        apps: [{ ...orphan, needs: [{ kind: "unowned", env: null, rank: 10, since: null, you: true, ask: [] }] }] }));
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      const it = within(await screen.findByRole("region", { name: title }));
      expect((await it.findByText("quote-engine has no owner.")).closest("li")!.textContent).toContain(line);
      expect(it.getByRole("button", { name: "Claim quote-engine" })).toBeDefined();
      expect(it.queryByRole("button", { name: "Assign an owner to quote-engine" }) !== null).toBe(assign);
      unmount();
    }
  });

  it("tells an admin who can't claim it to assign one", async () => {
    const held = { ...(golden.apps.find((one) => one.id === "quote-engine") as FleetRow), name: "quote-engine", claimable: false };
    host(() => ({ ...golden, banner: "none", viewer: { display: "Elena Vasquez", role: "admin", github_logins: [], github_link: false }, tiles: { ...none, needs_you: 1 },
      apps: [{ ...held, needs: [{ kind: "unowned", env: null, rank: 10, since: null, you: false, ask: [] }] }] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText("quote-engine has no owner.")).closest("li")!.textContent).toContain(S.needUnownedAssign);
  });

  it("tells a member to ask an admin, with no Claim, where the server would refuse their claim", async () => {
    const held = { ...(golden.apps.find((one) => one.id === "quote-engine") as FleetRow), name: "quote-engine", claimable: false };
    host(() => ({ ...golden, banner: "none", viewer: { display: "Tomas Berg", role: "member", github_logins: [], github_link: false }, tiles: { ...none, needs_you: 1 },
      apps: [{ ...held, needs: [{ kind: "unowned", env: null, rank: 10, since: null, you: false, ask: [{ display: "Elena Vasquez", as: "admin" }] }] }] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    const line = (await box().findByText("quote-engine has no owner.")).closest("li")!;
    expect(line.textContent).toContain("Ask an admin to assign an owner. Canyon's admins: Elena Vasquez.");
    expect(within(line).queryByRole("button", { name: "Claim quote-engine" })).toBeNull();
  });

  // A kind this dashboard doesn't know is something that needs a person, with the app's page: never left out (fail closed).
  it("says a kind it doesn't know needs a person, never nothing", async () => {
    host(() => ({ ...golden, tiles: { ...none, needs_you: 1 }, apps: [app("ux-outbound", [{ kind: "quota", env: null, rank: 6, since: null, you: true, ask: [] }])] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    expect((await box().findByText(S.needUnknown)).closest("li")?.textContent).toBe(`${S.needUnknown}Open the app`);
    expect(within(rows().find((one) => named(one) === "ux-outbound")!).getByText("Needs a person")).toBeDefined();
  });

  // Past what one read lists, the rest are the fleet's own needs_you filter, a fresh view that keeps the page's rows.
  it("sends the rest past one read to the fleet's needs_you, keeping the rows a page holds", async () => {
    host(() => ({ ...golden, tiles: { ...golden.tiles, needs_you: 99 }, apps: [...golden.apps, app("zeta", [refused(), refused({ destination: "hooks.slack.com" })]), app("eta", [refused({ destination: "x.example" })])] }));
    window.location.hash = "#/fleet?limit=100&stage=passed&page=3";
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.click(await screen.findByRole("button", { name: "Show 93 more" })); // five lines of six: the secret's two apps are one
    expect(screen.getByRole("link", { name: "Show 92 more" }).getAttribute("href")).toBe("#/fleet?limit=100&needs_you=true");
  });
});
