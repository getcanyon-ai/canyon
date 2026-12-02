import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env, FleetPage, FleetRow, Need, Receipt, Reduced, RunRead } from "../api";
import { FAST, FLEET, S, STATUS } from "../strings";
import { Fleet } from "./Fleet";
import { sectioned } from "./fleet-sections.testing";
import { GROUPS, type Group } from "./FleetHealth";
import { FleetPanel } from "./FleetPanel";

const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet", name), "utf8")) as FleetPage;
const golden = fixture("page.json");
// The app page's golden status read: its receipt is what the peek's Go-live counts.
const receipt = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/app-page/claims-portal.json"), "utf8")) as { status: { receipt: Receipt } }).status.receipt;
const run: RunRead = { id: "gr_8f2a", package: "pkg_9e40", state: "blocked", blocking: 1, warnings: 2, findings: [] };
const portal = golden.apps.find((app) => app.id === "claims-portal") as FleetRow;


// The fleet read is a function of its query; an app's status read answers what the fleet's row says runs there, its hold
// and its needs, with `receiptOf`'s receipt; a run read answers `gateRun`.
function server(fleet: (query: URLSearchParams) => FleetPage, gateRun: { ok?: boolean; status?: number; body?: unknown } = {}, receiptOf: (id: string) => Receipt = () => receipt) {
  let last = golden;
  const fetch = vi.fn(async (url: string) => {
    const json = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response;
    const at = new URL(url, "http://canyon");
    if (at.pathname === "/api/v1/fleet") { const whole = fleet(at.searchParams); last = whole; return json(sectioned(whole, at.searchParams)); }
    if (at.pathname === "/api/v1/audit") return json({ events: [], total: 0, page: 1, next: null });
    const status = at.pathname.match(/^\/api\/v1\/projects\/([^/]+)\/status$/);
    if (status !== null) {
      const row = last.apps.find((app) => app.id === decodeURIComponent(status[1]!)) as FleetRow;
      // The receipt's held carries no version (contracts/routes.md, The hold): only the status read's hold says what production ran.
      const held = row.hold === undefined ? undefined : { by: row.hold.by, at: row.hold.at, reason: row.hold.reason };
      const own = receiptOf(row.id);
      return json({ project: row.id, envs: row.envs, last_run: row.last_run, promote_run: null, receipt: held === undefined ? own : { ...own, held }, ...(row.hold === undefined ? {} : { hold: row.hold }), needs: row.needs ?? [] });
    }
    // A run read answers that run: its own id, its app's newest package, and how its stage reads.
    const id = at.pathname.split("/").pop()!;
    const row = last.apps.find((app) => (app as FleetRow).last_run === id) as FleetRow | undefined;
    const own = row === undefined ? run : { ...run, id, package: row.latest.package!, state: row.latest.stage === "blocked" ? "blocked" as const : "clean" as const, blocking: row.latest.stage === "blocked" ? 1 : 0 };
    const { ok = true, status: code = 200, body = { run: own } } = gateRun;
    return { ok, status: code, json: async () => body } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url]) => url as string);
}

const swap = (id: string, fields: Partial<FleetRow>) =>
  ({ ...golden, apps: golden.apps.map((app) => (app.id === id ? { ...app, ...fields } : app)) }) as FleetPage;
