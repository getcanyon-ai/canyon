import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHENTICATED, type FleetPage, type Preferences } from "../api";
import { AUTH, CONNECT, S } from "../strings";
import { sectioned } from "./fleet-sections.testing";
import { Shell } from "./Shell";

const golden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet/page.json"), "utf8")) as FleetPage;
const signedIn: FleetPage = { ...golden, banner: "none", viewer: { display: "Dana Whitfield", role: "admin", github_logins: [], github_link: false } };
const prefs = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/guardrails/preferences.json"), "utf8")) as { preferences_admin: Preferences }).preferences_admin;
const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response;


// What GET /api/v1/getting-started answers, a 404 while a test sets none (big move C).
let startedRead: unknown = null;

// The server answers the fleet from a queue, one page per read (each handed the URL it answers), and the rest as the
// routes say. `row` is what the preferences read answers the shell's setup gate; the golden is an onboarded host.
function server(row: Preferences, ...fleet: ((url: string) => Response)[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/auth/config") return answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true });
    if (url === "/api/v1/preferences" && init?.method !== "PUT") return answer(200, row);
    if (init?.method === "DELETE") return answer(204, null);
    if (url === "/api/v1/getting-started") return startedRead === null ? answer(404, { error: "not_found" }) : answer(200, startedRead);
    if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
    if (url.startsWith("/api/v1/device-grants/")) return answer(404, { error: "not_found" }); // no code is pending, never a fleet page read as a grant (#505)
    return (fleet.length > 1 ? fleet.shift() : fleet[0])?.(url) ?? answer(404, null);
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
}

const signInPage = async (start = "/auth/start", button = "Continue to company sign-in") => {
  expect(await screen.findByText("Meridian Insurance")).toBeDefined();
  expect(screen.getByRole("heading", { name: "Sign in to Canyon" })).toBeDefined();
  expect(screen.getByRole("link", { name: button }).getAttribute("href")).toBe(start);
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText("commission-calc")).toBeNull();
};

// keptNow is the page a sign-in begun ago ms before now kept, as SignIn keeps it.
const keptNow = (hash: string, ago = 0) => {
  sessionStorage.setItem("canyon_return", hash);
  sessionStorage.setItem("canyon_return_at", String(Date.now() - ago));
};

// The browser's own storage, which its tabs share: Node 25's localStorage global shadows jsdom's (Fleet.test.tsx).
beforeEach(() => {
  const held = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value); } });
});

afterEach(() => {
  startedRead = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = "";
  sessionStorage.clear();
});