const openPanel = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Details for ${name}` }));
const panel = (name: string) => screen.getByRole("complementary", { name: `Details for ${name}` });
const inPanel = (name: string) => within(panel(name));
const review = (name: string) => inPanel(name).findByRole("region", { name: FAST.review });
const runReads = (urls: string[]) => urls.filter((url) => url.startsWith("/api/v1/gate-runs/"));
const statusReads = (urls: string[]) => urls.filter((url) => url.endsWith("/status"));
const fleetReads = (urls: string[]) => urls.filter((url) => url.startsWith("/api/v1/fleet"));
// The order the rows read in under Risk: the health bar's sections, the server's order inside each.
const sections = (Object.keys(GROUPS) as Group[]).flatMap((group) => golden.apps.filter((app) => (GROUPS[group] as readonly string[]).includes((app as FleetRow).status?.state ?? "")).map((app) => app.name));
const finding = (entry: number, rule: string, blocks: boolean, name?: string) => ({
  ruleId: rule, entry,
  locations: [{ physicalLocation: { artifactLocation: { uri: "src/app.ts" }, region: { startLine: entry + 1, startColumn: 1, snippet: { text: "x" } } } }],
  partialFingerprints: { "canyon/v1": `fp${entry}` },
  properties: { canyon: { severity: "high", blocks, title: rule, problem: "p", fix: "f", ...(name === undefined ? {} : { policy_name: name }) } },
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("the fleet's peek", () => {
  // D5's header: the app's status chip, its name, its owners and, where people sign in, how far it is shared.
  it("heads the peek with the app's status, its owners and, where people sign in, how far it is shared", async () => {
    for (const banner of ["none", "loopback"] as const) {
      server(() => ({ ...golden, banner, viewer: { ...golden.viewer, display: "Dana Whitfield" } }));
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      await screen.findByText("premium-ledger");
      openPanel("claims-portal");
      expect(inPanel("claims-portal").getByRole("heading", { name: "claims-portal" })).toBeDefined();
      expect(inPanel("claims-portal").getByText(STATUS.blocked)).toBeDefined();
      const line = inPanel("claims-portal").getByRole("link", { name: "Dana W." }).closest("p")!.textContent;
      expect(line, banner).toBe(banner === "none" ? "Dana W. · Private" : "Dana W.");
      unmount();
    }
  });

  // Two people under one display name: the link can only be right if it is built from the subject.
  it("links every owner of the row, by subject", async () => {
    server(() => swap("claims-portal", { owners: [
      { kind: "person", subject: "dana@meridian.example", display: "Dana Whitfield" },
      { kind: "person", subject: "dana.whitfield@meridian.example", display: "Dana Whitfield" },
    ] }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    expect(inPanel("claims-portal").getAllByRole("link", { name: "Dana W." }).map((link) => link.getAttribute("href")))
      .toEqual(["#/fleet?owner=dana%40meridian.example", "#/fleet?owner=dana.whitfield%40meridian.example"]);
  });

  it("opens the row whose button was pressed, with that row's own facts", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    expect(inPanel("claims-portal").getByRole("link", { name: "Dana W." })).toBeDefined();
    expect(screen.queryByRole("complementary", { name: "Details for commission-calc" })).toBeNull();
  });

  // The latest review in three lines: its verdict, its problems counted by entry, and the three rules with the most.
  it("says the latest review's verdict, its blocking problems and warnings by entry, and the three rules with the most", async () => {
    const findings = [finding(0, "secrets.client-bundle", true, "No secrets in browser code"), { ...finding(0, "secrets.client-bundle", true, "No secrets in browser code"), partialFingerprints: { "canyon/v1": "fp0b" } },
      finding(1, "secrets.client-bundle", true, "No secrets in browser code"), finding(2, "deps.known-vuln", false, "No known vulnerabilities"),
      finding(3, "headers.csp", false, "A content security policy"), finding(4, "platform.unnamed", false)];
    server(() => golden, { body: { run: { ...run, findings } } });
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    const said = within(await review("claims-portal"));
    expect(said.getByText("✗ Blocked — 2 blocking findings")).toBeDefined();
    expect(said.getByText(FAST.counts.replace("<b>", "2").replace("<w>", "3"))).toBeDefined();
    expect(said.getAllByRole("listitem").map((one) => one.textContent)).toEqual(["No secrets in browser code · 2", "No known vulnerabilities · 1", "A content security policy · 1"]);
  });

  // A review that ends keeps its run's id and moves its version's stage: the peek reads the run again.
  it("says how a review ended once the row moves, never Reviewing still", async () => {
    vi.useFakeTimers();
    let state: RunRead["state"] = "running";
    let latest = { ...portal.latest, stage: "reviewing" as const, since: "2026-09-02T09:30:00Z" } as FleetRow["latest"];
    server(() => swap("claims-portal", { latest }), { get body() { return { run: { ...run, state, findings: [finding(0, "secrets.client-bundle", true)] } }; } });
    render(<Fleet org="Meridian Insurance" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    openPanel("claims-portal");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(inPanel("claims-portal").getByRole("region", { name: FAST.review }).textContent).toMatch(/^Latest reviewReviewing…/);
    state = "blocked";
    latest = { ...portal.latest };
    await act(() => vi.advanceTimersByTimeAsync(10_000)); // the fleet's next poll
    expect(inPanel("claims-portal").getByRole("region", { name: FAST.review }).textContent).toMatch(/^Latest review✗ Blocked/);
  });

  // A new run of the same version: until it is read, the last run's verdict is never said in its place.
  it("says nothing of a run it hasn't read yet, whatever the last run said", async () => {
    vi.useFakeTimers();
    let last = portal.last_run as string;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const json = (body: unknown) => Promise.resolve(({ ok: true, status: 200, json: async () => body }) as unknown as Response);
      if (url.startsWith("/api/v1/fleet")) return json(sectioned(swap("claims-portal", { last_run: last }), new URL(url, "http://canyon").searchParams));
      if (url.startsWith("/api/v1/audit")) return json({ events: [], total: 0, page: 1, next: null });
      if (url.endsWith("/status")) return json({ project: "claims-portal", envs: portal.envs, last_run: last, promote_run: null, receipt });
      if (url.endsWith(portal.last_run as string)) return json({ run });
      return new Promise<Response>(() => {}); // the new run's read never comes back
    }));
    render(<Fleet org="Meridian Insurance" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    openPanel("claims-portal");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(inPanel("claims-portal").getByRole("region", { name: FAST.review })).toBeDefined();
    last = "gr_again";
    await act(() => vi.advanceTimersByTimeAsync(10_000)); // the fleet's next poll
    expect(inPanel("claims-portal").queryByRole("region", { name: FAST.review })).toBeNull();
  });

  it("reads the row's newest run and its status, and no run for an app no run has looked at", async () => {
    const sent = server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    await review("claims-portal");
    expect(runReads(sent())).toEqual(["/api/v1/gate-runs/gr_8f2a"]);
    expect(statusReads(sent())).toEqual(["/api/v1/projects/claims-portal/status"]);
    openPanel("quote-engine");
    await inPanel("quote-engine").findByRole("region", { name: FAST.envs });
    expect(runReads(sent())).toHaveLength(1);
    expect(inPanel("quote-engine").queryByRole("region", { name: FAST.review })).toBeNull();
  });

  // The peek is a view of the row the server keeps re-answering: a new run is read again, an unchanged one never.
  it("reads a review once while it stays the newest, and again when the row's newest one changes", async () => {
    vi.useFakeTimers();
    let last = portal.last_run as string;
    const sent = server(() => swap("claims-portal", { last_run: last }));
    render(<Fleet org="Meridian Insurance" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    openPanel("claims-portal");
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(runReads(sent())).toHaveLength(1);
    expect(statusReads(sent())).toHaveLength(1);
    last = "gr_newer";
    await act(() => vi.advanceTimersByTimeAsync(10_000)); // the fleet's next poll
    expect(runReads(sent())).toContain("/api/v1/gate-runs/gr_newer");
    expect(statusReads(sent())).toHaveLength(2);
  });

  // Fails closed: with the newest run unreadable, the peek says why and never a verdict in its place.
  it("says why the run read failed, and no review in its place", async () => {
    server(() => golden, { ok: false, status: 503, body: null });
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("endorsement-hub");
    expect(await inPanel("endorsement-hub").findByText("GET /api/v1/gate-runs/gr_7e31 answered 503")).toBeDefined();
    await inPanel("endorsement-hub").findByRole("region", { name: "Preview" });
    expect(inPanel("endorsement-hub").queryByRole("region", { name: FAST.review })).toBeNull();
  });

  // Go-live is the status read's receipt as the app page counts it, or its one line while nothing is in preview; promoting
  // is the app page's.
  it("counts the go-live checks as the app page does, or says why there is nothing to check, and sends promotion to the app", async () => {
    server(() => golden, {}, (id) => (id === "quote-engine" ? { ...receipt, waiting: "Nothing is in preview yet." } : receipt));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    const live = within(await inPanel("claims-portal").findByRole("region", { name: FAST.goLive }));
    expect(live.getByText("3 met · 1 not set up")).toBeDefined();
    expect(live.getByRole("link", { name: FAST.promote }).getAttribute("href")).toBe("#/apps/claims-portal");
    openPanel("quote-engine");
    const waiting = within(await inPanel("quote-engine").findByRole("region", { name: FAST.goLive }));
    expect(waiting.getByText("Nothing is in preview yet.")).toBeDefined();
    expect(waiting.queryByText(/ met/)).toBeNull();
  });

  // D5's actions: the app, its newest review, and preview where something runs there to open.
  it("offers Open app, Open review at the newest run, and Open preview only while preview runs", async () => {
    const hub = golden.apps.find((app) => app.id === "endorsement-hub") as FleetRow;
    server(() => swap("endorsement-hub", { envs: { ...hub.envs, preview: { ...hub.envs.preview!, state: "stopped" } as Env } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    await review("claims-portal");
    const links = inPanel("claims-portal");
    expect(links.getByRole("link", { name: FAST.openApp }).getAttribute("href")).toBe("#/apps/claims-portal");
    expect(links.getByRole("link", { name: FAST.openReview }).getAttribute("href")).toBe("#/apps/claims-portal?run=gr_8f2a");
    expect(links.getByRole("link", { name: FAST.openPreview }).getAttribute("href")).toBe((portal.envs.preview as Env).url);
    openPanel("premium-ledger"); // nothing in preview
    await review("premium-ledger");
    expect(inPanel("premium-ledger").queryByRole("link", { name: FAST.openPreview })).toBeNull();
    openPanel("endorsement-hub"); // preview stopped
    await review("endorsement-hub");
    expect(inPanel("endorsement-hub").queryByRole("link", { name: FAST.openPreview })).toBeNull();
    openPanel("quote-engine"); // no run: its review is the app page
    await inPanel("quote-engine").findByRole("region", { name: FAST.envs });
    expect(inPanel("quote-engine").getByRole("link", { name: FAST.openReview }).getAttribute("href")).toBe("#/apps/quote-engine");
  });

  it("puts each environment in its own card, and says so where nothing runs", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    const preview = within(await inPanel("claims-portal").findByRole("region", { name: "Preview" }));
    expect(preview.getByRole("link", { name: "Open v1.3 in preview" }).getAttribute("href")).toBe((portal.envs.preview as Env).url); // what preview runs, not v1.4
    expect(inPanel("claims-portal").getByRole("region", { name: "Production" }).textContent).toBe("ProductionNothing runningNothing is in production.");
  });

  // The golden's claims-archive prod has stopped: its card says so and opens nothing.
  it("says a stopped environment stopped", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("claims-archive");
    openPanel("claims-archive");
    const prod = within(await inPanel("claims-archive").findByRole("region", { name: "Production" }));
    expect(prod.getByText("Stopped")).toBeDefined();
    expect(prod.queryByRole("link")).toBeNull();
  });

  it("draws an environment waiting on its first release by the release it waits on", async () => {
    const pending = { via: "webhook" as const, release: "rel_8f2a", event: "deploy" as const, sent_at: "2026-09-27T10:00:00Z", state: "refused" as const };
    server(() => swap("claims-portal", { envs: { preview: { run_by: "org", pending } } }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    expect(within(await inPanel("claims-portal").findByRole("region", { name: "Preview" })).getByText("Your platform refused the release")).toBeDefined();
  });

  // A held production: production's card says Held and since when, never "Nothing is in production".
  it("says a held production on its card", async () => {
    const hold = { by: { kind: "person" as const, subject: "rhea@meridian.example", display: "Rhea Okafor" }, at: "2026-11-08T09:00:00Z", reason: "Leaking claim PDFs; stop it while we look.", version: null };
    server(() => swap("claims-portal", { hold }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    const prod = await inPanel("claims-portal").findByRole("region", { name: "Production" });
    expect(prod.textContent).toBe("ProductionHeld · since 2026-11-08");
  });

  // An app that stops changes no run: the peek reads the status again when the row says so, and the last status read
  // says nothing until the new one comes (Codex after #1765).
  it("says nothing of what runs while the moved row's status is read again", async () => {
    vi.useFakeTimers();
    const live = golden.apps.find((app) => app.id === "premium-ledger") as FleetRow;
    let prod = { ...(live.envs.prod as Env), state: "running" as const } as Env;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const json = (body: unknown) => Promise.resolve(({ ok: true, status: 200, json: async () => body }) as unknown as Response);
      if (url.startsWith("/api/v1/fleet")) return json(sectioned(swap("premium-ledger", { envs: { prod } }), new URL(url, "http://canyon").searchParams));
      if (url.startsWith("/api/v1/audit")) return json({ events: [], total: 0, page: 1, next: null });
      if (url.endsWith("/status")) return ++reads === 1 ? json({ project: "premium-ledger", envs: { prod }, last_run: live.last_run, promote_run: null, receipt }) : new Promise<Response>(() => {});
      return json({ run: { ...run, id: live.last_run!, package: live.latest.package!, state: "clean", blocking: 0 } });
    }));
    render(<Fleet org="Meridian Insurance" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    openPanel("premium-ledger");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(inPanel("premium-ledger").getByRole("region", { name: FAST.envs })).toBeDefined();
    prod = { ...prod, state: "stopped" };
    await act(() => vi.advanceTimersByTimeAsync(10_000)); // the fleet's next poll
    expect(inPanel("premium-ledger").queryByRole("region", { name: FAST.envs })).toBeNull(); // never "running" from the last read
    expect(inPanel("premium-ledger").queryByRole("region", { name: FAST.goLive })).toBeNull();
  });

  it("says production is down once the row says it stopped", async () => {
    vi.useFakeTimers();
    const live = golden.apps.find((app) => app.id === "premium-ledger") as FleetRow;
    let prod = { ...(live.envs.prod as Env), state: "running" as const } as Env;
    server(() => swap("premium-ledger", { envs: { prod } }), { body: { run: { ...run, id: "gr_4b60", package: "pkg_6f05", state: "clean", blocking: 0 } } });
    render(<Fleet org="Meridian Insurance" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    openPanel("premium-ledger");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(within(inPanel("premium-ledger").getByRole("region", { name: "Production" })).queryByText("Stopped")).toBeNull();
    prod = { ...prod, state: "stopped" };
    await act(() => vi.advanceTimersByTimeAsync(10_000)); // the fleet's next poll
    expect(within(inPanel("premium-ledger").getByRole("region", { name: "Production" })).getByText("Stopped")).toBeDefined();
  });

  it("never shows one app's reads under another app's name", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const json = (body: unknown) => Promise.resolve(({ ok: true, status: 200, json: async () => body }) as unknown as Response);
      if (url.startsWith("/api/v1/fleet")) return json(sectioned(golden, new URL(url, "http://canyon").searchParams));
      if (url.startsWith("/api/v1/audit")) return json({ events: [], total: 0, page: 1, next: null });
      if (url.includes("claims-portal/status")) return json({ project: "claims-portal", envs: portal.envs, last_run: portal.last_run, promote_run: null, receipt });
      if (url.includes(portal.last_run as string)) return json({ run });
      return new Promise<Response>(() => {}); // the second app's reads never come back
    }));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    await review("claims-portal");
    openPanel("premium-ledger");
    for (const block of [FAST.review, FAST.envs, FAST.goLive]) expect(inPanel("premium-ledger").queryByRole("region", { name: block })).toBeNull();
  });

  it("hands the keyboard to the peek, closes on Escape, and gives it back to the row", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    expect(document.activeElement).toBe(panel("claims-portal"));
    fireEvent.keyDown(panel("claims-portal"), { key: "Escape" });
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Details for claims-portal" }));
  });

  it("leaves no peek when the server's next answer no longer carries that app", async () => {
    server((query) => (query.get("tile") === "unowned" ? { ...golden, apps: golden.apps.filter((app) => app.id === "quote-engine") } : golden));
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    expect(panel("claims-portal")).toBeDefined();
    window.location.hash = "#/fleet?tile=unowned";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
  });

  // Selection is React state: the hash is the fleet read's query, and a key the server does not know would be sent to it.
  it("opens and closes without asking the fleet again or touching the address bar", async () => {
    const sent = server(() => golden);
    window.location.hash = "#/fleet?stage=blocked";
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("claims-portal");
    const before = fleetReads(sent()).length;
    openPanel("claims-portal");
    expect(window.location.hash).toBe("#/fleet?stage=blocked");
    fireEvent.click(inPanel("claims-portal").getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(window.location.hash).toBe("#/fleet?stage=blocked");
    expect(fleetReads(sent())).toHaveLength(before);
  });

  // The triage keys (D4): j and k move the peek down and up the rows in the sections' order, Space opens or closes it where
  // the keys are, Enter opens that app, Esc closes — only with the keyboard in the list or its peek (WCAG 2.1.4).
  const keysOn = () => screen.getByRole("group", { name: "Apps" });
  const key = (name: string, on: Element = document.activeElement ?? document.body) => fireEvent.keyDown(on, { key: name });
  it("moves the peek down and up the list with j and k, peeks with Space and opens the app with Enter", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    keysOn().focus();
    key("j");
    expect(panel(sections[0]!)).toBeDefined();
    key("j");
    expect(panel(sections[1]!)).toBeDefined();
    key("k");
    expect(panel(sections[0]!)).toBeDefined();
    expect(key(" ")).toBe(false); // the page doesn't scroll under it
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(document.activeElement).toBe(keysOn()); // the keyboard back on the list the keys opened it from
    key(" ", keysOn());
    expect(panel(sections[0]!)).toBeDefined(); // back on the row the keys were on
    key("Escape", keysOn()); // the list's own Escape, not the peek's
    expect(screen.queryByRole("complementary")).toBeNull();
    key("j", keysOn());
    key("Enter");
    expect(window.location.hash).toBe(`#/apps/${golden.apps.find((app) => app.name === sections[1])!.id}`);
  });

  it("gives the keyboard back to a row opened by a click when the keys close its peek", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    const row = document.querySelector<HTMLTableRowElement>(`tr[data-app="${golden.apps[0]!.id}"]`)!;
    fireEvent.click(row.cells[2]!);
    expect(panel(golden.apps[0]!.name)).toBeDefined();
    key("Escape", keysOn());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: `Details for ${golden.apps[0]!.name}` }));
  });

  it("leaves the keys to a box being typed in, to the page outside the list, and Enter to a focused link", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    key("j", screen.getByRole("searchbox"));
    key("j", document.body);
    expect(screen.queryByRole("complementary")).toBeNull();
    keysOn().focus();
    key("j");
    const link = within(panel(sections[0]!)).getByRole("link", { name: FAST.openApp });
    key("Enter", link);
    expect(window.location.hash).toBe(""); // the link's own Enter, not the list's
    expect(keysOn().getAttribute("aria-describedby")).toBe("fleet-keys");
    // a box inside the peek: typing a j there types a j
    openPanel("quote-engine");
    await inPanel("quote-engine").findByText("quote-engine has no owner."); // the status read is in: the need's line carries the Claim
    fireEvent.click(inPanel("quote-engine").getByRole("button", { name: "Claim quote-engine" }));
    const name = inPanel("quote-engine").getByLabelText("Your name");
    expect(key("j", name)).toBe(true);
    expect(panel("quote-engine")).toBeDefined();
  });

  it("never puts the machine's words on screen with the peek open", async () => {
    server(() => golden);
    const { container } = render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("claims-portal");
    await review("claims-portal");
    await inPanel("claims-portal").findByRole("region", { name: FAST.goLive });
    expect(container.textContent).not.toMatch(/pkg_|package|receipt|stage|fingerprint/i);
  });
});

// The peek says what needs a person as the app page does (D15), with the line's own actions.
describe("what needs a person, in the peek", () => {
  it("lists a refused call of a live production, with its Allow", async () => {
    const live = golden.apps.find((app) => app.id === "premium-ledger") as FleetRow;
    const refused = { kind: "refused", env: "prod" as const, rank: 3, since: "2026-11-08T09:00:00Z", you: true, ask: [], destination: "api.stripe.com", refusals: 4,
      last_refused_at: "2026-11-08T09:00:00Z", other_calls: 0, held: false };
    server(() => swap("premium-ledger", { needs: [refused], envs: { prod: { ...(live.envs.prod as Env), state: "running" } } }), { body: { run: { ...run, id: "gr_4b60", package: "pkg_6f05", state: "clean", blocking: 0 } } });
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("premium-ledger");
    openPanel("premium-ledger");
    const needs = within(await inPanel("premium-ledger").findByRole("region", { name: FAST.needs }));
    expect(await needs.findByText("premium-ledger can't reach api.stripe.com in production.")).toBeDefined();
    expect(needs.getByRole("button", { name: "Allow api.stripe.com in production for premium-ledger" })).toBeDefined();
  });

  // An ownerless app's Claim is offered once: its need's line carries it, and the peek's head no second one.
  it("offers an ownerless app's Claim once", async () => {
    server(() => golden);
    render(<Fleet org="Meridian Insurance" />);
    await screen.findByText("quote-engine");
    openPanel("quote-engine");
    await inPanel("quote-engine").findByText("quote-engine has no owner.");
    expect(inPanel("quote-engine").getAllByRole("button", { name: "Claim quote-engine" })).toHaveLength(1);
  });

  // A held app's Lift is offered once, by its Needs line while that lists the hold, whether the run was read or not (#145).
  it("offers a held app's Lift once, whether the run was read or not", async () => {
    const hold = { by: { kind: "person" as const, subject: "rhea@meridian.example", display: "Rhea Okafor" }, at: "2026-11-08T09:00:00Z", reason: "why", version: "v1.3" };
    const held = { kind: "held", env: "prod", rank: 1, since: hold.at, you: true, ask: [] } as Need;
    for (const read of [true, false]) {
      server(() => ({ ...swap("claims-portal", { hold, needs: [held] }), viewer: { ...golden.viewer, role: "admin" } }), read ? {} : { ok: false, status: 500, body: { error: "internal", message: "no" } });
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      await screen.findByText("premium-ledger");
      openPanel("claims-portal");
      await inPanel("claims-portal").findByRole("region", { name: FAST.needs });
      expect(inPanel("claims-portal").getAllByRole("button", { name: "Lift the hold on claims-portal" }), String(read)).toHaveLength(1);
      unmount();
    }
  });

  // Just after a hold is lifted elsewhere the status read can still list it while the row has none: the peek offers
  // Stop production to whoever may stop it, never nothing (#158).
  it("offers Stop production while the row has no hold, whatever the status read's needs still list", async () => {
    const held = { kind: "held", env: "prod", rank: 1, since: "2026-11-08T09:00:00Z", you: true, ask: [] } as Need;
    for (const role of ["admin", "responder", "member"] as const) {
      server(() => ({ ...swap("premium-ledger", { needs: [held] }), viewer: { ...golden.viewer, role } })); // the golden's app with a production
      const { unmount } = render(<Fleet org="Meridian Insurance" />);
      await screen.findByText("premium-ledger");
      openPanel("premium-ledger");
      await inPanel("premium-ledger").findByRole("region", { name: FAST.needs }); // the status read is in, and lists the hold
      expect(inPanel("premium-ledger").queryAllByRole("button", { name: "Stop production of premium-ledger" }), role).toHaveLength(role === "member" ? 0 : 1);
      unmount();
    }
  });
});