describe("the shell", () => {
  it("names the org again each time the fleet is shown, so a rename is the heading on the way back", async () => {
    window.location.hash = "#/fleet";
    const names = ["Meridian Insurance", "Meridian UX"];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth: "off", org: names.length > 1 ? names.shift() : names[0], device: false });
      if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
      if (url.startsWith("/api/v1/fleet")) return answer(200, golden);
      return answer(200, prefs);
    }));
    render(<Shell />);
    expect(await screen.findByRole("heading", { name: "Meridian Insurance" })).toBeDefined();
    window.location.hash = "#/audit"; // away from the fleet (the rename itself is under Guardrails)
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Meridian Insurance" })).toBeNull());
    window.location.hash = "#/fleet";
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("heading", { name: "Meridian UX" })).toBeDefined();
  });

  it("replaces the fleet with the sign-in page on a 401, with no rows left behind it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); // findByText polls on real time; the fleet's poll is jumped
    window.location.hash = "#/fleet";
    // Every read answers until the session expires: the rail's read of who is signed in, the fleet's and its sections'.
    let expired = false;
    const sent = server(prefs, (url) => (expired ? answer(401, { error: "unauthenticated", message: "sign in to Canyon" }) : answer(200, sectioned(signedIn, url))));
    render(<Shell />);
    expect(await screen.findByText("commission-calc")).toBeDefined();
    expired = true;
    await vi.advanceTimersByTimeAsync(10000); // the poll: the session has expired
    await signInPage();
    expect(screen.getByText("Your session ended")).toBeDefined(); // a read in this tab was answered, so this one ended
    expect(screen.queryByText("You're signed out of Canyon")).toBeNull(); // nobody chose to sign out
    const before = sent().length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(sent().length).toBe(before); // the screen behind it is gone, so nothing keeps polling
  });

  // The server answers the same 401 for no session and for one that ended: only a tab whose read was
  // answered had one to end (design/specs/screens.md, A0).
  it("says nothing about a session ending when the tab's first read answers 401", async () => {
    window.location.hash = "#/fleet";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/auth/config"
      ? answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true })
      : answer(401, { error: "unauthenticated", message: "sign in to Canyon" })));
    render(<Shell />);
    await signInPage();
    expect(screen.queryByText("Your session ended")).toBeNull();
    expect(screen.queryByText("You're signed out of Canyon")).toBeNull();
  });

  // The run an audit row's view → names is the app page's to read; the app's id stops at the "?".
  it("opens #/apps/<id>?run= on that app, reading that run", async () => {
    window.location.hash = "#/apps/claims-portal?run=gr_6c12";
    // The app page reads its run only for a reader on the app's team, so the project read answers a team row.
    const status = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/app-page/claims-portal.json"), "utf8")) as { status: unknown }).status;
    const egress = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/egress/claims-portal.json"), "utf8")) as { project_read: unknown; setting_member: unknown };
    const sent = server(prefs, () => answer(200, signedIn));
    const routed = vi.mocked(fetch);
    const base = routed.getMockImplementation()!;
    routed.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      if (url === "/api/v1/projects/claims-portal") return answer(200, { project: golden.apps.find((app) => app.id === "claims-portal") });
      if (url === "/api/v1/projects/claims-portal/status") return answer(200, status);
      if (url === "/api/v1/projects/claims-portal/access") return answer(200, { everyone: null, entries: [], roles: [], requests: [] });
      // The Outbound card's two reads, the contract's: answered by the fleet's fallback, they crashed the card after the test
      if (url === "/api/v1/projects/claims-portal/egress") return answer(200, egress.project_read);
      if (url === "/api/v1/egress") return answer(200, egress.setting_member);
      if (String(url).startsWith("/api/v1/gate-runs/")) return answer(200, { run: { id: "gr_6c12", package: "pkg_7a1c", state: "clean", blocking: 0, warnings: 0, findings: [] } });
      return base(url, init);
    });
    render(<Shell />);
    await waitFor(() => expect(sent()).toContain("GET /api/v1/gate-runs/gr_6c12"));
    expect(sent()).toContain("GET /api/v1/projects/claims-portal");
  });

  // The link an egress refusal carries (contracts/routes.md, The check): the app's page, scrolled to its Outbound card.
  it("opens #/apps/<id>/outbound on that app, at its Outbound card", async () => {
    window.location.hash = "#/apps/claims-portal/outbound";
    const status = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/app-page/claims-portal.json"), "utf8")) as { status: unknown }).status;
    const egress = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/egress/claims-portal.json"), "utf8")) as { project_read: unknown; setting_member: unknown };
    const sent = server(prefs, () => answer(200, signedIn));
    const routed = vi.mocked(fetch);
    const base = routed.getMockImplementation()!;
    routed.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      if (url === "/api/v1/projects/claims-portal") return answer(200, { project: golden.apps.find((app) => app.id === "claims-portal") });
      if (url === "/api/v1/projects/claims-portal/status") return answer(200, status);
      if (url === "/api/v1/projects/claims-portal/access") return answer(200, { everyone: null, entries: [], roles: [], requests: [] });
      if (url === "/api/v1/projects/claims-portal/egress") return answer(200, egress.project_read);
      if (url === "/api/v1/egress") return answer(200, egress.setting_member);
      if (String(url).startsWith("/api/v1/gate-runs/")) return answer(200, { run: { id: "gr_6c12", package: "pkg_7a1c", state: "clean", blocking: 0, warnings: 0, findings: [] } });
      return base(url, init);
    });
    const scrolled = vi.fn(); // jsdom has no scrollIntoView; the stub is removed below
    Element.prototype.scrollIntoView = scrolled;
    try {
      render(<Shell />);
      const card = await screen.findByRole("region", { name: "Outbound" });
      expect(sent()).toContain("GET /api/v1/projects/claims-portal");
      expect(sent().some((line) => line.includes("/projects/claims-portal/outbound"))).toBe(false);
      expect(scrolled.mock.contexts).toEqual([card]);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // Each tab is its own address (big move B): going from one to another is a hashchange the page follows without being
  // drawn anew, so nothing is read again for it.
  it("follows #/apps/<id>/<tab> to another tab without drawing the page anew", async () => {
    window.location.hash = "#/apps/claims-portal";
    const project = {
      id: "claims-portal", name: "claims-portal", owners: [],
      access: { level: "owner", everyone: false, people: 0, groups: 0, requests: 0 },
      gate_state: "clean", envs: {}, latest: { package: "pkg_1", stage: "created", since: new Date().toISOString() },
    };
    const status = { project: project.id, envs: {}, last_run: null, receipt: { org: "Meridian", blocked_by: [], rules: [] }, earlier: [] };
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      sent.push(url);
      if (url === "/api/v1/projects/claims-portal") return Promise.resolve(answer(200, { project }));
      if (url === "/api/v1/projects/claims-portal/status") return Promise.resolve(answer(200, status));
      return Promise.resolve(answer(404, null));
    }));
    render(<Shell />);
    // The heading is drawn from the address before the page's first read goes out, so the page's first read is waited on, not
    // the heading: the status read is asked once the project read has answered (#505).
    await waitFor(() => expect(sent).toContain("/api/v1/projects/claims-portal/status"));
    const heading = screen.getByRole("heading", { level: 1, name: "claims-portal" });
    const reads = sent.filter((url) => url === "/api/v1/projects/claims-portal").length;
    window.location.hash = "#/apps/claims-portal/history";
    await waitFor(() => expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByRole("heading", { level: 1, name: "claims-portal" })).toBe(heading);
    expect(sent.filter((url) => url === "/api/v1/projects/claims-portal").length).toBe(reads);
    window.location.hash = "";
  });

  // A failed /auth/config read must never be read as "oidc" — that guess asks, and 404s, on a host
  // with no sign-in: `auth` stays null, so the app page's Access card asks nothing, exactly as it
  // would while the read is merely still in flight (canyonv2-028b).
  it("a failed /auth/config read leaves the app page's Access card silent, not guessing oidc", async () => {
    window.location.hash = "#/apps/claims-portal";
    const project = {
      id: "claims-portal", name: "claims-portal", owners: [],
      access: { level: "owner", everyone: false, people: 0, groups: 0, requests: 0 },
      gate_state: "clean", envs: {}, latest: { package: "pkg_1", stage: "created", since: new Date().toISOString() },
    };
    const status = { project: project.id, envs: {}, last_run: null, receipt: { org: "Meridian", blocked_by: [], rules: [] }, earlier: [] };
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      sent.push(url);
      if (url === "/auth/config") return Promise.reject(new Error("network down"));
      if (url === "/api/v1/projects/claims-portal") return Promise.resolve(answer(200, { project }));
      if (url === "/api/v1/projects/claims-portal/status") return Promise.resolve(answer(200, status));
      return Promise.resolve(answer(404, null));
    }));
    render(<Shell />);
    await screen.findByRole("heading", { level: 1, name: "claims-portal" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent.some((url) => url.includes("/access"))).toBe(false);
  });

  // "#/apps/" and "#/no-access/" with no app named are not routes either screen can serve: the
  // fleet renders instead, exactly as it would for any other hash neither screen recognises, and
  // nothing shaped like a project request goes out for the id neither of them has (canyonv2-028b).
  it.each(["#/apps/", "#/no-access/"])("%s with no id falls through to the fleet, asking nothing project-shaped", async (route) => {
    window.location.hash = route;
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByRole("heading", { level: 1, name: "Meridian Insurance" })).toBeDefined();
    expect(sent().some((request) => request.includes("/api/v1/projects/"))).toBe(false);
  });

  // Get started (big move C): the rail offers it above Fleet while the reader's checklist is incomplete and not dismissed,
  // as the getting-started read says, and #/start is its page.
  it("offers Get started in the rail while the checklist is incomplete, and opens it at #/start", async () => {
    startedRead = { steps: [{ id: "cli", done: true }, { id: "agents", done: false }, { id: "deploy", done: false }, { id: "production", done: false }, { id: "share", done: false }], dismissed: false };
    window.location.hash = "#/start";
    server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByRole("link", { name: "Get started", current: "page" })).toBeDefined();
    expect(await screen.findByRole("heading", { name: "Get started", level: 1 })).toBeDefined();
  });

  it("offers no Get started once the checklist is dismissed", async () => {
    startedRead = { steps: [{ id: "cli", done: false }, { id: "agents", done: false }, { id: "deploy", done: false }, { id: "production", done: false }, { id: "share", done: false }], dismissed: true };
    window.location.hash = "#/audit";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    await waitFor(() => expect(sent()).toContain("GET /api/v1/getting-started"));
    expect(await screen.findByText("Dana Whitfield")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Get started" })).toBeNull();
  });

  // Connect an agent is a rail item of its own, every role's (big move C): #/connect is its page, the rail marking it.
  it("opens #/connect on Connect an agent, marked in the rail", async () => {
    window.location.hash = "#/connect";
    server(prefs);
    render(<Shell />);
    expect(await screen.findByRole("heading", { name: CONNECT.title, level: 1 })).toBeDefined();
    expect(screen.getByRole("link", { name: CONNECT.title, current: "page" }).getAttribute("href")).toBe("#/connect");
    expect(screen.queryByRole("region", { name: "Sign-ins" })).toBeNull(); // the sessions are Settings › Sign-ins'
  });

  it("opens #/settings on the host's front door", async () => {
    window.location.hash = "#/settings";
    const sent = server(prefs);
    render(<Shell />);
    await waitFor(() => expect(sent()).toContain("GET /api/v1/front-door"));
  });

  // #277: a page's address from before its rename lands on the page that holds it now, its query kept, and Back has no
  // step that moves on again: on the first page drawn, and on a link followed later.
  it("sends each renamed page's old address to the page that holds it now", async () => {
    const MOVES = [
      ["#/settings/organisation", "#/settings/general"], ["#/settings/ai", "#/settings/general"],
      ["#/settings/databases", "#/settings/database-sessions"], ["#/settings/integrations", "#/settings/notifications"],
      ["#/settings/agents", "#/connect"], // Connect an agent is the rail's own page (big move C)
      ["#/guardrails/policies", "#/guardrails/rules"], ["#/guardrails/pipeline", "#/guardrails/rules"], ["#/guardrails/agents", "#/guardrails/instructions"],
    ];
    server(prefs, () => answer(404, { error: "not_found" })); // what each page reads is its own test's: this one is the address
    for (const [old, now] of MOVES) {
      window.location.hash = `${old}?from=cli`;
      const steps = window.history.length;
      const { unmount } = render(<Shell />);
      expect(window.location.hash).toBe(`${now}?from=cli`);
      expect(window.history.length).toBe(steps);
      unmount();
    }
    window.location.hash = "#/fleet";
    render(<Shell />);
    act(() => { window.location.hash = "#/settings/ai"; });
    await waitFor(() => expect(window.location.hash).toBe("#/settings/general"));
    expect(await screen.findByRole("link", { name: "General", current: "page" })).toBeDefined();
  });

  // D16: leaving a page with typing not saved asks first. The address goes back to the page, Keep editing keeps the typing,
  // and Discard goes where the person was going; with nothing typed, leaving asks nothing. A reload or a closed tab asks
  // the browser's own question.
  it("asks before leaving a page with typing not saved, and only then", async () => {
    window.location.hash = "#/settings/general";
    server(prefs, () => answer(200, signedIn));
    const { unmount } = render(<Shell />);
    const field = await screen.findByRole("textbox", { name: "Organization name" });
    const unload = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(unload()).toBe(false);
    fireEvent.change(field, { target: { value: "Meridian Group" } });
    expect(unload()).toBe(true);
    act(() => { window.location.hash = "#/fleet"; });
    const question = await screen.findByRole("dialog", { name: "Discard your changes?" });
    expect(window.location.hash).toBe("#/settings/general");
    fireEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Organization name" })).toHaveProperty("value", "Meridian Group");
    act(() => { window.location.hash = "#/fleet"; });
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Discard your changes?" })).getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Meridian Insurance" })).toBeDefined();
    expect(window.location.hash).toBe("#/fleet");
    expect(unload()).toBe(false);
    act(() => { window.location.hash = "#/settings/general"; });
    expect(await screen.findByRole("textbox", { name: "Organization name" })).toBeDefined();
    act(() => { window.location.hash = "#/fleet"; });
    expect(await screen.findByRole("heading", { level: 1, name: "Meridian Insurance" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
  });

  // The org's name comes from the config read the shell already makes: no second request for it.
  it("heads the fleet with the org /auth/config names", async () => {
    window.location.hash = "#/fleet";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByRole("heading", { level: 1, name: "Meridian Insurance" })).toBeDefined();
    expect(sent().filter((request) => request === "GET /auth/config")).toHaveLength(1);
  });

  // Where the callback's two refusals land. Only the callback navigates to these routes, so
  // arriving on one is the whole message: there is no marker in the URL and nothing is read back.
  it("resolves #/signin to the sign-in page carrying its failure line", async () => {
    window.location.hash = "#/signin";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByText("Sign-in didn't finish")).toBeDefined();
    await signInPage("/auth/start", "Try again");
    expect(sent()).toEqual(["GET /auth/config"]); // the fleet is never read: nobody is signed in
  });

  it("resolves #/setup-required to one sentence with nothing to click", async () => {
    const sent = server(prefs, () => answer(200, signedIn));
    window.location.hash = "#/setup-required";
    render(<Shell />);
    expect(await screen.findByText(AUTH.setupRequired)).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull(); // no way on: "try again" is the one instruction that cannot work here
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Sign in to Canyon")).toBeNull();
    expect(screen.queryByText("Sign-in didn't finish")).toBeNull();
    expect(sent()).toEqual([]); // the screen renders from nothing: an unset-up host has nothing to tell it
  });

  // The dashboard asks two questions before it draws anything: is this host authenticated, and has
  // anybody finished the form. A demo host answers the second one the same way a fresh install does
  // — the marker is null and stays null — so the mode is what separates them, and onboarding must
  // not appear in front of a `docker compose up`.
  it.each([
    ["oidc", true],
    ["off", false],
  ])("a host with a null setup marker under %s renders onboarding: %s", async (auth, onboarding) => {
    window.location.hash = "#/fleet";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth, org: "Meridian Insurance", device: auth === "oidc" });
      if (url === "/api/v1/preferences") return answer(200, { ...prefs, onboarded_at: null });
      if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
      return answer(200, sectioned(signedIn, url));
    }));
    render(<Shell />);
    if (onboarding) expect(await screen.findByText("Set up Canyon")).toBeDefined();
    else expect(await screen.findByText("commission-calc")).toBeDefined();
    expect(screen.queryByText(onboarding ? "commission-calc" : "Set up Canyon")).toBeNull();
  });

  it("signs out through DELETE /api/v1/sessions and then shows the sign-in page", async () => {
    window.location.hash = "#/fleet";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    await screen.findByRole("button", { name: AUTH.signOut });
    fireEvent.click(screen.getByRole("button", { name: AUTH.signOut }));
    await waitFor(() => expect(sent()).toContain("DELETE /api/v1/sessions"));
    await signInPage("/auth/start?prompt=select_account"); // the provider's session outlives Canyon's: the next sign-in asks which account
    expect(screen.getByText("You're signed out of Canyon")).toBeDefined(); // only a sign-out the person chose says it
    // A poll already on its way answers 401 after the sign-out: still a sign-out the person chose.
    act(() => { window.dispatchEvent(new Event(UNAUTHENTICATED)); });
    expect(screen.getByText("You're signed out of Canyon")).toBeDefined();
    expect(screen.getByRole("link", { name: "Continue to company sign-in" }).getAttribute("href")).toBe("/auth/start?prompt=select_account");
  });

  // Signing out was chosen, and the next person at this browser may be another: the address the first one read is out of the
  // bar, so a reload, or Back from the provider, keeps no page for them (#145).
  it("a chosen sign-out leaves no page to come back to, reloaded or not", async () => {
    window.location.hash = "#/audit?range=7d";
    server(prefs, () => answer(200, signedIn));
    const { unmount } = render(<Shell />);
    fireEvent.click(await screen.findByRole("button", { name: AUTH.signOut }));
    expect(await screen.findByText("You're signed out of Canyon")).toBeDefined();
    expect(window.location.hash).toBe("#/fleet");
    unmount(); // a reload: nothing in memory is left
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/auth/config" ? answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true }) : answer(401, { error: "unauthenticated" }))));
    render(<Shell />);
    fireEvent.click(await screen.findByRole("link", { name: "Continue to company sign-in" }));
    expect(sessionStorage.getItem("canyon_return")).toBeNull();
  });

  // A sign-in begun in one tab and given up keeps its page in that tab; a sign-out chosen in another tab of the browser ends
  // it, so whoever signs in next in the first tab opens the fleet (#154). The test's tabs share one window's storage.
  it("a sign-out chosen in another tab leaves the page a tab kept no way back", async () => {
    keptNow("#/apps/claims-portal", 1000); // the first tab's sign-in, a second ago, never finished
    window.location.hash = "#/audit?range=7d"; // the other tab, signed in
    server(prefs, () => answer(200, signedIn));
    const other = render(<Shell />);
    fireEvent.click(await screen.findByRole("button", { name: AUTH.signOut }));
    expect(await screen.findByText("You're signed out of Canyon")).toBeDefined();
    other.unmount();
    window.history.replaceState(null, "", "/"); // the first tab: the callback lands on /, someone signed in
    render(<Shell />);
    expect(await screen.findByRole("heading", { name: "Meridian Insurance" })).toBeDefined();
    expect(window.location.hash).toBe("#/fleet");
  });

  it("a sign-out of a session that had already ended is still one the person chose", async () => {
    window.location.hash = "#/audit?range=7d";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    const button = await screen.findByRole("button", { name: AUTH.signOut });
    const before = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "DELETE" ? answer(401, { error: "unauthenticated" }) : before(url, init))));
    fireEvent.click(button);
    expect(await screen.findByText("You're signed out of Canyon")).toBeDefined();
    expect(window.location.hash).toBe("#/fleet");
    expect(sent().length).toBeGreaterThan(0);
  });

  // A sign-out the server couldn't make (500) leaves the session live and its cookie held: the page stays, and says so (#153).
  // A host that couldn't read the session says so with a 503 (contracts/routes.md; #153): its sentence is shown, and the
  // person is never sent to sign in, since the session may well live.
  it("says the host couldn't check the sign-in, and never asks for a sign-in", async () => {
    window.location.hash = "#/fleet";
    const unread = { error: "session_unread", message: "Canyon couldn't check your sign-in just now. Try again in a moment." };
    server(prefs, () => answer(503, unread));
    render(<Shell />);
    expect(await screen.findByText(unread.message)).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Sign in to Canyon" })).toBeNull();
    expect(window.location.hash).toBe("#/fleet");
  });

  it("a sign-out the server couldn't make keeps the page and says it failed", async () => {
    window.location.hash = "#/audit?range=7d";
    server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    const button = await screen.findByRole("button", { name: AUTH.signOut });
    const before = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "DELETE" ? answer(500, { error: "internal", message: "internal error" }) : before(url, init))));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe(AUTH.signOutFailed);
    expect(screen.queryByText("You're signed out of Canyon")).toBeNull();
    expect(window.location.hash).toBe("#/audit?range=7d");
    expect(screen.getByRole("button", { name: AUTH.signOut })).toBeDefined(); // to try again
  });

  it("a sign-out on a step of signing in stays on it, to be come back to", async () => {
    window.location.hash = "#/device?code=K7QP-4RXM";
    server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    await waitFor(() => expect(document.title).not.toBe(""));
    act(() => { window.dispatchEvent(new CustomEvent(UNAUTHENTICATED, { detail: "signed-out" })); });
    expect(window.location.hash).toBe("#/device?code=K7QP-4RXM");
  });

  // The rail names who is signed in on every page, from one read of the fleet; a host with sign-in
  // off has nobody to name, so it never asks.
  it("names the signed-in person at the foot of the rail on a page that is not the fleet", async () => {
    window.location.hash = "#/audit";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByText("Dana Whitfield")).toBeDefined();
    expect(screen.getByRole("button", { name: AUTH.signOut })).toBeDefined();
    expect(sent().filter((line) => line.startsWith("GET /api/v1/fleet?limit=1"))).toEqual(["GET /api/v1/fleet?limit=1"]); // the audit's App filter reads its own
  });

  // Every member reads Guardrails, read-only (design/PERMISSIONS.md; wave 2): the rail offers it to a member as to an admin.
  it("offers Guardrails in the rail to an admin and to a member", async () => {
    window.location.hash = "#/audit";
    server(prefs, () => answer(200, { ...signedIn, viewer: { display: "Sam Reyes", role: "member", github_logins: [], github_link: false } }));
    const { unmount } = render(<Shell />);
    expect(await screen.findByText("Sam Reyes")).toBeDefined();
    expect(screen.getByRole("link", { name: "Guardrails" })).toBeDefined();
    unmount();
    server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    expect(await screen.findByRole("link", { name: "Guardrails" })).toBeDefined();
  });

  // The preferences read the setup gate already makes names the reader's role, so an admin's rail offers Guardrails on its
  // first paint, before the fleet's read answers (the v0.11.0 role walk caught the rail without it), and a member's never.
  it("offers Guardrails to an admin from the first paint, before the fleet's read answers", async () => {
    window.location.hash = "#/audit";
    server(prefs, () => new Promise<Response>(() => {}) as unknown as Response); // the fleet's read never answers
    const { unmount } = render(<Shell />);
    expect(await screen.findByRole("link", { name: "Guardrails" })).toBeDefined();
    unmount();
    server({ ...prefs, viewer: { ...prefs.viewer!, role: "member" } }, () => new Promise<Response>(() => {}) as unknown as Response);
    render(<Shell />);
    expect(await screen.findByRole("link", { name: "Audit" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Guardrails" })).toBeDefined(); // a member's too, from the first paint
  });

  // A host in setup answers every read but preferences with 409, so the name is asked for only once
  // onboarding is done; the person who finishes it sees themselves at the foot of the rail.
  it("names the person who finishes onboarding, asking only after it is done", async () => {
    window.location.hash = "#/fleet";
    let onboarded = false;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true });
      if (url === "/api/v1/preferences") {
        if (init?.method === "PUT") onboarded = true;
        return answer(200, { ...prefs, onboarded_at: onboarded ? "2026-10-02T00:00:00Z" : null });
      }
      if (!onboarded) return answer(409, { error: "setup_required", message: "Canyon is being set up" });
      if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
      return answer(200, signedIn);
    });
    vi.stubGlobal("fetch", fetch);
    render(<Shell />);
    expect(await screen.findByText("Set up Canyon")).toBeDefined();
    expect(fetch.mock.calls.filter(([url]) => url.startsWith("/api/v1/fleet"))).toEqual([]);
    for (let step = 0; step < 3; step++) fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Finish setup" }));
    expect(await screen.findByRole("button", { name: AUTH.signOut })).toBeDefined(); // the rail's foot, beside the name
  });

  // The CLI's approval page, opened at #/device as the CLI's link names it (the rail no longer offers it: the UX
  // review), with an empty code field, and nothing on the way lists or asks for a pending request (design/AUTH.md,
  // device-code phishing).
  it("opens the CLI approval page at its address, its code field empty, asking for no request", async () => {
    window.location.hash = "#/audit";
    const sent = server(prefs, () => answer(200, signedIn));
    render(<Shell />);
    await screen.findByRole("navigation", { name: "Canyon" });
    expect(screen.queryByRole("link", { name: "Approve a CLI sign-in" })).toBeNull();
    window.location.hash = "#/device";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("textbox", { name: AUTH.deviceCode })).toHaveProperty("value", "");
    expect(screen.getByText(AUTH.deviceEnter)).toBeDefined();
    expect(sent().filter((one) => one.includes("device"))).toEqual([]);
  });

  // On the fleet the rail asks nothing of its own: the fleet reads the same counts every ten seconds and hands them over,
  // and its first read is the view's, with the role the preferences read gave (#444: one more read ahead of the fleet's).
  // Leaving the fleet, the rail reads its own at once.
  it("takes the rail's count and name from the fleet's own read on the fleet, and reads its own off it", async () => {
    window.location.hash = "#/fleet";
    const sent = server(prefs, (url) => answer(200, sectioned(signedIn, url)));
    render(<Shell />);
    const rail = within(await screen.findByRole("navigation", { name: "Canyon" }));
    expect(await rail.findByText("Dana Whitfield")).toBeDefined(); // the foot's name, from the fleet's read
    expect(rail.getByRole("link", { name: /^Fleet/ }).textContent).toContain(String(signedIn.tiles.needs_you));
    const fleet = () => sent().filter((line) => line.startsWith("GET /api/v1/fleet") && !line.includes("needs_you"));
    expect(fleet()).toEqual(["GET /api/v1/fleet?sections=true&limit=25"]); // the view's one read, no rail's, no first read for the role
    window.location.hash = "#/audit";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(sent()).toContain("GET /api/v1/fleet?limit=1"));
  });

  // A read still on its way when the person moves to the device page is not the end of the foot.
  it("asks again on the next page when the first read never came back", async () => {
    window.location.hash = "#/audit";
    let first = true;
    const fetch = vi.fn(async (url: string) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true });
      if (url === "/api/v1/preferences") return answer(200, prefs);
      if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
      if (url === "/api/v1/fleet?limit=1" && first) { first = false; return answer(500, null); }
      return answer(200, signedIn);
    });
    vi.stubGlobal("fetch", fetch);
    render(<Shell />);
    await waitFor(() => expect(fetch.mock.calls.map(([url]) => url)).toContain("/api/v1/fleet?limit=1"));
    expect(screen.queryByText("Dana Whitfield")).toBeNull();
    window.location.hash = "#/device";
    fireEvent(window, new HashChangeEvent("hashchange"));
    window.location.hash = "#/audit";
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(await screen.findByText("Dana Whitfield")).toBeDefined();
  });

  // The rail's Fleet and the tab carry what needs the reader, read again every 30 seconds (D15): the count, one in the
  // singular, nothing at none; ? while nothing is counted and some deployments couldn't be checked; and ? while the read
  // fails, never the last number, nor nothing, which reads as all clear.
  it("keeps the rail's count and the tab to what the last read said", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.location.hash = "#/audit";
    const read = (needs_you: number, unchecked = 0) => () => answer(200, { ...signedIn, tiles: { ...signedIn.tiles, needs_you }, unchecked });
    const queue = [read(3), read(1), read(0), read(0, 2), read(2), () => answer(503, { error: "unavailable", message: "the database didn't answer" })];
    const fetch = vi.fn(async (url: string) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth: "oidc", org: "Meridian Insurance", device: true });
      if (url === "/api/v1/preferences") return answer(200, prefs);
      if (url.startsWith("/api/v1/audit")) return answer(200, { events: [], total: 0, page: 1, next: null });
      if (url === "/api/v1/fleet?limit=1") return (queue.length > 1 ? queue.shift()! : queue[0]!)();
      return answer(200, signedIn); // the audit's App filter
    });
    vi.stubGlobal("fetch", fetch);
    render(<Shell />);
    const fleet = () => screen.getByRole("link", { name: /^Fleet/ });
    const next = () => act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(fleet().textContent).toBe("Fleet33 things need you"));
    await waitFor(() => expect(document.title).toBe("(3) Meridian Insurance · Canyon"));
    await next();
    await waitFor(() => expect(fleet().textContent).toBe("Fleet11 thing needs you"));
    await waitFor(() => expect(document.title).toBe("(1) Meridian Insurance · Canyon"));
    await next();
    await waitFor(() => expect(fleet().textContent).toBe("Fleet"));
    await waitFor(() => expect(document.title).toBe("Meridian Insurance · Canyon"));
    await next();
    await waitFor(() => expect(fleet().textContent).toBe(`Fleet?${S.needsRailUnchecked}`));
    await waitFor(() => expect(document.title).toBe("(?) Meridian Insurance · Canyon"));
    await next();
    await waitFor(() => expect(fleet().textContent).toBe("Fleet22 things need you"));
    await next();
    await waitFor(() => expect(fleet().textContent).toBe(`Fleet?${S.needsRailUnread}`));
    await waitFor(() => expect(document.title).toBe("(?) Meridian Insurance · Canyon"));
  });

  // The rail's count is everyone's, a demo's anonymous admin's too (D15); the name at its foot is a signed-in person's alone.
  it("asks nobody's name on a host with sign-in off, only what needs them", async () => {
    window.location.hash = "#/audit";
    const fetch = vi.fn(async (url: string) => {
      if (url === "/auth/config") return answer(200, { canyon: true, auth: "off", org: "Meridian Insurance", device: false });
      if (url.startsWith("/api/v1/fleet")) return answer(200, signedIn); // the audit's App filter
      return answer(200, { events: [], total: 0, page: 1, next: null });
    });
    vi.stubGlobal("fetch", fetch);
    render(<Shell />);
    expect(await screen.findByRole("link", { name: "Audit" })).toBeDefined();
    expect(await screen.findByRole("link", { name: "Guardrails" })).toBeDefined(); // everyone is the anonymous admin
    await waitFor(() => expect(fetch.mock.calls.map(([url]) => url).filter((url) => url === "/api/v1/fleet?limit=1")).toEqual(["/api/v1/fleet?limit=1"]));
    expect(screen.queryByRole("button", { name: AUTH.signOut })).toBeNull();
    expect(screen.queryByText("Dana Whitfield")).toBeNull();
  });

  // The callback lands on /, and a sign-in begun on the device page or an app's no-access page comes
  // back to it, once: the page kept is cleared as it is read, and nothing else is ever restored.
  it("comes back from a sign-in to the page it was begun on, once", async () => {
    server(prefs, () => answer(200, signedIn));
    keptNow("#/device?code=K7QP-4RXM");
    render(<Shell />);
    await waitFor(() => expect(window.location.hash).toBe("#/device?code=K7QP-4RXM"));
    expect(sessionStorage.getItem("canyon_return")).toBeNull();
  });

  it("keeps the page through a refused sign-in, which lands on #/signin, not /", async () => {
    server(prefs, () => answer(200, signedIn));
    keptNow("#/no-access/claims-portal");
    window.location.hash = "#/signin";
    render(<Shell />);
    expect(await screen.findByText("Sign-in didn't finish")).toBeDefined();
    expect(sessionStorage.getItem("canyon_return")).toBe("#/no-access/claims-portal");
  });

  it("comes back to the page a link named", async () => {
    server(prefs, () => answer(200, signedIn));
    keptNow("#/audit?range=7d");
    render(<Shell />);
    await waitFor(() => expect(window.location.hash).toBe("#/audit?range=7d"));
    expect(sessionStorage.getItem("canyon_return")).toBeNull();
  });

  // A sign-in given up leaves its page kept; past the sign-in's 10 minutes the next visit to the front page opens the fleet (#154).
  it("opens no page kept by a sign-in that was never finished", async () => {
    server(prefs, () => answer(200, signedIn));
    keptNow("#/apps/claims-portal", 10 * 60_000 + 1);
    render(<Shell />);
    expect(await screen.findByRole("heading", { name: "Meridian Insurance" })).toBeDefined();
    expect(window.location.hash).toBe("#/fleet");
    expect(sessionStorage.getItem("canyon_return")).toBeNull();
  });

  it("restores nothing that is not one of those pages", async () => {
    server(prefs, () => answer(200, signedIn));
    keptNow("#/apps/claims-portal/../../evil");
    render(<Shell />);
    expect(await screen.findByRole("heading", { name: "Meridian Insurance" })).toBeDefined();
    expect(window.location.hash).toBe("#/fleet"); // where every other sign-in lands
    expect(sessionStorage.getItem("canyon_return")).toBeNull();
  });
});