// Below the team the peek is the row's own facts and the way to ask (D5): nothing more is read.
describe("the peek of a row read reduced", () => {
  const member = fixture("member.json");
  const responder = fixture("responder.json");
  const reducedOf = (page: FleetPage, id: string) => page.apps.find((app) => app.id === id) as Reduced;
  const peek = (app: Reduced, page: FleetPage, signedIn = true) => {
    const fetch = vi.fn(async (_url: string) => ({ ok: true, status: 201, json: async () => ({}) }) as unknown as Response);
    vi.stubGlobal("fetch", fetch);
    const { unmount } = render(<FleetPanel app={app} display={page.viewer.display} close={() => {}} viewer={page.viewer} signedIn={signedIn} lift={() => {}} act={() => {}} />);
    return { peeked: within(screen.getByRole("complementary", { name: `Details for ${app.name}` })), fetch, unmount };
  };

  it("gives a read-only reader the name, owner, each address and whether it runs, Open preview and Ask to join its team", async () => {
    const { peeked, fetch } = peek(reducedOf(member, "claims-portal"), member);
    expect(peeked.getByText(FLEET.readOnly)).toBeDefined();
    expect(peeked.getByRole("heading", { name: "claims-portal" })).toBeDefined();
    expect(peeked.getByRole("link", { name: "Dana W." }).getAttribute("href")).toBe("#/fleet?owner=dana%40meridian.example");
    const envs = within(peeked.getByRole("region", { name: FAST.envs }));
    expect(envs.getByRole("link", { name: "http://claims-portal.preview.localhost:7777" })).toBeDefined();
    expect(envs.getByText(STATUS.running)).toBeDefined();
    expect(peeked.getByRole("link", { name: FAST.openPreview }).getAttribute("href")).toBe("http://claims-portal.preview.localhost:7777");
    expect(peeked.queryByRole("region", { name: FAST.review })).toBeNull();
    expect(fetch).not.toHaveBeenCalled(); // no status or run read below the team
    fireEvent.click(peeked.getByRole("button", { name: `${S.askToJoin} claims-portal` }));
    expect(await peeked.findByText(FLEET.asked)).toBeDefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/v1/projects/claims-portal/access-requests"]);
  });

  it("says Not running of a stopped address, and offers no preview to open there", () => {
    const app = reducedOf(member, "claims-portal");
    const { peeked } = peek({ ...app, envs: { preview: { ...app.envs!.preview!, state: "stopped" } } }, member);
    expect(within(peeked.getByRole("region", { name: FAST.envs })).getByText(STATUS.notRunning)).toBeDefined();
    expect(peeked.queryByRole("link", { name: FAST.openPreview })).toBeNull();
  });

  it("gives a reader with no access the name, owner and Ask for access, and nothing of where it runs", () => {
    const { peeked } = peek(reducedOf(member, "quote-engine"), member);
    expect(peeked.getByText(FLEET.noAccess)).toBeDefined();
    expect(peeked.getByText("No owner")).toBeDefined();
    expect(peeked.getByRole("button", { name: `${S.askForAccess} quote-engine` })).toBeDefined();
    expect(peeked.queryByRole("region", { name: FAST.envs })).toBeNull();
    expect(peeked.queryByRole("button", { name: `${S.askToJoin} quote-engine` })).toBeNull();
  });

  // A responder acts on production from the peek and asks for nothing; where nobody signs in there is nobody to ask.
  it("offers a responder production's Stop and no Ask, and nobody an Ask where people don't sign in", () => {
    const { peeked, unmount } = peek(reducedOf(responder, "claims-archive"), responder);
    expect(peeked.getByRole("button", { name: "Stop production of claims-archive" })).toBeDefined();
    expect(peeked.queryByRole("button", { name: /^Ask / })).toBeNull();
    unmount();
    const { peeked: unsigned } = peek(reducedOf(member, "quote-engine"), member, false);
    expect(unsigned.queryByRole("button", { name: /^Ask / })).toBeNull();
  });
});
