import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stamp } from "../ui/Age";
import type { EgressSetting, FrontDoorRead, Preferences, ProjectEgress } from "../api";
import { AUTH, DATABASES, PATCHING, S, SAVE } from "../strings";
// The yes of the question a change to how apps call out asks first (D16), whichever way it goes.
const VIA_YES = new RegExp(`^(${S.viaYes}|${S.viaYesOff})$`);

// A line with a link inside, matched by its whole text: the licence lines link Settings › Licence (#372).
const whole = (line: string) => (_: string, el: Element | null) => el?.tagName === "SPAN" && el.textContent === line;
import { RailContext } from "../ui/Rail";
import { Settings } from "./Settings";

// The contract's own front door: its PUT is what the form sends, its GET what the server answers.
const golden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/front-door/meridian.json"), "utf8")) as {
  put: unknown; refusal: { error: string; message: string }; get: FrontDoorRead; get_unprobed: FrontDoorRead;
};
const prefs = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/guardrails/preferences.json"), "utf8")) as { preferences_admin: Preferences; preferences_member: Preferences };
const unset: FrontDoorRead = { ...golden.get, front_door: null, warning: "" };
const BY = /^Set by Dana Whitfield, \d+ (days?|months?) ago$/; // the door's byline, in words (#331)
const ARN = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/canyon/0123456789abcdef";
// The probe's switch sentence (contracts/executor.md, POST /probe) and D5's probe_unavailable message.
const NETWORK_POLICY = 'This cluster does not enforce NetworkPolicy, so an app\'s port could be reached without signing in. Turn enforcement on (on EKS: enableNetworkPolicy "true" and NETWORK_POLICY_ENFORCING_MODE "strict" in the vpc-cni add-on) and save again.';
const UNAVAILABLE = "Canyon could not finish checking this cluster. Try again in a minute; if it keeps failing, Canyon's log says why.";
// D5's lines on whether a grant to a person applies through the front door, which the server answers (#2299).
const OTHER_ISSUER = "People sign in at this front door through another issuer than Canyon's, so an app shared with a person won't let them in. Sharing with a group or with everyone still does.";
const ALB_ONLY = "Sharing an app with one person works only when your load balancer signs people in through Canyon. Sharing with a group or with everyone works either way.";
// D5's gateway-sign-in lines (design/EXPERIENCE.md; #2316): the front door's egress_note, and PUT canyon's 409 there.
const DISCOVERY_NOTE = "Canyon couldn't read your sign-in provider's discovery document yet and keeps trying every minute; until it does, apps whose outbound mode is allowlist can't sign people in.";
const GATEWAY_NOTE = "Apps routed through Canyon can't reach a sign-in served through this cluster's own gateway, so nobody can sign in to them. Use another sign-in provider here, or turn off Through Canyon in Settings › Outbound calls.";
const GATEWAY_REFUSED = "Apps routed through Canyon can't reach a sign-in served through this cluster's own gateway, so nobody could sign in to them. Set the front door to another sign-in provider, or leave this off.";

// The server answers the reads from what the test hands it and every PUT from `put`, which a test
// holds open to look at the screen while the probe runs. It returns the PUT bodies sent.
type Answer = { status?: number; body?: unknown; pending?: string }; // pending: the answer's Canyon-Egress-Pending (#2789)
function server(door: FrontDoorRead, put: Answer | (() => Promise<Answer>) = { status: 404 }, record = prefs.preferences_admin, auth: "oidc" | "off" = "oidc") {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const { status = 200, body } = url === "/auth/config" ? { body: { canyon: true, auth } } : url === "/api/v1/preferences" ? { body: record } : url === "/api/v1/platform-webhook" || url === "/api/v1/platform-repo" ? { body: null }
      : url === "/api/v1/patching/identities" ? { status: 404, body: { error: "not_found" } } : init?.method === "PUT" ? (typeof put === "function" ? await put() : put) : { body: door };
    return { ok: status < 300, status, json: async () => body } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.filter(([url, init]) => url === "/api/v1/front-door" && init?.method === "PUT").map(([, init]) => JSON.parse(String(init?.body)) as unknown);
}
const save = () => screen.getByRole("button", { name: S.frontDoorSave });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ""; });

// The pages of Settings, one at a time, each its own address: the bare route is General.
describe("Settings' pages", () => {
  // A member who opens Settings › Notifications by its address reads whose it is, and Canyon asks nothing of the channels.
  it("tells a member Notifications is an admin's", async () => {
    window.location.hash = "#/settings/notifications";
    server(golden.get, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByText(S.integrationsAdmin)).toBeDefined();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).not.toContain("/api/v1/integrations/channels");
  });

  // Settings' pages under three headings, You, Organization and This Canyon (big move C): bare #/settings opens General,
  // the one shown marked. A member sees no heading with no page for them.
  it("opens on General and names the pages under You, Organization and This Canyon, the one shown marked", async () => {
    window.location.hash = "#/settings";
    server(golden.get);
    const { unmount } = render(<Settings />);
    expect(await screen.findByLabelText("Organization name")).toBeDefined();
    const nav = () => within(screen.getByRole("navigation", { name: "Settings" }));
    const grouped = () => nav().getAllByRole("group").map((group) => [group.getAttribute("aria-label"), within(group).getAllByRole("link").map((one) => [one.firstChild?.textContent, one.getAttribute("href")])]);
    expect(grouped()).toEqual([
      ["You", [["Sign-ins", "#/settings/sign-ins"], ["GitHub account", "#/settings/github-account"]]],
      ["Organization", [["General", "#/settings/general"], ["People", "#/settings/people"], ["Database sessions", "#/settings/database-sessions"],
        ["Notifications", "#/settings/notifications"], ["Outbound calls", "#/settings/outbound"], ["Patching", "#/settings/patching"]]],
      ["This Canyon", [["Hosting", "#/settings/hosting"], ["GitHub", "#/settings/github"], ["Licence", "#/settings/licence"], ["Telemetry", "#/settings/telemetry"]]],
    ]);
    expect(nav().getByRole("link", { name: "General", current: "page" })).toBeDefined();
    expect(screen.getByText(S.aiOn)).toBeDefined(); // General holds whether AI review is on, under the org's name
    unmount();
    server(golden.get, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    await screen.findByText("Organization name");
    // Notifications (#2725), Patching (design/PERMISSIONS.md, Platform patches), GitHub, Licence and Telemetry (#2879) are
    // an admin's alone; every member reads the rest.
    expect(grouped()).toEqual([
      ["You", [["Sign-ins", "#/settings/sign-ins"], ["GitHub account", "#/settings/github-account"]]],
      ["Organization", [["General", "#/settings/general"], ["People", "#/settings/people"], ["Database sessions", "#/settings/database-sessions"], ["Outbound calls", "#/settings/outbound"]]],
      ["This Canyon", [["Hosting", "#/settings/hosting"]]],
    ]);
  });

  // On a phone the tabs scroll sideways: the page shown is scrolled into view, never left off-screen.
  it("scrolls the page shown into view among the tabs", async () => {
    const scrolled = vi.fn(); // jsdom has no scrollIntoView; the stub is removed below
    Element.prototype.scrollIntoView = scrolled;
    try {
      window.location.hash = "#/settings/telemetry";
      server(golden.get);
      render(<Settings />);
      expect(await screen.findByRole("region", { name: "AI review" }).catch(() => null)).toBeNull(); // the reads have landed, and Settings drew again
      const shown = await screen.findByRole("link", { name: "Telemetry", current: "page" });
      // on the tab shown alone, centred, once the strip holds its tabs: again only as the reads land an admin's tabs into it
      expect(scrolled.mock.contexts.length).toBeGreaterThan(0);
      expect(scrolled.mock.contexts.every((one) => one === shown)).toBe(true);
      expect(scrolled.mock.calls.every(([how]) => JSON.stringify(how) === JSON.stringify({ inline: "center", block: "nearest" }))).toBe(true);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("People shows who may sign in and who administers Canyon", async () => {
    window.location.hash = "#/settings/people";
    server(golden.get);
    render(<Settings />);
    expect(await screen.findByRole("region", { name: "Who may sign in" })).toBeDefined();
    expect(screen.getByRole("region", { name: "Who administers Canyon" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull(); // nothing typed yet, so nothing to save (D16)
  });

  // You › Sign-ins is every member's: the sessions, with Disconnect; Connect an agent is the rail's own page now (big
  // move C), and People keeps the admin's forms alone.
  it("Sign-ins holds the sessions, and neither Connect an agent nor People does", async () => {
    window.location.hash = "#/settings/sign-ins";
    server(golden.get, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("region", { name: "Sign-ins" })).toBeDefined();
    expect(screen.queryByText("Signed in now")).toBeNull(); // the page's own heading names it (#415)
    expect(screen.queryByRole("region", { name: "Connect an agent" })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Sign-ins", current: "page" }).getAttribute("href")).toBe("#/settings/sign-ins");
    cleanup();
    window.location.hash = "#/settings/people";
    server(golden.get);
    render(<Settings />);
    await screen.findByRole("region", { name: "Who may sign in" });
    expect(screen.queryByRole("region", { name: "Connect an agent" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Sign-ins" })).toBeNull();
  });

  // Every page opens with its name as the column says it, at the same top, Beta beside it where the column has it
  // (#415): General and GitHub account had none, and Sign-ins was headed "Signed in now". One heading of that name each.
  const PAGES = [["sign-ins", "Sign-ins"], ["github-account", "GitHub account"], ["general", "General"], ["people", "People"],
    ["database-sessions", "Database sessions"], ["notifications", "Notifications"], ["outbound", "Outbound calls"], ["patching", "Patching"],
    ["hosting", "Hosting"], ["github", "GitHub"], ["licence", "Licence"], ["telemetry", "Telemetry"]] as const;
  for (const [key, label] of PAGES) {
    // An admin's GitHub and Notifications read routes this test's server doesn't answer: their own tests draw them.
    const readers = key === "github" || key === "notifications" ? [["a member", prefs.preferences_member]] as const
      : [["an admin", prefs.preferences_admin], ["a member", prefs.preferences_member]] as const;
    for (const [who, record] of readers) {
      it(`${key} opens with its name for ${who}`, async () => {
        window.location.hash = `#/settings/${key}`;
        server(golden.get, { status: 404 }, record);
        render(<Settings />);
        // Beta reads after the word, with what it means (EXPERIENCE.md D5)
        const name = key === "outbound" || key === "patching" ? new RegExp(`^${label} ${S.beta}:`) : label;
        const heading = await screen.findByRole("heading", { level: 2, name });
        const column = screen.getByRole("navigation", { name: "Settings" }).nextElementSibling!;
        expect(column.querySelector("h2")).toBe(heading);
        await new Promise((r) => setTimeout(r, 20)); // every read in
        expect(screen.getAllByRole("heading", { level: 2, name })).toHaveLength(1);
        // One step up the type scale from the page's section headings, so it reads as the page's title.
        expect(heading.className).toContain("text-xl");
        for (const section of [...column.querySelectorAll("h2, legend")].filter((one) => one !== heading)) expect(section.className).not.toContain("text-xl");
      });
    }
  }



  // With sign-in off there is nobody to admit and every caller is an admin: forms would do nothing.
  it("People on a host with sign-in off says so, and draws no form", async () => {
    window.location.hash = "#/settings/people";
    server(golden.get, { status: 404 }, prefs.preferences_admin, "off");
    render(<Settings />);
    expect(await screen.findByText(S.signInOff)).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("button", { name: /^Save/ })).toBeNull();
  });

  it.each([[true, S.aiOn], [false, S.aiOff]])("General says whether a model is set up for AI review (%s)", async (on, line) => {
    window.location.hash = "#/settings/general";
    server(golden.get, { status: 404 }, { ...prefs.preferences_admin, ai_review: on });
    render(<Settings />);
    expect(await screen.findByText(line)).toBeDefined();
  });

  // An OpenAI host reviews with a model though it offers no setup chat (#2003).
  it("AI review is on where the host reviews without the setup chat", async () => {
    window.location.hash = "#/settings/general";
    server(golden.get, { status: 404 }, { ...prefs.preferences_admin, setup_available: false, ai_review: true });
    render(<Settings />);
    expect(await screen.findByText(S.aiOn)).toBeDefined();
  });

  // A front door that fails to read takes nothing else with it.
  it("keeps the organisation's pages when the front door fails to read", async () => {
    window.location.hash = "#/settings/general";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/front-door") return { ok: false, status: 500, json: async () => ({ error: "internal", message: "internal error" }) } as unknown as Response;
      const body = url === "/auth/config" ? { canyon: true, auth: "oidc" } : prefs.preferences_admin;
      return { ok: true, status: 200, json: async () => body } as unknown as Response;
    }));
    render(<Settings />);
    expect(await screen.findByLabelText("Organization name")).toBeDefined();
    expect(screen.getByText("internal error")).toBeDefined();
  });

  // A member who follows a link to the GitHub page is told whose it is, never handed an empty page.
  it("a member on GitHub reads that only an admin changes it", async () => {
    window.location.hash = "#/settings/github";
    const fetch = vi.fn(async (url: string) => {
      const body = url === "/auth/config" ? { canyon: true, auth: "oidc" } : url === "/api/v1/preferences" ? prefs.preferences_member : golden.get;
      return { ok: true, status: 200, json: async () => body } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    render(<Settings />);
    expect(await screen.findByText("Only an admin can change how Canyon connects to GitHub.")).toBeDefined();
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain("/api/v1/github"); // the member is not sent to read it
  });

  // The same for Settings › Telemetry (#2807): a member who follows a link reads whose it is, and the routes, which
  // would answer 403, are never asked.
  it("a member on Telemetry reads that only an admin sees and changes it", async () => {
    window.location.hash = "#/settings/telemetry";
    const fetch = vi.fn(async (url: string) => {
      const body = url === "/auth/config" ? { canyon: true, auth: "oidc" } : url === "/api/v1/preferences" ? prefs.preferences_member : golden.get;
      return { ok: true, status: 200, json: async () => body } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    render(<Settings />);
    expect(await screen.findByText(S.telemetryAdmin)).toBeDefined();
    expect(fetch.mock.calls.map(([url]) => url).filter((u) => u.startsWith("/api/v1/telemetry"))).toEqual([]);
  });

  // Settings › Outbound calls is an admin's (design/EGRESS.md §8.3): a member who follows a link is told so,
  // and the host's egress setting is never read for them.
  it("a member reads General and changes nothing", async () => {
    window.location.hash = "#/settings/general";
    server(golden.get, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByText("Only an admin can change these settings.")).toBeDefined();
    expect(within(screen.getByRole("main")).queryByRole("button", { name: /^Save/ })).toBeNull();
  });
});

// You › GitHub account (big move C): the reader's own GitHub link, moved off the rail's foot, with why it matters. The
// accounts linked, or the link with the reason, or that this Canyon has no GitHub to link; the fleet's viewer says which.
describe("Settings › GitHub account", () => {
  const as = (github_logins: string[], github_link: boolean) => {
    window.location.hash = "#/settings/github-account";
    server(golden.get, { status: 404 }, prefs.preferences_member);
    return render(<RailContext value={{ org: null, viewer: { display: "Tomas Berg", role: "member", github_logins, github_link }, admin: false }}><Settings /></RailContext>);
  };
  it("offers the link with why, names the accounts linked, and says when there's nothing to link", async () => {
    let { unmount } = as([], true);
    const page = within(await screen.findByRole("region", { name: "GitHub account" }));
    expect(page.getByText(AUTH.githubWhy)).toBeDefined();
    expect(page.getByRole("link", { name: AUTH.githubLink }).getAttribute("href")).toBe("/api/v1/github/link");
    unmount();
    ({ unmount } = as(["tomas-gh", "tomas-work"], true));
    expect(await screen.findByText("Your GitHub account: tomas-gh, tomas-work")).toBeDefined();
    expect(screen.queryByRole("link", { name: AUTH.githubLink })).toBeNull();
    unmount();
    as([], false);
    expect(await screen.findByText(AUTH.githubNone)).toBeDefined();
    expect(screen.queryByRole("link", { name: AUTH.githubLink })).toBeNull();
  });
});

// Every refusal a member meets in Settings names the org's admins by address, as the no-access page does (design/PERMISSIONS.md,
// The model, Who to ask): admin_emails and bootstrap_admins together, sorted (wave 1).
describe("Settings' refusals to a member", () => {
  const ADMINS = "Canyon's admins: dana@meridian.example, founder@meridian.example.";
  const ONLY = "Only an admin can change these settings.";
  for (const [hash, lines] of [
    ["general", [ONLY]],
    ["people", [ONLY]],
    ["database-sessions", ["Only an admin can turn database sessions on or off."]],
    ["patching", [S.patchingAdmin]],
    ["github", [S.githubAdmin]],
    ["outbound", [S.outboundAdmin]],
    ["notifications", [S.integrationsAdmin]],
    ["telemetry", [S.telemetryAdmin]],
    ["licence", [S.licenceAdmin]],
  ] as const) {
    it(`${hash}: each refusal names the admins`, async () => {
      window.location.hash = `#/settings/${hash}`;
      server(golden.get, { status: 404 }, prefs.preferences_member);
      render(<Settings />);
      for (const line of lines) {
        const said = (await screen.findByText(line)).closest("p")!;
        expect(said.textContent).toBe(`${line} ${ADMINS}`);
      }
    });
  }

  // Hosting has an admin's line in each of its sections: the admins are named once, above them.
  // The line at the top says it once, with the admins; its sections say nothing more of it.
  it("hosting: names the admins once, at the top, and its sections don't repeat it", async () => {
    window.location.hash = "#/settings/hosting";
    server(golden.get, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("heading", { name: "How people reach apps" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: DATABASES.title })).toBeNull(); // its own page now, under Organization
    const named = screen.getAllByText((_, el) => el?.tagName === "P" && el.textContent === `${ONLY} ${ADMINS}`);
    expect(named).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 20)); // every read in
    for (const line of ["Only an admin can change where apps run.", "Only an admin can change how people reach apps."]) expect(screen.queryByText(line)).toBeNull();
  });
});

describe("Settings › Hosting", () => {
  beforeEach(() => { window.location.hash = "#/settings/hosting"; });

  // The tab says what a front door is where it first names one, and its first line is no second heading
  // (#2174: "How people reach apps", then "How people sign in to apps on this Canyon.").
  it("explains the front door under its heading, in other words than the heading's", async () => {
    server(unset);
    render(<Settings />);
    const heading = await screen.findByRole("heading", { name: "How people reach apps" });
    const first = heading.nextElementSibling?.textContent ?? "";
    expect(first).toBe(S.frontDoor);
    expect(first.startsWith("How people")).toBe(false);
  });

  // D16: a typed form's Save shows while the form differs from what is saved, says what it is doing while the check runs,
  // and goes once the server has it, "Saved." in its place.
  it("an admin sets Canyon's sign-in: the check shows while it runs, the form stays, and Saved. replaces the Save", async () => {
    let answer: (value: Answer) => void = () => {};
    const sent = server(unset, () => new Promise((resolve) => { answer = resolve; }));
    render(<Settings />);
    expect(await screen.findByText(S.frontDoorNone)).toBeDefined();
    expect(screen.getByText(S.frontDoor)).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: S.proxy }));
    type("Issuer", "https://login.meridian.example");
    type("Client ID", "canyon-apps");
    type("Client secret", "redacted");
    expect(screen.getByText(S.callbacks.replace("<address>", "<app>.<env>.canyon.meridian.example"))).toBeDefined();
    fireEvent.click(save());
    expect(await screen.findByText(S.checking)).toBeDefined();
    expect(screen.getByRole("group", { name: "Who signs people in" })).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Client ID")).toHaveProperty("value", "canyon-apps");
    await act(async () => answer({ body: golden.get }));
    expect(screen.getByRole("status").textContent).toBe(`${SAVE.saved} ${S.frontDoorSavedThen}`);
    expect(sent()).toEqual([golden.put]);
    expect(screen.getByText(S.secretSet.replace("<client_id>", "canyon-apps"))).toBeDefined();
    expect(screen.queryByLabelText("Client secret")).toBeNull();
    expect(screen.queryByRole("button", { name: S.frontDoorSave })).toBeNull();
  });

  // Under hand-off the save runs the probe too, and may wait on it up to 150 s (#2438): the page says it is checking
  // meanwhile, its form held, never a frozen button.
  it("under hand-off an admin's save says it is checking this cluster while the probe runs", async () => {
    let answer: (value: Answer) => void = () => {};
    server(golden.get, () => new Promise((resolve) => { answer = resolve; }), { ...prefs.preferences_admin, run_by: "org" });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.gateway }));
    type("Issuer", "https://sso.meridian.example");
    type("Audience", "canyon");
    type("JWKS URL", "https://sso.meridian.example/jwks");
    type("Session cookie", "_pomerium");
    fireEvent.click(save());
    // the saved door's sign-in changes for every app, so it asks first (#324)
    fireEvent.click(within(screen.getByRole("group", { name: S.doorAsk })).getByRole("button", { name: S.doorYes }));
    expect(await screen.findByText(S.checking)).toBeDefined();
    expect(screen.getByRole("group", { name: "Who signs people in" })).toHaveProperty("disabled", true);
    await act(async () => answer({ body: golden.get_unprobed }));
    expect(screen.getAllByRole("status").map((one) => one.textContent)).toContain(`${SAVE.saved} ${S.frontDoorSavedThen}`);
  });

  it("an admin's gateway: an OIDC gateway's four fields, or a load balancer's ARN with its cookie filled in and left out", async () => {
    const sent = server(unset, { body: golden.get });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.gateway }));
    expect(screen.getByRole("radio", { name: "A sign-in proxy that speaks OpenID Connect (OIDC)" })).toHaveProperty("checked", true);
    expect(screen.getByText(S.cookieNote)).toBeDefined();
    type("Issuer", "https://sso.meridian.example");
    type("Audience", "canyon");
    type("JWKS URL", "https://sso.meridian.example/jwks");
    type("Session cookie", "_pomerium");
    type("Domain", "apps.meridian.example");
    fireEvent.click(save());
    await screen.findByText(`${SAVE.saved} ${S.frontDoorSavedThen}`);
    fireEvent.click(screen.getByRole("radio", { name: S.gateway }));
    fireEvent.click(screen.getByRole("radio", { name: "AWS load balancer sign-in" }));
    expect(screen.queryByLabelText("JWKS URL")).toBeNull();
    expect(screen.getByLabelText("Session cookie")).toHaveProperty("value", "AWSELBAuthSessionCookie");
    type("Load balancer ARN", ARN);
    fireEvent.click(save());
    fireEvent.click(within(screen.getByRole("group", { name: S.doorAsk })).getByRole("button", { name: S.doorYes })); // a saved door's sign-in changes (#324)
    await screen.findByText(`${SAVE.saved} ${S.frontDoorSavedThen}`);
    expect(sent()).toEqual([
      { choice: 1, gateway: "oidc", issuer: "https://sso.meridian.example", audience: "canyon", jwks_url: "https://sso.meridian.example/jwks", cookie: "_pomerium", domain: "apps.meridian.example", form: "app.env.domain" },
      { choice: 1, gateway: "alb", alb_arn: ARN, form: "app.env.domain" },
    ]);
  });

  // A load balancer sends each person to the provider with redirect_uri https://<app address>/oauth2/idpresponse, which
  // AWS fixes per host: the provider must accept it for every app, or opening a new app stops there (#2945).
  it("under a load balancer's sign-in, says the provider must accept each app's /oauth2/idpresponse; an OIDC gateway's says nothing of it", async () => {
    server(unset);
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.gateway }));
    expect(screen.queryByText(/oauth2\/idpresponse/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "AWS load balancer sign-in" }));
    expect(screen.getByText(S.idpResponse.replace("<app address>", "<app>.<env>.canyon.meridian.example"))).toBeDefined();
    type("Domain", "apps.meridian.example");
    fireEvent.click(screen.getByRole("radio", { name: "https://<app>-preview.apps.meridian.example" }));
    expect(screen.getByText(S.idpResponse.replace("<app address>", "<app>-<env>.apps.meridian.example"))).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: "A sign-in proxy that speaks OpenID Connect (OIDC)" }));
    expect(screen.queryByText(/oauth2\/idpresponse/)).toBeNull();
  });

  it("shows an app's address under each form and the certificate it needs, as the domain is typed", async () => {
    const sent = server(unset);
    render(<Settings />);
    expect(await screen.findByRole("radio", { name: "https://<app>.preview.canyon.meridian.example" })).toHaveProperty("checked", true);
    expect(screen.getByText(S.certificate.replace("<names>", "*.preview.canyon.meridian.example and *.prod.canyon.meridian.example"))).toBeDefined();
    type("Domain", "apps.meridian.example");
    fireEvent.click(screen.getByRole("radio", { name: "https://<app>-preview.apps.meridian.example" }));
    expect(screen.getByText(S.certificate.replace("<names>", "*.apps.meridian.example"))).toBeDefined();
    expect(sent()).toEqual([]); // a choice in a typed section waits for its Save (D16)
  });

  // On a door already saved, changing who signs people in or the address shape reaches every app at its next deploy:
  // its Save asks first, saying what changes and only that (D16; #324). Cancel keeps what was typed; a domain alone, or
  // a door's first save, saves as it did.
  it("asks before a saved door's sign-in or address shape changes for every app, and not for a domain", async () => {
    const sent = server(golden.get, { body: golden.get });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.gateway }));
    fireEvent.click(save());
    const ask = within(screen.getByRole("group", { name: S.doorAsk }));
    expect(ask.getByText(S.doorSigninMeans)).toBeDefined();
    expect(ask.queryByText(/address changes/)).toBeNull();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect(sent()).toEqual([]);
    expect(screen.getByRole("radio", { name: S.gateway })).toHaveProperty("checked", true); // what was chosen stays
    fireEvent.click(screen.getByRole("radio", { name: S.proxy }));
    fireEvent.click(screen.getByRole("radio", { name: "https://<app>-preview.canyon.meridian.example" }));
    fireEvent.click(save());
    const shape = within(screen.getByRole("group", { name: S.doorAsk }));
    expect(shape.getByText(S.doorFormMeans.replace("<example>", "https://<app>-preview.canyon.meridian.example"))).toBeDefined();
    expect(shape.queryByText(S.doorSigninMeans)).toBeNull();
    fireEvent.click(shape.getByRole("button", { name: S.doorYes }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ choice: 2, form: "app-env.domain" });
    cleanup();
    const plain = server(golden.get, { body: golden.get });
    render(<Settings />);
    type(await screen.findByLabelText("Domain").then(() => "Domain"), "apps.meridian.example");
    fireEvent.click(save());
    expect(screen.queryByRole("group", { name: S.doorAsk })).toBeNull();
    await waitFor(() => expect(plain()).toHaveLength(1));
  });

  it("never fills the secret in: a stored one is named and kept, and replacing it starts from an empty field", async () => {
    const sent = server(golden.get, { body: golden.get });
    render(<Settings />);
    expect(await screen.findByText(S.secretSet.replace("<client_id>", "canyon-apps"))).toBeDefined();
    expect(screen.queryByLabelText("Client secret")).toBeNull();
    expect(screen.queryByRole("button", { name: S.frontDoorSave })).toBeNull(); // nothing changed, nothing to save (D16)
    type("Domain", "apps.meridian.example");
    fireEvent.click(save());
    await screen.findByText(`${SAVE.saved} ${S.frontDoorSavedThen}`);
    expect(sent()).toEqual([{ choice: 2, signin: { issuer: "https://login.meridian.example", client_id: "canyon-apps" }, domain: "apps.meridian.example", form: "app.env.domain" }]);
    fireEvent.click(screen.getByRole("button", { name: "Replace the secret" }));
    const secret = screen.getByLabelText("Client secret");
    expect(secret).toHaveProperty("value", "");
    expect(secret).toHaveProperty("type", "password");
    expect(document.activeElement).toBe(secret);
    expect(screen.getByText(S.secretAsk)).toBeDefined();
  });

  it("asks for a secret again when the client changes", async () => {
    server(golden.get);
    render(<Settings />);
    await screen.findByText(S.secretSet.replace("<client_id>", "canyon-apps"));
    type("Client ID", "canyon-apps-2");
    expect(screen.queryByText(S.secretSet.replace("<client_id>", "canyon-apps"))).toBeNull();
    expect(screen.getByLabelText("Client secret")).toHaveProperty("value", "");
  });

  const refusals: [string, Answer][] = [
    ["an uncovered certificate", { status: 409, body: golden.refusal }],
    ["NetworkPolicy not enforced", { status: 409, body: { error: "probe_failed", message: NETWORK_POLICY, network_policy: "not_enforced", certificate: "ok" } }],
    ["a probe that could not tell", { status: 502, body: { error: "probe_unavailable", message: UNAVAILABLE } }],
    ["a value /run refuses", { status: 400, body: { error: "invalid_front_door", message: "signin.issuer is an https URL" } }],
    ["a domain that is not one", { status: 400, body: { error: "invalid_domain", message: "a domain is a lower-case DNS name of two labels or more" } }],
    ["a Docker host", { status: 409, body: { error: "not_kubernetes", message: S.frontDoorDocker } }],
  ];
  for (const [what, refused] of refusals) {
    it(`refused for ${what}: the server's own sentence, and the form keeps what was typed`, async () => {
      server(golden.get, refused);
      render(<Settings />);
      fireEvent.click(await screen.findByRole("button", { name: "Replace the secret" }));
      type("Client secret", "typed-again");
      fireEvent.click(save());
      expect((await screen.findByRole("alert")).textContent).toBe((refused.body as { message: string }).message);
      expect(screen.queryByText(/^Saved\./)).toBeNull();
      expect(screen.getByLabelText("Client secret")).toHaveProperty("value", "typed-again");
    });
  }

  it("a member reads the front door and changes nothing", async () => {
    const sent = server(golden.get, { status: 403, body: { error: "admin_required", message: "only an admin can do this: ask dana@meridian.example" } }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("heading", { name: "How people reach apps" })).toBeDefined(); // the admins are named once, at the top (#422)
    expect(screen.getByText(S.proxy)).toBeDefined();
    expect(screen.getByText("Client ID: canyon-apps")).toBeDefined();
    expect(screen.getByText("App addresses: https://<app>.preview.canyon.meridian.example")).toBeDefined(); // labelled, as each line above it is
    expect(screen.getByText(BY)).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("button")).toBeNull(); // the rail's menu button is not the page's
    expect(sent()).toEqual([]);
  });

  // A pod that reaches its own node never refuses the save: the probe's warning shows beside the door as an amber line,
  // to admin and member alike, in the dashboard's plain words with the docs' Host firewall a link away (#118). The
  // server's whole warning, ports and all, is canyon status's.
  it("a front door saved with a warning shows it as an amber line, with the docs a link away", async () => {
    server(golden.get, { status: 403, body: { error: "admin_required", message: "only an admin can do this: ask dana@meridian.example" } }, prefs.preferences_member);
    render(<Settings />);
    const note = await screen.findByRole("note");
    expect(note.textContent).toBe("Apps on this cluster can reach the server they run on. How your cluster admin closes this");
    expect(within(note).getByRole("link", { name: "How your cluster admin closes this" }).getAttribute("href")).toBe("https://www.getcanyon.ai/docs/self-host/kubernetes/#host-firewall");
    expect(note.textContent).not.toContain("deploy/k8s/README.md");
    expect(within(note).getByRole("link").getAttribute("target")).toBe("_blank"); // the docs never take the admin's form away
    expect(note.className).toContain("text-amber");
  });

  // A sign-in on another issuer than Canyon's never refuses the save: once it answers, the line saying
  // person grants won't apply there shows beside the door, amber; on Canyon's own issuer none does (#2299).
  it("an admin's save on another issuer shows that person grants won't apply there, and one on Canyon's shows nothing", async () => {
    server(unset, { body: { ...golden.get, warning: "", grants_note: OTHER_ISSUER } });
    const { unmount } = render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.proxy }));
    type("Issuer", "https://login.contoso.example");
    type("Client ID", "canyon-apps");
    type("Client secret", "redacted");
    fireEvent.click(save());
    const note = (await screen.findByText(OTHER_ISSUER)).closest('[role="note"]')!;
    expect(note.getAttribute("role")).toBe("note");
    expect(note.className).toContain("text-amber");
    expect(screen.getByRole("status").textContent).toBe(`${SAVE.saved} ${S.frontDoorSavedThen}`);
    unmount();
    server(unset, { body: { ...golden.get, warning: "" } });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.proxy }));
    type("Issuer", "https://login.meridian.example");
    type("Client ID", "canyon-apps");
    type("Client secret", "redacted");
    fireEvent.click(save());
    expect(await screen.findByText(`${SAVE.saved} ${S.frontDoorSavedThen}`)).toBeDefined();
    expect(screen.queryByRole("note")).toBeNull();
  });

  // A front door at a sign-in served through the cluster's own gateway is saved under via canyon all the same — refusing it
  // could lock admins out — and once it answers, the line saying routed apps can't reach it shows beside the
  // door, amber (#2316).
  it("an admin's save at a sign-in behind the cluster's gateway under via canyon shows that routed apps can't reach it", async () => {
    server(unset, { body: { ...golden.get, warning: "", egress_note: GATEWAY_NOTE } });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.proxy }));
    type("Issuer", "https://id.canyon.meridian.example");
    type("Client ID", "canyon-apps");
    type("Client secret", "redacted");
    fireEvent.click(save());
    const note = (await screen.findByText(GATEWAY_NOTE)).closest('[role="note"]')!;
    expect(note.getAttribute("role")).toBe("note");
    expect(note.className).toContain("text-amber");
    expect(screen.getByRole("status").textContent).toBe(`${SAVE.saved} ${S.frontDoorSavedThen}`);
  });

  // A choice 2 door whose provider's discovery Canyon couldn't read yet is saved all the same — the save never waits
  // on the provider — and once it answers, the line saying Canyon keeps trying shows beside the door, amber, to a
  // member reading it too; a read once the server records it carries none ("no warning, no amber line", below; #2344).
  it("a choice 2 door whose discovery isn't read yet says so beside the door until it is", async () => {
    server(unset, { body: { ...golden.get, warning: "", discovery_note: DISCOVERY_NOTE } });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: S.proxy }));
    type("Issuer", "https://login.meridian.example");
    type("Client ID", "canyon-apps");
    type("Client secret", "redacted");
    fireEvent.click(save());
    const note = (await screen.findByText(DISCOVERY_NOTE)).closest('[role="note"]')!;
    expect(note.getAttribute("role")).toBe("note");
    expect(note.className).toContain("text-amber");
    cleanup();
    server({ ...golden.get, warning: "", discovery_note: DISCOVERY_NOTE }, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("heading", { name: "How people reach apps" })).toBeDefined(); // the admins are named once, at the top (#422)
    expect((await screen.findByRole("note")).textContent).toBe(DISCOVERY_NOTE);
  });

  // An alb's issuer is known only from a request it signs: its door always says when person grants apply,
  // to a member too, who still reads that only an admin changes it.
  // The load balancer's ARN, which names the cloud account, and its session cookie are an admin's detail (#331): a member
  // reads the door without them, at the same level (design/PERMISSIONS.md, Settings).
  it("a load balancer's door says when person grants apply, to a member as to an admin; its ARN and cookie are the admin's", async () => {
    const alb = { ...golden.get, warning: "", grants_note: ALB_ONLY, front_door: { choice: 1, gateway: "alb", alb_arn: ARN, domain: "canyon.meridian.example", form: "app.env.domain", set_by: golden.get.front_door!.set_by, set_at: golden.get.front_door!.set_at, probed: true, enforcing: true } } as FrontDoorRead;
    server(alb, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("heading", { name: "How people reach apps" })).toBeDefined(); // the admins are named once, at the top (#422)
    expect((await screen.findByRole("note")).textContent).toBe(ALB_ONLY);
    expect(screen.getByText("Sign-in proxy: AWS load balancer sign-in")).toBeDefined();
    expect(screen.queryByText(/arn:aws|123456789012|AWSELBAuthSessionCookie|Load balancer ARN|Session cookie/)).toBeNull();
    cleanup();
    server(alb, { status: 404 });
    render(<Settings />);
    expect((await screen.findByRole("note")).textContent).toBe(ALB_ONLY);
    expect(screen.getByLabelText("Load balancer ARN")).toHaveProperty("value", ARN);
    expect(screen.getByLabelText("Session cookie")).toHaveProperty("value", "AWSELBAuthSessionCookie");
  });

  it("no warning, no amber line", async () => {
    server({ ...golden.get, warning: "" });
    render(<Settings />);
    expect(await screen.findByText(BY)).toBeDefined();
    expect(screen.queryByRole("note")).toBeNull();
  });

  // A door saved not probed says so beside it, to a member as to an admin: Canyon runs no app behind it (#2438).
  it("a door saved without passing the probe says so beside it", async () => {
    const note = "Not checked on this cluster: your platform can run apps behind this front door, but Canyon won't until a save passes the check. " + NETWORK_POLICY;
    server({ ...golden.get, warning: "", probe_note: note }, { status: 404 }, prefs.preferences_member);
    render(<Settings />);
    expect(await screen.findByRole("heading", { name: "How people reach apps" })).toBeDefined(); // the admins are named once, at the top (#422)
    expect((await screen.findByRole("note")).textContent).toBe(note);
  });

  it("on a Docker host says there is no front door to set, and nothing else", async () => {
    server({ runtime: "docker", default_domain: "localhost", front_door: null, warning: "", grants_note: "", egress_note: "", discovery_note: "", hand_off_needs: [], probe_note: "" });
    render(<Settings />);
    expect(await screen.findByText(S.frontDoorDocker)).toBeDefined();
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(S.frontDoor)).toBeNull();
    expect(screen.queryByText(S.frontDoorNone)).toBeNull();
    expect(within(screen.getByRole("region", { name: "How people reach apps" })).queryByRole("radio")).toBeNull(); // patching, below, is an admin's on Docker too
  });
});

// Settings › Outbound calls (design/EGRESS.md §8.3), an admin's: the host's via, and each network to recreate
// with its Recreate, asked first, which calls the route (contracts/routes.md, POST /egress/networks/recreate).
describe("Settings › Outbound calls", () => {
  const admin = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/egress/claims-portal.json"), "utf8")) as { setting_admin: EgressSetting }).setting_admin;
  type Route = Answer | (() => Answer | Promise<Answer>);
  // GET /api/v1/egress answers from `reads` in turn, the last one again; every other route from `routes`.
  function host(reads: Route[], routes: Record<string, Route> = {}, record = prefs.preferences_admin) {
    let read = 0;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method} ${url}`;
      const route = url === "/auth/config" ? { body: { canyon: true, auth: "oidc" } } : url === "/api/v1/preferences" ? { body: record }
        : key === "GET /api/v1/egress" ? reads[Math.min(read++, reads.length - 1)]! : routes[key] ?? (key === "GET /api/v1/licence" ? { body: { state: "valid", allows: ["outbound_keys", "platform_patching", "group_sync"] } } : key.startsWith("GET /api/v1/fleet?needs_you=true") ? { body: { tiles: {}, apps: [], next: null } } : { status: 404, body: { error: "not_found" } });
      const { status = 200, body, pending } = typeof route === "function" ? await route() : route;
      if (status === 0) throw new TypeError("Failed to fetch");
      return { ok: status < 300, status, json: async () => body, headers: new Headers(pending === undefined ? {} : { "Canyon-Egress-Pending": pending }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    return {
      sent: () => fetch.mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== "GET").map(([url, init]) => `${init?.method} ${url} ${String(init?.body)}`),
      reads: () => fetch.mock.calls.filter(([url, init]) => url === "/api/v1/egress" && init?.method === "GET").length,
    };
  }
  const open = async () => {
    window.location.hash = "#/settings/outbound";
    render(<Settings />);
    return screen.findByRole("region", { name: "Outbound calls" });
  };
  const ask = async (app: string) => fireEvent.click(await screen.findByRole("button", { name: `Restart ${app} on the new setting` }));
  const ASK = "Restart intake-forms on the new setting? Its production and preview restart. If that fails, they stay stopped until you try again.";

  it("an admin reaches it through Settings: via, and the networks to recreate", async () => {
    host([{ body: admin }]);
    const page = within(await open());
    expect((await page.findByRole("radio", { name: "Through Canyon" }) as HTMLInputElement).checked).toBe(true);
    expect(page.getByText("Apps call out through Canyon, which records each destination.")).toBeDefined();
    expect(page.getByText("intake-forms")).toBeDefined();
    expect(page.getByText("These apps still run as the setting was before. Restarting one, production included, puts it on this setting. If that fails, the app stays stopped until you try again.")).toBeDefined();
  });

  // Off says apps call out directly; an app whose network predates the change still goes through Canyon until an admin
  // recreates it, so Off names those apps beside its line, as the list below names them (#2723).
  it("says under Off which apps still go through Canyon until their network is recreated", async () => {
    const off = (apps: string[], networks: Record<string, string> | null = Object.fromEntries(apps.map((app) => [app, "internal"]))) =>
      ({ ...admin, via: "off", networks_to_recreate: apps, ...(networks === null ? {} : { networks }) });
    host([{ body: off(["ux-crash", "ux-outbound"]) }]);
    const page = within(await open());
    expect((await page.findByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    expect(await page.findByText("ux-crash and ux-outbound still go through Canyon until you restart them on the new setting below.")).toBeDefined();
    cleanup();
    host([{ body: off(["a", "b", "ux-crash"]) }]);
    expect(await within(await open()).findByText("a, b and ux-crash still go through Canyon until you restart them on the new setting below.")).toBeDefined();
    cleanup();
    host([{ body: off(["ux-crash"]) }]);
    expect(await within(await open()).findByText("ux-crash still goes through Canyon until you restart it on the new setting below.")).toBeDefined();
    for (const read of [{ ...admin, via: "off", networks_to_recreate: [], networks: {} }, { ...admin, via: "canyon", networks_to_recreate: ["ux-crash"], networks: { "ux-crash": "open" } },
      { ...admin, via: "canyon", networks_to_recreate: null, networks: null }]) {
      cleanup();
      host([{ body: read }]);
      await within(await open()).findByRole("radio", { name: "Off" });
      expect(screen.queryByText(/still go(es)? through/)).toBeNull(); // none listed, or through Canyon already: nothing goes around what Off says
    }
    // Each app's network comes in the settings read itself, one call (#2767): one Canyon can't tell, its recreation under
    // way or failed, is said so, never that it goes through Canyon (D15), and the fleet's needs are never paged for it.
    cleanup();
    const { reads: fetched } = host([{ body: off(["ux-crash", "ux-outbound"], { "ux-crash": "unknown", "ux-outbound": "internal" }) }]);
    const sorted = within(await open());
    expect(await sorted.findByText(`${S.needRecreateUnknown.replace("<app>", "ux-crash")} ${S.needRecreateUnknownStopped}`)).toBeDefined();
    expect(sorted.getByText("ux-outbound still goes through Canyon until you restart it on the new setting below.")).toBeDefined();
    expect(fetched()).toBe(1);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/v1/fleet"))).toBe(false);
    // A read that names no network for an app it lists sorts no app, and says so (fail closed).
    for (const networks of [null, { "ux-outbound": "internal" }]) { // none named, or one listed app missing
      cleanup();
      host([{ body: off(["ux-crash", "ux-outbound"], networks) }]);
      const unread = within(await open());
      expect(await unread.findByText("Canyon couldn't read these apps' networks: ux-crash and ux-outbound.")).toBeDefined();
      expect(unread.queryByText(/still go(es)? through Canyon/)).toBeNull();
    }
    // An app id is any name, an object's own key among them: one called constructor that the read doesn't name is missing
    // too, never found on the object's prototype (#2767's review).
    cleanup();
    host([{ body: off(["constructor"], {}) }]);
    expect(await within(await open()).findByText("Canyon couldn't read these apps' networks: constructor.")).toBeDefined();
    // Kubernetes has no network to recreate (networks_to_recreate null): an app keeps its policy until its next deploy.
    cleanup();
    host([{ body: { ...admin, via: "off", networks_to_recreate: null, networks: null } }]);
    expect(await within(await open()).findByText("Apps deployed while this was Through Canyon still go through it until their next deploy.")).toBeDefined();
  });

  // design/EXPERIENCE.md D5 (#2384): outbound is beta, marked once, on its page's item in Settings' pages (the visual
  // review), never again on the page's choices.
  it("marks Outbound calls Beta once, on its item, with what beta means", async () => {
    host([{ body: admin }]);
    const page = within(await open());
    // the sentence is the item's description, so its name doesn't grow by it
    expect(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("link", { name: `Outbound calls ${S.beta}`, description: S.betaWhy })).toBeDefined();
    expect(await page.findByRole("group", { name: S.via })).toBeDefined();
    expect(await page.findByRole("group", { name: S.mode })).toBeDefined();
    expect(page.queryByText(S.beta)).toBeNull();
  });

  // Recreate asks first, naming the app and only the environments Canyon runs of it, which the recreation starts
  // again (the app's read); unread, it names none (#2774). Cancel sends nothing.
  it("asks before recreating, naming the environments it restarts, and Cancel sends nothing", async () => {
    const PREVIEW = "Restart intake-forms on the new setting? Its preview restarts. If that fails, it stays stopped until you try again.";
    const UNREAD = "Restart intake-forms on the new setting? Each of its environments that Canyon runs restarts. If that fails, they stay stopped until you try again.";
    for (const [envs, line] of [
      [{ preview: { run_by: "canyon" } }, PREVIEW],
      [{ prod: { run_by: "canyon" } }, "Restart intake-forms on the new setting? Its production restarts. If that fails, it stays stopped until you try again."],
      [{ preview: { run_by: "canyon" }, prod: { run_by: "canyon" } }, ASK],
      [{ preview: { run_by: "canyon" }, prod: { run_by: "org" } }, PREVIEW], // production on the org's platform: no network of Canyon's
      [null, UNREAD],
    ] as const) {
      cleanup();
      const { sent } = host([{ body: admin }], envs === null ? {} : { "GET /api/v1/projects/intake-forms": { body: { project: { id: "intake-forms", latest: {}, envs } } } });
      await open();
      await ask("intake-forms");
      expect(await screen.findByText(line)).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByText(line)).toBeNull();
      expect(sent()).toEqual([]);
    }
  });

  // One change at a time: a double click sends one POST, Save and every Recreate are off while it runs,
  // and the list is read again once it answers.
  it("recreates once, everything off meanwhile, and reads the list again", async () => {
    let answer: (value: Answer) => void = () => {};
    const { sent, reads } = host([{ body: { ...admin, networks_to_recreate: ["intake-forms", "case-files"] } }, { body: { ...admin, networks_to_recreate: ["case-files"] } }],
      { "POST /api/v1/egress/networks/recreate": () => new Promise<Answer>((resolve) => { answer = resolve; }) });
    await open();
    await ask("intake-forms");
    fireEvent.click(screen.getByRole("radio", { name: "Off" }));
    const yes = screen.getByRole("button", { name: S.recreateYes });
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Restarting intake-forms on the new setting…");
    for (const button of [screen.getByRole("button", { name: VIA_YES }), screen.getByRole("button", { name: "Restart case-files on the new setting" })]) {
      expect((button.closest("fieldset[disabled]"))).not.toBeNull();
    }
    await act(async () => { answer({ body: { ...admin, networks_to_recreate: ["case-files"] } }); });
    expect(await screen.findByRole("button", { name: "Restart case-files on the new setting" })).toBeDefined();
    expect(screen.queryByText("intake-forms")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(sent()).toEqual(['POST /api/v1/egress/networks/recreate {"app":"intake-forms"}']);
    expect(reads()).toBe(2);
  });

  // Every refusal of a recreation is said in the server's words; the change is over, and the list is read
  // again, the app still on it.
  for (const [status, error, message] of [
    [409, "held", "production is held"],
    [409, "busy", "another recreation is running on this host"],
    [409, "deleting", "claims-portal is being deleted"],
    [409, "run_in_progress", "a run of intake-forms is under way"],
    [502, "recreate_failed", "intake-forms is on the new setting. Preview can't start again: the image it ran is no longer on this Canyon, so intake-forms needs a new deploy."],
    [404, "not_found", "intake-forms isn't on this Canyon yet. Deploy it first: canyon deploy"],
  ] as const) {
    it(`a recreation answered ${status} ${error}: its words, the change over, the app still listed`, async () => {
      const { sent, reads } = host([{ body: admin }], { "POST /api/v1/egress/networks/recreate": { status, body: { error, message } } });
      await open();
      await ask("intake-forms");
      fireEvent.click(screen.getByRole("button", { name: S.recreateYes }));
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("button", { name: "Restart intake-forms on the new setting" }).closest("fieldset[disabled]")).toBeNull();
      expect(sent()).toHaveLength(1);
      expect(reads()).toBe(2);
    });
  }

  // A page left while its recreation runs reads nothing once it answers.
  it("reads nothing once the page is gone", async () => {
    let answer: (value: Answer) => void = () => {};
    const { reads } = host([{ body: admin }], { "POST /api/v1/egress/networks/recreate": () => new Promise<Answer>((resolve) => { answer = resolve; }) });
    await open();
    await ask("intake-forms");
    fireEvent.click(screen.getByRole("button", { name: S.recreateYes }));
    cleanup();
    await act(async () => { answer({ status: 502, body: { error: "recreate_failed", message: "left stopped" } }); });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(reads()).toBe(1);
  });

  it("sets via: the answer adopted, the list as it answers, Save gone", async () => {
    const { sent } = host([{ body: admin }], { "PUT /api/v1/egress": { body: { ...admin, via: "off", networks_to_recreate: ["case-files"] } } });
    await open();
    fireEvent.click(await screen.findByRole("radio", { name: "Off" }));
    // Off loosens a protection: its question says what stops and when running apps follow (#328; D16 ¶2).
    const ask = within(screen.getByRole("group", { name: S.viaAskOff }));
    expect(ask.getByText(S.viaOffMeans)).toBeDefined();
    expect(ask.getByRole("button", { name: VIA_YES }).className).toContain("text-critical");
    fireEvent.click(screen.getByRole("button", { name: VIA_YES }));
    expect(await screen.findByText("case-files")).toBeDefined();
    expect((screen.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: VIA_YES })).toBeNull();
    expect(sent()).toEqual(['PUT /api/v1/egress {"via":"off"}']);
  });

  // The limits, an admin's (#2691; design/EXPERIENCE.md, Settings › Outbound calls): each field the host's, its range under
  // it; Save sends only what moved, and never a value outside its range or no whole number; the server's refusal in its
  // own words; a server from before them names none, and none shows.
  it("sets the limits: what moved alone, each in its range", async () => {
    const changed = { ...admin, caps: { destinations: 500, new_names: 60, pending: 50 } };
    const refusal = { error: "invalid_caps", message: "caps is an object of destinations (50 to 5000), new_names (1 to 600) and pending (1 to 500), each a whole number, one key at least" };
    let put = 0;
    const { sent } = host([{ body: admin }], { "PUT /api/v1/egress": () => (put++ === 0 ? { status: 400, body: refusal } : { body: changed }) });
    const page = within(await open());
    const limits = within(await page.findByRole("region", { name: S.capsHeading }));
    const field = (label: string) => limits.getByRole("spinbutton", { name: label }) as HTMLInputElement;
    expect([field(S.capNewNames).value, field(S.capDestinations).value, field(S.capPending).value]).toEqual(["30", "500", "50"]);
    expect(limits.getByText(`${S.capNewNamesNote} 1 to 600.`)).toBeDefined();
    expect(limits.getByText(`${S.capDestinationsNote} 50 to 5,000.`)).toBeDefined();
    expect(limits.queryByRole("button", { name: "Save limits" })).toBeNull();
    for (const bad of ["0", "601", "30.5", "", "-1"]) {
      fireEvent.change(field(S.capNewNames), { target: { value: bad } });
      expect(limits.queryByRole("button", { name: "Save limits" }), `new names ${JSON.stringify(bad)}`).toBeNull();
    }
    fireEvent.change(field(S.capNewNames), { target: { value: "60" } });
    fireEvent.click(limits.getByRole("button", { name: "Save limits" }));
    expect((await screen.findByRole("alert")).textContent).toBe(refusal.message);
    fireEvent.change(field(S.capNewNames), { target: { value: "60" } });
    fireEvent.click(limits.getByRole("button", { name: "Save limits" }));
    expect(await limits.findByText(SAVE.saved)).toBeDefined();
    expect(field(S.capNewNames).value).toBe("60");
    expect(sent()).toEqual(['PUT /api/v1/egress {"caps":{"new_names":60}}', 'PUT /api/v1/egress {"caps":{"new_names":60}}']);
  });

  // #2789: limits a gateway replica hadn't taken when the server stopped waiting are saved, and say so in place of
  // Saved, naming the replica.
  it("says saved limits a gateway replica hasn't taken yet, naming it", async () => {
    const replica = "canyon-egress-7d9f6c5b8-k2x4q";
    host([{ body: admin }], { "PUT /api/v1/egress": { body: { ...admin, caps: { destinations: 500, new_names: 60, pending: 50 } }, pending: replica } });
    const limits = within(await within(await open()).findByRole("region", { name: S.capsHeading }));
    fireEvent.change(limits.getByRole("spinbutton", { name: S.capNewNames }), { target: { value: "60" } });
    fireEvent.click(limits.getByRole("button", { name: "Save limits" }));
    expect((await limits.findByText(S.gatewayPending.replace("<replica>", replica))).getAttribute("role")).toBe("status");
    expect(limits.queryByText(SAVE.saved)).toBeNull();
  });

  // #2789: the limits' save waits for the gateway, up to 30 s: while its answer is out the page says Saving… and the
  // fields can't be changed or saved again.
  it("says Saving… while the limits' answer is out", async () => {
    let answer: (a: Answer) => void = () => {};
    host([{ body: admin }], { "PUT /api/v1/egress": () => new Promise<Answer>((resolve) => { answer = resolve; }) });
    const page = within(await open());
    const limits = within(await page.findByRole("region", { name: S.capsHeading }));
    fireEvent.change(limits.getByRole("spinbutton", { name: S.capNewNames }), { target: { value: "60" } });
    fireEvent.click(limits.getByRole("button", { name: "Save limits" }));
    expect((await page.findByText("Saving…")).getAttribute("role")).toBe("status");
    expect((limits.getByRole("spinbutton", { name: S.capNewNames }) as HTMLInputElement).closest("fieldset[disabled]")).not.toBeNull();
    await act(async () => { answer({ body: { ...admin, caps: { destinations: 500, new_names: 60, pending: 50 } } }); });
    expect(await limits.findByText(SAVE.saved)).toBeDefined();
  });

  it("shows no limits when the server names none", async () => {
    const { caps: _, ...before } = admin;
    host([{ body: before }]);
    await open();
    expect(await screen.findByRole("radio", { name: "Through Canyon" })).toBeDefined();
    expect(screen.queryByRole("region", { name: S.capsHeading })).toBeNull();
  });

  it("sets via, and says the server's refusal in its own words", async () => {
    const refusal = { error: "egress_not_ready", message: "Canyon can't send apps' calls out through its egress gateway: this server has no CANYON_EGRESS_PROXY. Leave this off until it does." };
    const { sent } = host([{ body: { ...admin, via: "off", networks_to_recreate: [] } }], { "PUT /api/v1/egress": { status: 409, body: refusal } });
    await open();
    expect(await screen.findByText("None.")).toBeDefined();
    expect(screen.queryByRole("button", { name: VIA_YES })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Through Canyon" }));
    fireEvent.click(screen.getByRole("button", { name: VIA_YES }));
    expect((await screen.findByRole("alert")).textContent).toBe(refusal.message);
    expect(sent()).toEqual(['PUT /api/v1/egress {"via":"canyon"}']);
    // the form is the host's again, never the refused choice with Save still showing (#2300)
    expect((screen.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: VIA_YES })).toBeNull();
  });

  // A save whose answer was lost may still have been taken: the form shows what the host reads after it,
  // never the choice from before the save (#2300's review).
  it("reads the setting again after a save that failed, and shows the host's", async () => {
    host([{ body: { ...admin, via: "canyon" } }, { body: { ...admin, via: "off" } }], { "PUT /api/v1/egress": { status: 0, body: null } });
    await open();
    fireEvent.click(await screen.findByRole("radio", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: VIA_YES }));
    expect(await screen.findByRole("alert")).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect((screen.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: VIA_YES })).toBeNull();
  });

  // Fail closed: when the read after a failed save fails too, no choice is shown as the host's.
  it("shows no choice when the setting can't be read again", async () => {
    host([{ body: admin }, { status: 500, body: { error: "internal", message: "internal error" } }], { "PUT /api/v1/egress": { status: 409, body: { error: "egress_not_ready", message: "refused" } } });
    await open();
    fireEvent.click(await screen.findByRole("radio", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: VIA_YES }));
    await waitFor(() => expect(screen.queryByRole("radio")).toBeNull());
    expect(screen.getByRole("alert").textContent).toBe("refused");
  });

  // A refused save on Kubernetes ends as the page reads there: the reason once, above the choice, Off,
  // Through Canyon off, and no networks to recreate (#2302's review).
  it("after a save Kubernetes refused, shows the host as Kubernetes reads it", async () => {
    const refused = "Canyon can't send apps' calls out through its egress gateway on Kubernetes yet. Leave this off for now.";
    host([{ body: { ...admin, via: "off", canyon_refused: null, networks_to_recreate: [] } }, { body: { ...admin, via: "off", canyon_refused: refused, networks_to_recreate: null } }],
      { "PUT /api/v1/egress": { status: 409, body: { error: "egress_not_ready", message: refused } } });
    const page = within(await open());
    fireEvent.click(await page.findByRole("radio", { name: "Through Canyon" }));
    fireEvent.click(page.getByRole("button", { name: VIA_YES }));
    await waitFor(() => expect((page.getByRole("radio", { name: "Through Canyon" }) as HTMLInputElement).disabled).toBe(true));
    expect(page.queryByText("Apps to restart on the new setting")).toBeNull();
    expect(page.queryByText("None.")).toBeNull();
    expect((page.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    expect(page.getAllByText(refused)).toHaveLength(1); // the reason once, above the choice
    expect(page.getByRole("alert").textContent).toBe(refused); // and announced, as the save's refusal
    expect(page.queryByRole("button", { name: VIA_YES })).toBeNull();
  });

  // A host that would refuse Through Canyon says so before the choice, which is off (#2300): the admin
  // never learns it on Save.
  it("says before the choice why Through Canyon can't be had, and turns it off", async () => {
    const refused = "Canyon can't send apps' calls out through its egress gateway on Kubernetes yet. Leave this off for now.";
    const { sent } = host([{ body: { ...admin, via: "off", canyon_refused: refused, networks_to_recreate: null } }]);
    const page = within(await open());
    const said = await page.findByText(refused);
    const canyon = page.getByRole("radio", { name: "Through Canyon" }) as HTMLInputElement;
    expect(canyon.disabled).toBe(true);
    expect(said.compareDocumentPosition(canyon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((page.getByRole("radio", { name: "Off" }) as HTMLInputElement).disabled).toBe(false);
    expect(sent()).toEqual([]);
  });

  // A host already through Canyon whose front door moved to a sign-in behind the cluster's gateway says so above
  // the choice, and Through Canyon stays the host's, so Off is still one save away (#2316).
  it("says above the choice that routed apps can't reach a sign-in behind the cluster's gateway, on a host already through Canyon", async () => {
    const { sent } = host([{ body: { ...admin, via: "canyon", canyon_refused: GATEWAY_REFUSED, networks_to_recreate: null } }]);
    const page = within(await open());
    const said = (await page.findByText(GATEWAY_REFUSED)).closest('[role="note"]')!;
    expect(said.getAttribute("role")).toBe("note");
    expect(said.className).toContain("text-amber");
    const canyon = page.getByRole("radio", { name: "Through Canyon" }) as HTMLInputElement;
    expect(canyon.checked && !canyon.disabled).toBe(true);
    expect(said.compareDocumentPosition(canyon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  // A host with no app network to recreate, Kubernetes, shows none of it (#2300).
  it("shows no networks to recreate where the host has none", async () => {
    host([{ body: { ...admin, networks_to_recreate: null } }]);
    const page = within(await open());
    expect(await page.findByRole("radio", { name: "Off" })).toBeDefined();
    expect(page.queryByText("Apps to restart on the new setting")).toBeNull();
    expect(page.queryByText("The apps to restart couldn't be read.")).toBeNull();
  });

  // Fail closed: a read with no list never says there is nothing to recreate; a read that fails says so.
  it("never says None. of a list it did not read", async () => {
    const { networks_to_recreate: _, ...member } = admin;
    host([{ body: member }]);
    await open();
    expect(await screen.findByText("The apps to restart couldn't be read.")).toBeDefined();
    expect(screen.queryByText("None.")).toBeNull();
    cleanup();
    host([{ status: 500, body: { error: "internal", message: "internal error" } }]);
    await open();
    expect((await screen.findByRole("alert")).textContent).toBe("internal error");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

// Settings › Outbound calls' mode (#2422; contracts/routes.md, PUT /api/v1/egress {mode}): the org's, an admin's, off
// while the host's via is off. A switch to allowlist lists, before anything is sent, every destination it would
// refuse — an app env that follows the org's mode and runs through Canyon, its last call allowed, neither its
// allowlist nor the platform's allowing it — each with Allow, and asks in the page; back to observe saves.
describe("Settings › Outbound calls' replicas", () => {
  const admin = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/egress/claims-portal.json"), "utf8")) as { setting_admin: EgressSetting }).setting_admin;
  const answering = (body: EgressSetting) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const answer = url === "/auth/config" ? { canyon: true, auth: "oidc" } : url === "/api/v1/preferences" ? prefs.preferences_admin : url === "/api/v1/egress" ? body : { error: "not_found" };
      return { ok: url !== "/nope", status: 200, json: async () => answer } as unknown as Response;
    }));
  };
  const open = async () => {
    window.location.hash = "#/settings/outbound";
    render(<Settings />);
    return screen.findByRole("region", { name: "Outbound calls" });
  };

  // design/EGRESS.md §3.2: an admin reads each replica's policy age, now less current_at; an old one alarms, and a
  // replica that never held the current policy says so. An old policy reads as old however it got there.
  it("says each replica's policy age to an admin", async () => {
    const now = Date.now();
    const at = (ago: number) => new Date(now - ago).toISOString();
    answering({ ...admin, replicas: [
      { replica: "canyon-egress-a", have: "e:42", seen_at: at(0), current_at: at(2_000) },
      { replica: "canyon-egress-b", have: "e:39", seen_at: at(0), current_at: at(47 * 60_000) },
      { replica: "canyon-egress-c", have: null, seen_at: at(0), current_at: null },
    ] });
    const page = within(await open());
    expect(await page.findByText(S.replicasHeading)).not.toBeNull();
    // Each proxy by its number, never its Kubernetes pod name (#328), which only its hover keeps for an operator.
    const line = (name: string) => page.getByText(name).parentElement?.textContent;
    expect(line("Outbound proxy 1")).toBe("Outbound proxy 1rules up to date");
    expect(line("Outbound proxy 2")).toBe("Outbound proxy 2rules 47m old");
    expect(line("Outbound proxy 3")).toBe("Outbound proxy 3no rules yet");
    expect(page.queryByText(/canyon-egress-/)).toBeNull();
    expect(page.getByText("Outbound proxy 2").getAttribute("title")).toBe("canyon-egress-b");
  });

  it("draws no heading with no replica while apps call out directly", async () => {
    answering({ ...admin, via: "off", replicas: [] });
    const page = within(await open());
    await page.findByText(S.via);
    expect(page.queryByText(S.replicasHeading)).toBeNull();
  });

  // Advanced is the one Disclosure (#426): its button says whether it's open, and what it folds is hidden until then.
  const fold = async (page: ReturnType<typeof within>) => {
    const button = await page.findByRole("button", { name: new RegExp(`^${S.advanced}`) });
    const open = () => button.getAttribute("aria-expanded") === "true";
    return { button, root: button.closest("[data-disclosure]") as HTMLElement, open, set: (want: boolean) => { if (open() !== want) fireEvent.click(button); } };
  };

  // The read lists only live proxies (#328): with apps' calls through Canyon and none live, every call out is refused,
  // so the page says so under the heading and Advanced opens, as it does for a proxy on old rules.
  it("says calls are refused while apps go through Canyon and no proxy is live", async () => {
    answering({ ...admin, via: "canyon", replicas: [] });
    const page = within(await open());
    const warning = await page.findByText("No outbound proxy has asked Canyon for its rules in the last 30 seconds, so apps' calls out through Canyon are refused.");
    expect(page.getByText(S.replicasHeading)).toBeDefined();
    expect(page.getByText("Each outbound proxy asks Canyon for its rules every 5 seconds. One that hasn't asked in the last 30 seconds isn't listed: it has stopped, or it can't reach Canyon and refuses every call.")).toBeDefined();
    expect(warning).toBeDefined();
    expect((await fold(page)).open()).toBe(true);
  });

  // The limits, the gateway replicas and the certificates are Advanced (#118): folded away, and open on their own while a
  // replica holds an old policy, so a warning is never folded.
  it("folds the limits, the replicas and the certificates under Advanced, open while a replica is behind", async () => {
    const now = Date.now();
    const at = (ago: number) => new Date(now - ago).toISOString();
    answering({ ...admin, replicas: [{ replica: "canyon-egress-a", have: "e:42", seen_at: at(0), current_at: at(2_000) }] });
    const advanced = async () => fold(within(await open()));
    let folded = await advanced();
    expect(folded.open()).toBe(false);
    expect(within(folded.root).getByText("Limits, outbound proxies and credential certificates")).toBeDefined();
    expect(within(folded.root).getByRole("region", { name: S.capsHeading, hidden: true })).toBeDefined();
    expect(within(folded.root).getByText(S.replicasHeading)).toBeDefined();
    expect(within(folded.root).getByRole("region", { name: S.keysHeading, hidden: true })).toBeDefined();
    // Judged once, as the read lands: ninety seconds on, a healthy replica hasn't grown old on this page.
    const real = Date.now;
    try {
      Date.now = () => real() + 90_000;
      fireEvent.change(within(folded.root).getByRole("spinbutton", { name: S.capNewNames, hidden: true }), { target: { value: "31" } });
      expect(folded.open()).toBe(false);
      expect(within(folded.root).getByText(S.replicaCurrent)).toBeDefined();
    } finally { Date.now = real; }
    cleanup();
    answering({ ...admin, replicas: [{ replica: "canyon-egress-b", have: "e:39", seen_at: at(0), current_at: at(47 * 60_000) }] });
    folded = await advanced();
    expect(folded.open()).toBe(true);
  });

  // D16: one section's save never takes another's typing. A limit typed and not saved stays typed when credentials are
  // saved, and its Save stays.
  it("keeps a typed limit when another section saves", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const answer = url === "/auth/config" ? { canyon: true, auth: "oidc" } : url === "/api/v1/preferences" ? prefs.preferences_admin
        : url === "/api/v1/licence" ? { state: "valid", allows: ["outbound_keys"] }
        : url === "/api/v1/egress" ? (init?.method === "PUT" ? { ...admin, credential_routes: !admin.credential_routes } : admin) : { error: "not_found" };
      return { ok: true, status: 200, json: async () => answer } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    const page = within(await open());
    (await fold(page)).set(true);
    fireEvent.change(page.getByRole("spinbutton", { name: S.capNewNames }), { target: { value: "31" } });
    fireEvent.click(page.getByRole("checkbox", { name: S.routesAdd }));
    const ask = within(page.getByRole("group", { name: admin.credential_routes ? S.routesAskOff : S.routesAskOn }));
    fireEvent.click(ask.getByRole("button", { name: admin.credential_routes ? S.routesYesOff : S.routesYesOn }));
    await waitFor(() => expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(true));
    expect(await page.findByText(SAVE.saved)).toBeDefined();
    expect(page.getByRole("spinbutton", { name: S.capNewNames })).toHaveProperty("value", "31");
    expect(page.getByRole("button", { name: S.capsSave })).toBeDefined();
  });

  // #139: a limit typed and not saved stays typed when Advanced is folded, so the fold says a change is waiting, until
  // the limit is the saved one again.
  it("says on a folded Advanced that a typed limit isn't saved", async () => {
    answering(admin);
    const folded = await fold(within(await open()));
    const summary = folded.button;
    const limit = () => within(folded.root).getByRole("spinbutton", { name: S.capNewNames, hidden: true });
    expect(within(summary).queryByText(S.capsUnsaved)).toBeNull();
    folded.set(true);
    fireEvent.change(limit(), { target: { value: "31" } });
    expect(within(summary).queryByText(S.capsUnsaved)).toBeNull(); // open, the Save beside the limits says it
    folded.set(false);
    expect(within(summary).getByText(S.capsUnsaved)).toBeDefined();
    fireEvent.change(limit(), { target: { value: "0" } }); // out of range: Save won't send it
    expect(within(summary).getByText(S.capsUnsaved)).toBeDefined();
    fireEvent.change(limit(), { target: { value: String(admin.caps!.new_names) } });
    expect(within(summary).queryByText(S.capsUnsaved)).toBeNull();
  });

  // It never closes for the admin (#118): a save whose answer needs nobody leaves Advanced as they had it, its confirmation shown.
  it("keeps Advanced open over a save, with the confirmation in sight", async () => {
    const now = Date.now();
    const at = (ago: number) => new Date(now - ago).toISOString();
    const stale = { ...admin, replicas: [{ replica: "canyon-egress-b", have: "e:39", seen_at: at(0), current_at: at(47 * 60_000) }] };
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = url === "/auth/config" ? { canyon: true, auth: "oidc" } : url === "/api/v1/preferences" ? prefs.preferences_admin
        : url === "/api/v1/egress" ? (init?.method === "PUT" ? { ...admin, caps: { ...admin.caps, new_names: 60 }, replicas: [{ ...stale.replicas[0]!, current_at: at(0) }] } : stale) : unset;
      return { ok: true, status: 200, json: async () => body } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    const folded = await fold(within(await open()));
    expect(folded.open()).toBe(true);
    fireEvent.change(within(folded.root).getByRole("spinbutton", { name: S.capNewNames }), { target: { value: "60" } });
    fireEvent.click(within(folded.root).getByRole("button", { name: "Save limits" }));
    expect(await within(folded.root).findByText(SAVE.saved)).toBeDefined();
    expect(folded.open()).toBe(true);
  });
});

describe("Settings › Outbound calls' mode", () => {
  const contract = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/egress/claims-portal.json"), "utf8")) as {
    setting_admin: EgressSetting; setting_member: EgressSetting; project_read: ProjectEgress;
  };
  const admin = contract.setting_admin;
  const golden = contract.project_read;
  // Both envs follow the org's observe: preview's registry.npmjs.org:80 would be refused, its invalid row is refused
  // in every mode; production allows api.stripe.com and calls the platform's login.example-idp.com, so only
  // hooks.slack.com would be refused there.
  const platformRow = { ...golden.envs.prod.destinations[0]!, destination: "login.example-idp.com" };
  const following = (allowed = ["api.stripe.com"]): ProjectEgress => ({
    ...golden,
    envs: { preview: golden.envs.preview, prod: { ...golden.envs.prod, mode: "observe", app_mode: null, allowed, destinations: [...golden.envs.prod.destinations, platformRow] } },
  });
  type Route = Answer | (() => Answer | Promise<Answer>);
  function host(reads: Route[], routes: Record<string, Route> = {}, record = prefs.preferences_admin) {
    let read = 0;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method} ${url}`;
      const route = url === "/auth/config" ? { body: { canyon: true, auth: "oidc" } } : url === "/api/v1/preferences" ? { body: record }
        : key === "GET /api/v1/egress" ? reads[Math.min(read++, reads.length - 1)]! : routes[key] ?? (key === "GET /api/v1/licence" ? { body: { state: "valid", allows: ["outbound_keys", "platform_patching", "group_sync"] } } : { status: 404, body: { error: "not_found" } });
      const { status = 200, body, pending } = typeof route === "function" ? await route() : route;
      return { ok: status < 300, status, json: async () => body, headers: new Headers(pending === undefined ? {} : { "Canyon-Egress-Pending": pending }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    return {
      sent: () => fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url, init]) => `PUT ${url}${init?.body === undefined ? "" : ` ${String(init.body)}`}`),
      asked: (url: string) => fetch.mock.calls.filter(([one]) => one === url).length,
    };
  }
  // intake-bot runs production on its own allowlist: it changes nothing. case-files runs nothing anywhere.
  const intakeBot: ProjectEgress = { ...golden, envs: { preview: { ...golden.envs.preview, via: null, destinations: [] }, prod: golden.envs.prod } };
  const running = { preview: { url: "http://x.preview.localhost:7777" } };
  const reads = (project: () => ProjectEgress = () => following()) => ({
    "GET /api/v1/projects": { body: { projects: [{ id: "case-files", envs: {} }, { id: "claims-portal", envs: running }, { id: "intake-bot", envs: running }] } },
    "GET /api/v1/projects/claims-portal/egress": () => ({ body: project() }),
    "GET /api/v1/projects/intake-bot/egress": { body: intakeBot },
  });
  // The question's yes, once the list is read: while it is read, yes waits (D16).
  const listed = (name: string = S.modeYes) => waitFor(() => {
    const yes = changes().getByRole("button", { name }) as HTMLButtonElement;
    expect(yes.disabled).toBe(false);
    return yes;
  });
  const open = async () => {
    window.location.hash = "#/settings/outbound";
    render(<Settings />);
    return within(await screen.findByRole("region", { name: "Outbound calls" }));
  };
  // The question a choice that changes what apps can do asks, with what changes (D16).
  const changes = () => within(screen.getByRole("group", { name: /\?/ }));

  // The boundary (design/PERMISSIONS.md, Outbound, Host settings): an admin changes the org's mode.
  it("an admin switches to allowlist: what it would refuse, each with Allow, the question, then {mode}", async () => {
    const { sent } = host([{ body: admin }], { ...reads(), "PUT /api/v1/egress": { body: { ...admin, mode: "allowlist" } } });
    const page = await open();
    expect((await page.findByRole("radio", { name: "Observe" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(page.getByRole("radio", { name: "Allowlist" }));
    expect((await changes().findByText("Allowlist would refuse 2 destinations apps called in the last 30 days:")).closest('[aria-live="polite"]')).not.toBeNull();
    expect(changes().getByText(S.modeNow)).toBeDefined();
    expect(changes().getAllByRole("button", { name: /^Allow / }).map((one) => one.getAttribute("aria-label"))).toEqual(["Allow registry.npmjs.org", "Allow hooks.slack.com"]);
    expect(within(changes().getByRole("region", { name: "claims-portal Production" })).getByText("hooks.slack.com:443")).toBeDefined();
    expect(sent()).toEqual([]);
    expect(changes().getByText("Refuse 2 destinations now? Canyon refuses apps' calls to them until they're allowed or you switch back to Observe.")).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(changes().getByRole("button", { name: S.modeYes }))); // the question takes the keyboard once read
    fireEvent.click(changes().getByRole("button", { name: S.modeYes }));
    expect(await page.findByText(`${SAVE.saved} ${S.modeSavedThen}`)).toBeDefined();
    expect(sent()).toEqual(['PUT /api/v1/egress {"mode":"allowlist"}']);
    expect((page.getByRole("radio", { name: "Allowlist" }) as HTMLInputElement).checked).toBe(true);
  });

  it("Cancel sends nothing", async () => {
    const { sent } = host([{ body: admin }], reads());
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
    await listed();
    fireEvent.click(changes().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /\?/ })).toBeNull();
    expect((page.getByRole("radio", { name: "Observe" }) as HTMLInputElement).checked).toBe(true); // back to what is saved
    expect(sent()).toEqual([]);
  });

  // Allow before switching: one entry on that app env's allowlist, and the list is read again without it.
  it("allows a destination from the list, which then refuses one fewer", async () => {
    let allowed = ["api.stripe.com"];
    const { sent } = host([{ body: admin }], { ...reads(() => following(allowed)), "PUT /api/v1/projects/claims-portal/egress/prod/destinations/hooks.slack.com": () => { allowed = [...allowed, "*.slack.com"]; return { status: 204 }; } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
    fireEvent.click(await changes().findByRole("button", { name: "Allow hooks.slack.com" }));
    expect(await changes().findByText("Allowlist would refuse 1 destination apps called in the last 30 days:")).toBeDefined();
    expect(sent()).toEqual(["PUT /api/v1/projects/claims-portal/egress/prod/destinations/hooks.slack.com"]);
    expect(changes().queryByRole("region", { name: "claims-portal Production" })).toBeNull();
    // the row leaves the list: said, politely, so it never just vanishes
    expect(changes().getByText("Allowed hooks.slack.com").closest('[aria-live="polite"]')).not.toBeNull();
  });

  // D16, D15: an Allow in the list offers Undo, as it does everywhere; Undo removes the entry it added, so the list refuses
  // what it did before.
  it("offers Undo after an Allow in the list, which takes the entry back", async () => {
    let allowed = ["api.stripe.com"];
    const path = "/api/v1/projects/claims-portal/egress/prod/destinations/hooks.slack.com";
    const { sent } = host([{ body: admin }], { ...reads(() => following(allowed)),
      [`PUT ${path}`]: () => { allowed = [...allowed, "*.slack.com"]; return { status: 204 }; },
      [`DELETE ${path}`]: () => { allowed = allowed.filter((one) => one !== "*.slack.com"); return { status: 204 }; } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
    fireEvent.click(await changes().findByRole("button", { name: "Allow hooks.slack.com" }));
    expect(await changes().findByText("Allowlist would refuse 1 destination apps called in the last 30 days:")).toBeDefined();
    fireEvent.click(changes().getByRole("button", { name: S.undo }));
    expect(await changes().findByText("Allowlist would refuse 2 destinations apps called in the last 30 days:")).toBeDefined();
    expect(sent()).toEqual([`PUT ${path}`]);
    expect(allowed).toEqual(["api.stripe.com"]); // the DELETE took back what the PUT added, and nothing else
  });

  // An env with its own mode keeps it, and one not through Canyon decides nothing: neither is counted.
  it("counts no env with its own mode, and says when nothing would be refused", async () => {
    host([{ body: admin }], reads(() => ({ ...golden, envs: { preview: { ...golden.envs.preview, via: "off" }, prod: golden.envs.prod } })));
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
    expect(await changes().findByText(S.modeRefusesNone)).toBeDefined();
    expect(changes().getByText(S.modeAskNone)).toBeDefined();
  });

  // Through Canyon saved while the org's mode is allowlist starts refusing too (#2422's review: the server keeps the
  // mode while via is off). It lists what Canyon recorded before, counting every env that follows the org's mode
  // whatever its via — none goes through Canyon yet — says it can't know all of it, and asks first. Fail closed.
  it("asks before sending calls through Canyon while the org's mode is allowlist", async () => {
    const off = { ...golden, envs: { preview: { ...golden.envs.preview, via: "off" as const }, prod: { ...following().envs.prod, via: "off" as const } } };
    const { sent } = host([{ body: { ...admin, via: "off", mode: "allowlist" } }], { ...reads(() => off), "PUT /api/v1/egress": { body: { ...admin, via: "canyon", mode: "allowlist" } } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Through Canyon" }));
    expect(sent()).toEqual([]);
    expect(await changes().findByText(S.viaUnderAllowlist)).toBeDefined();
    expect(changes().getByText(S.viaUnseen)).toBeDefined();
    expect(await changes().findByText("Allowlist would refuse 2 destinations apps called in the last 30 days:")).toBeDefined();
    expect(changes().getAllByRole("button", { name: /^Allow / }).map((one) => one.getAttribute("aria-label"))).toEqual(["Allow registry.npmjs.org", "Allow hooks.slack.com"]);
    await listed(S.viaYes);
    expect(changes().getByText(S.viaAsk)).toBeDefined();
    expect(document.activeElement).toBe(changes().getByRole("button", { name: S.viaYes }));
    fireEvent.click(changes().getByRole("button", { name: S.viaYes }));
    await waitFor(() => expect(sent()).toEqual(['PUT /api/v1/egress {"via":"canyon"}']));
  });

  it("never says nothing would be refused when sending calls through Canyon under allowlist", async () => {
    host([{ body: { ...admin, via: "off", mode: "allowlist" } }], { ...reads(() => ({ ...golden, envs: { preview: { ...golden.envs.preview, via: "off", destinations: [] }, prod: { ...golden.envs.prod, destinations: [] } } })) });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Through Canyon" }));
    expect(await changes().findByText(S.viaUnseen)).toBeDefined();
    await listed(S.viaYes);
    expect(changes().getByText(S.viaAsk)).toBeDefined();
    expect(changes().queryByText(S.modeRefusesNone)).toBeNull();
  });

  // An app that runs nothing anywhere refuses nothing: it is not read. Every other app the list holds is.
  it("reads every app that runs something, and none that runs nothing", async () => {
    const { asked } = host([{ body: admin }], reads());
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
    expect(await changes().findByText("Allowlist would refuse 2 destinations apps called in the last 30 days:")).toBeDefined();
    expect(["case-files", "claims-portal", "intake-bot"].map((app) => asked(`/api/v1/projects/${app}/egress`))).toEqual([0, 1, 1]);
  });

  // Fail closed: a read the list needs that fails never reads as nothing refused, and the question is still asked.
  for (const [what, routes] of [
    ["the list of apps", { ...reads(), "GET /api/v1/projects": { status: 500, body: { error: "internal", message: "internal error" } } }],
    ["an app's read", { ...reads(), "GET /api/v1/projects/claims-portal/egress": { status: 500, body: { error: "internal", message: "internal error" } } }],
    ["an app's read out of shape", { ...reads(), "GET /api/v1/projects/claims-portal/egress": { body: { ...golden, envs: { ...golden.envs, prod: { ...golden.envs.prod, allowed: undefined } } } } }],
  ] as const) {
    it(`says it can't say what allowlist would refuse when ${what} fails, and still asks`, async () => {
      const { sent } = host([{ body: admin }], routes as Record<string, Route>);
      const page = await open();
      fireEvent.click(await page.findByRole("radio", { name: "Allowlist" }));
      expect(await changes().findByText(S.modeUnread)).toBeDefined();
      expect(changes().queryByText(S.modeRefusesNone)).toBeNull();
      expect(changes().getByText(S.modeAskNone)).toBeDefined();
      expect(sent()).toEqual([]);
    });
  }

  // Back to observe widens: it refuses nothing and reads no list, but it changes what apps can do, so it asks (D16).
  it("asks before switching back to observe, and reads no list", async () => {
    const { sent, asked } = host([{ body: { ...admin, mode: "allowlist" } }], { "PUT /api/v1/egress": { body: { ...admin, mode: "observe" } } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Observe" }));
    expect(changes().getByText(S.modeWiden)).toBeDefined();
    expect(sent()).toEqual([]);
    fireEvent.click(changes().getByRole("button", { name: S.modeYesObserve }));
    expect(await page.findByText(`${SAVE.saved} ${S.modeSavedThen}`)).toBeDefined();
    expect(sent()).toEqual(['PUT /api/v1/egress {"mode":"observe"}']);
    expect(asked("/api/v1/projects")).toBe(0);
  });

  // #2789: a change a gateway replica hadn't taken when the server stopped waiting is saved, and says so in place of its
  // confirmation, naming the replica, or that Canyon couldn't confirm every replica took it.
  for (const [pending, line] of [["canyon-egress-7d9f6c5b8-k2x4q", S.gatewayPending.replace("<replica>", "canyon-egress-7d9f6c5b8-k2x4q")], ["unread", S.gatewaysUnread]] as const) {
    it(`says a saved mode no gateway replica had all taken: ${pending}`, async () => {
      host([{ body: { ...admin, mode: "allowlist" } }], { "PUT /api/v1/egress": { body: { ...admin, mode: "observe" }, pending } });
      const page = await open();
      fireEvent.click(await page.findByRole("radio", { name: "Observe" }));
      fireEvent.click(changes().getByRole("button", { name: S.modeYesObserve }));
      expect((await page.findByText(line)).getAttribute("role")).toBe("status");
      expect(page.queryByText(`${SAVE.saved} ${S.modeSavedThen}`)).toBeNull();
    });
  }

  // A widening a held production refuses (contracts/routes.md, PUT /api/v1/egress's 409 held) says it wasn't saved,
  // why, and what lets it through, then the server's line, which names the app and its hold (#2746).
  it("says a mode a hold refused wasn't saved, why, and what lets it through, then the server's line", async () => {
    const message = "claims-portal: Production was stopped by Dana Whitfield on 2026-11-08: Stopped while we rotate the Stripe key. It stays stopped until a responder or an admin lets it run again.";
    host([{ body: { ...admin, mode: "allowlist" } }], { "PUT /api/v1/egress": { status: 409, body: { error: "held", message, hold: { by: { kind: "person", subject: "dana", display: "Dana Whitfield" }, at: "2026-11-08T21:19:27Z", reason: "Stopped while we rotate the Stripe key" }, admins: [] } } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Observe" }));
    fireEvent.click(changes().getByRole("button", { name: S.modeYesObserve }));
    const alert = await page.findByRole("alert");
    expect([...alert.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
      "Not saved. A held production can't be given more than it may call now: lift its hold, or give that app's production a mode of its own, then save again.",
      message,
    ]);
    await waitFor(() => expect((page.getByRole("radio", { name: "Allowlist" }) as HTMLInputElement).checked).toBe(true));
    expect(screen.queryByRole("group", { name: /\?/ })).toBeNull();
    expect(page.queryByText(`${SAVE.saved} ${S.modeSavedThen}`)).toBeNull();
  });

  it("says calling out directly a hold refused wasn't saved, why, and what lets it through, then the server's line", async () => {
    const message = "claims-portal: Production was stopped by Dana Whitfield on 2026-11-08: Stopped while we rotate the Stripe key. It stays stopped until a responder or an admin lets it run again.";
    host([{ body: { ...admin, via: "canyon" } }], { "PUT /api/v1/egress": { status: 409, body: { error: "held", message, hold: { by: { kind: "person", subject: "dana", display: "Dana Whitfield" }, at: "2026-11-08T21:19:27Z", reason: "Stopped while we rotate the Stripe key" }, admins: [] } } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Off" }));
    fireEvent.click(page.getByRole("button", { name: VIA_YES }));
    const alert = await page.findByRole("alert");
    expect([...alert.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
      "Not saved. A held production can't start calling out directly: lift its hold, then save again.",
      message,
    ]);
    await waitFor(() => expect((page.getByRole("radio", { name: "Through Canyon" }) as HTMLInputElement).checked).toBe(true));
  });

  // Any other refusal is the server's line alone, as before.
  it("says a refused mode in the server's words alone when no hold refused it", async () => {
    const message = "the org's mode could not be saved";
    host([{ body: { ...admin, mode: "allowlist" } }], { "PUT /api/v1/egress": { status: 409, body: { error: "conflict", message } } });
    const page = await open();
    fireEvent.click(await page.findByRole("radio", { name: "Observe" }));
    fireEvent.click(changes().getByRole("button", { name: S.modeYesObserve }));
    expect((await page.findByRole("alert")).textContent).toBe(message);
  });

  // The mode decides only calls through Canyon: while the host's via is off it is off, and says why.
  it("is off while the host's via is off", async () => {
    host([{ body: { ...admin, via: "off" } }]);
    const page = await open();
    expect(await page.findByText(S.modeViaOff)).toBeDefined();
    for (const name of ["Observe", "Allowlist"]) expect(page.getByRole("radio", { name }).closest("fieldset[disabled]")).not.toBeNull();
  });

  // Fail closed: a mode this build does not know is no choice.
  it("shows no mode it does not know", async () => {
    host([{ body: { ...admin, mode: "open" } }]);
    const page = await open();
    expect(await page.findByText("What apps may call couldn't be read.")).toBeDefined();
    expect(page.queryByRole("radio", { name: "Observe" })).toBeNull();
  });

  // Credentials, the API's credential_routes (#2143; contracts/routes.md, the egress setting row): an admin's to turn, {credential_routes}
  // alone, and turning them off says apps keep Canyon's certificate until their next deploy.
  it("an admin turns adding credentials off, told what stays, then on again", async () => {
    const { sent } = host([{ body: admin }], { "PUT /api/v1/egress": { body: { ...admin, credential_routes: false } } });
    const page = await open();
    const box = await page.findByRole("checkbox", { name: S.routesAdd }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(page.queryByText(S.routesTurningOff)).toBeNull();
    fireEvent.click(box);
    expect(sent()).toEqual([]);
    const off = within(page.getByRole("group", { name: S.routesAskOff }));
    expect(off.getByText(S.routesTurningOff)).toBeDefined();
    fireEvent.click(off.getByRole("button", { name: S.routesYesOff }));
    expect(await page.findByText(SAVE.saved)).toBeDefined();
    expect(sent()).toEqual(['PUT /api/v1/egress {"credential_routes":false}']);
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(page.queryByText(S.routesTurningOff)).toBeNull();
    expect(within(page.getByRole("group", { name: S.routesAskOn })).getByRole("button", { name: S.routesYesOn })).toBeDefined();
  });

  // Turning credentials on is Canyon Enterprise's (#2879): with a lapsed licence an admin turns them off, never on, and is
  // told why in place of the checkbox; what is on stays on.
  it("offers turning credentials off but not on without a licence that unlocks them", async () => {
    const lapsed = { "GET /api/v1/licence": { body: { state: "lapsed", allows: [] } } };
    host([{ body: admin }], { ...lapsed, "PUT /api/v1/egress": { body: { ...admin, credential_routes: false } } });
    const page = await open();
    const box = await page.findByRole("checkbox", { name: S.routesAdd });
    fireEvent.click(box);
    fireEvent.click(within(page.getByRole("group", { name: S.routesAskOff })).getByRole("button", { name: S.routesYesOff }));
    expect(await page.findByText(whole(S.licenceRequiredOutbound))).toBeDefined();
    expect(page.queryByRole("checkbox", { name: S.routesAdd })).toBeNull();
    expect(page.getByText(S.enterprise)).toBeDefined();
  });

  // Fail closed: a read without credential_routes offers no checkbox.
  it("offers no Credentials it could not read", async () => {
    const { credential_routes: _, ...without } = admin;
    host([{ body: without }]);
    const page = await open();
    expect(await page.findByText(S.routesUnread)).toBeDefined();
    expect(page.queryByRole("checkbox", { name: S.routesAdd })).toBeNull();
  });

  // The boundary's other side: a member reads the host's via and the org's mode, changes neither, and reads nothing
  // an admin's read alone answers (design/PERMISSIONS.md, Outbound, Host settings).
  it("a member reads how apps call out and what they may call, read-only", async () => {
    const { sent, asked } = host([{ body: contract.setting_member }], {}, prefs.preferences_member);
    const page = await open();
    expect(page.getByText(S.outboundAdmin)).toBeDefined();
    expect(await page.findByText(S.viaCanyonNote)).toBeDefined();
    expect(page.getByRole("group", { name: S.via })).toBeDefined();
    expect(within(page.getByRole("group", { name: S.mode })).getByText(S.modeObserve)).toBeDefined();
    expect(page.getByText(S.modeObserveNote)).toBeDefined();
    expect(within(page.getByRole("group", { name: S.routes })).getByText(S.routesOn)).toBeDefined();
    expect(page.getByText(S.routesOnNote)).toBeDefined();
    expect(page.queryAllByRole("radio")).toEqual([]);
    expect(page.queryAllByRole("checkbox")).toEqual([]);
    expect(page.queryAllByRole("button")).toEqual([]);
    expect(page.queryByText(S.replicasNoneLive)).toBeNull(); // a member's read names no proxies, so none is said to be missing (#328)
    expect(asked("/api/v1/projects")).toBe(0);
    expect(sent()).toEqual([]);
  });

  it("a member reads no mode while calls don't go through Canyon, and nothing it does not know", async () => {
    host([{ body: { via: "off", mode: "observe", credential_routes: false } }], {}, prefs.preferences_member);
    let page = await open();
    expect(await page.findByText(S.viaOffNote)).toBeDefined();
    expect(page.queryByText(S.mode, { exact: false })).toBeNull();
    cleanup();
    host([{ body: { via: "canyon", mode: "open" } }], {}, prefs.preferences_member);
    page = await open();
    expect((await page.findByRole("alert")).textContent).toBe("Outbound couldn't be read.");
    expect(page.queryByText(S.viaCanyonNote)).toBeNull();
  });
});

// Settings › Patching (design/PATCHING.md §8; design/PERMISSIONS.md, Platform patches): an admin's alone.
describe("Settings › Patching", () => {
  beforeEach(() => { window.location.hash = "#/settings/patching"; });
  const patchGolden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/patch/claims-portal.json"), "utf8")) as
    { identities: { identities: Record<string, unknown>[] }; kubernetes: { identity: Record<string, unknown> } };
  const identity = patchGolden.identities.identities[0]!;
  const RUN = String(identity.run_image);
  const ID = String(identity.id);
  // Patching is said in plain words (#118): the system libraries in use are the newest, older ones earlier, a sentence names
  // a card's as these, and the 12 hex sits folded inside the card alone.
  const NEWEST = "Newest system libraries";
  const THESE = "these system libraries";
  const planned = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const earlierOf = (at: string, what = "system libraries") => `Earlier ${what}, planned ${planned(at)}`;
  const paused = { ...identity, paused: { at: "2026-10-19T10:00:00Z", projects: ["claims-portal", "quote-engine"] } };

  // The identities read answers `read`; resume, approve and the preferences PUT answer 200; the rest is the front door.
  function patching(record: Preferences, read: { status: number; body: unknown }, licence: unknown = { state: "valid", allows: ["outbound_keys", "platform_patching", "group_sync"] }) {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const { status = 200, body } = url === "/auth/config" ? { body: { canyon: true, auth: "oidc" } }
        : url === "/api/v1/preferences" ? { body: method === "PUT" ? { ...record, ...JSON.parse(String(init?.body)) } : record }
        : url === "/api/v1/platform-webhook" || url === "/api/v1/platform-repo" ? { body: null }
        : url === "/api/v1/patching/identities" ? read
        : url.startsWith("/api/v1/patching/identities/") ? { body: { identity } }
        : url === "/api/v1/licence" ? { body: licence }
        : { body: unset };
      return { ok: status < 300, status, json: async () => body } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetch);
    return (path: string) => fetch.mock.calls.filter(([url]) => String(url).startsWith(path)).map(([url, init]) => `${init?.method ?? "GET"} ${url} ${init?.body ?? ""}`.trim());
  }
  const admin = { ...prefs.preferences_admin, patching: "ask" as const };

  // Turning patching or rebuilds on is Canyon Enterprise's (#2879): with a lapsed licence what is on stays on and can be
  // turned off; what is off can't be turned on, and the badge says why in its place.
  it("without a licence, offers turning patching off and never on", async () => {
    const lapsed = { state: "lapsed", allows: [] };
    const sent = patching({ ...admin, rebuilds: "off" }, { status: 200, body: { identities: [], run_image: null } }, lapsed);
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    expect(await section.findByText(whole(S.licenceRequiredPatching))).toBeDefined(); // rebuilds are off: no turning them on
    expect(section.getAllByRole("link", { name: "Settings › Licence" })[0]!.getAttribute("href")).toBe("#/settings/licence"); // where to add one, a link (wave 1)
    expect(section.queryByRole("radio", { name: "Canyon rebuilds previews on newer Node.js, Python, Java and Go releases and asks before production" })).toBeNull();
    fireEvent.click(section.getByRole("radio", { name: "Canyon doesn't patch apps" }));
    fireEvent.click(within(section.getByRole("group", { name: PATCHING.askOff })).getByRole("button", { name: PATCHING.yesOff }));
    await waitFor(() => expect(sent("/api/v1/preferences").filter((call) => call.startsWith("PUT"))).toEqual(['PUT /api/v1/preferences {"patching":"off"}']));
    expect(await section.findByText(whole(S.licenceRequiredPatching))).toBeDefined();
    expect(section.queryByRole("radio", { name: "Canyon patches previews and asks before production" })).toBeNull();
    cleanup();
    patching({ ...admin, patching: "off" }, { status: 200, body: { identities: [], run_image: null } });
    render(<Settings />);
    expect(await screen.findByRole("radio", { name: "Canyon patches previews and asks before production" })).toBeDefined();
    expect(screen.queryByText(whole(S.licenceRequiredPatching))).toBeNull();
  });

  it("an admin sees the switch, the system libraries image and the apps behind it, and a paused identity they resume", async () => {
    const sent = patching(admin, { status: 200, body: { identities: [paused], run_image: { image: RUN, behind: 3, projects: ["claims-portal", "ledger", "quote-engine"] } } });
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    expect(section.queryByText("Beta")).toBeNull(); // Patching's item in Settings' pages carries it (the visual review)
    expect((section.getByRole("radio", { name: "Canyon patches previews and asks before production" }) as HTMLInputElement).checked).toBe(true);
    expect(section.getByRole("radio", { name: "Canyon doesn't patch apps" })).toBeDefined();
    const behind = (await section.findByText(/3 apps wait for newer system libraries/)).closest("p")!;
    expect(behind.textContent).toBe("3 apps wait for newer system libraries: claims-portal, ledger, quote-engine");
    expect(within(behind).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["#/apps/claims-portal", "#/apps/ledger", "#/apps/quote-engine"]);
    const pausedNote = section.getByText(`Canyon paused patching with ${THESE}: 2 apps reverted after the patch.`).closest('[role="note"]')!;
    expect(pausedNote.className).toContain("bg-amber-dim"); // one Callout for an amber warning (the visual review)
    expect(pausedNote.querySelector("svg")).not.toBeNull();
    expect(section.queryByText(/System libraries image/)).toBeNull(); // no hash in the summary
    expect(section.getByRole("group", { name: NEWEST })).toBeDefined();
    fireEvent.click(section.getByRole("button", { name: `Resume: ${NEWEST}` }));
    await waitFor(() => expect(sent("/api/v1/patching/identities/")).toEqual([`POST /api/v1/patching/identities/${encodeURIComponent(ID)}/resume`]));
  });

  // Turning patching on asks with what happens, not the choice's label again; once saved, a last check from while it was
  // off gives way to the setting at once, not at the next check, hours on (#363).
  it("turning patching on says what happens, and after Saved. the page follows the setting", async () => {
    const sent = patching({ ...admin, patching: "off" }, { status: 200, body: { identities: [], run_image: null, plan: { at: "2026-11-30T15:00:00Z", identity: null, why: "org_off", apps: [] } } });
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    expect(await section.findByText("Patching is off for this organization")).toBeDefined();
    fireEvent.click(section.getByRole("radio", { name: "Canyon patches previews and asks before production" }));
    const ask = within(section.getByRole("group", { name: PATCHING.askOn }));
    expect(ask.getByText(PATCHING.onMeans)).toBeDefined();
    expect(ask.queryByText(PATCHING.ask)).toBeNull();
    fireEvent.click(ask.getByRole("button", { name: PATCHING.yesOn }));
    await waitFor(() => expect(sent("/api/v1/preferences").filter((call) => call.startsWith("PUT"))).toEqual(['PUT /api/v1/preferences {"patching":"ask"}']));
    expect(await section.findByText(PATCHING.startsNext)).toBeDefined();
    expect(section.queryByText("Patching is off for this organization")).toBeNull();
  });

  // While patching is off, nothing plans: a card's counts are the last plan's from before, so it says so and offers no
  // Resume or Approve for every app, which the server refuses (#323).
  it("while patching is off, a card says its counts are from before, with no Resume or Approve for every app", async () => {
    const sent = patching({ ...admin, patching: "off" }, { status: 200, body: { identities: [paused], run_image: null, plan: { at: "2026-11-30T15:00:00Z", identity: null, why: "org_off", apps: [] } } });
    render(<Settings />);
    const card = within(await screen.findByRole("group", { name: NEWEST }));
    expect(card.getByText("These counts are from before patching was turned off.")).toBeDefined();
    expect(screen.getAllByText(/Patching is off/)).toHaveLength(1); // said once, above the cards (#426)
    expect(screen.queryByText(/which system libraries/)).toBeNull(); // while it's off Canyon looks at nothing: the off line says why (#426)
    expect(card.getByText(`Canyon paused patching with ${THESE}: 2 apps reverted after the patch.`)).toBeDefined(); // what happened stays
    expect(card.queryByRole("button", { name: /^Resume/ })).toBeNull();
    expect(card.queryByRole("button", { name: /^Approve for every app/ })).toBeNull();
    expect(sent("/api/v1/patching/identities/")).toEqual([]);
  });

  it("an admin turns patching off, and the PUT names patching alone", async () => {
    const sent = patching(admin, { status: 200, body: { identities: [], run_image: { image: RUN, behind: 0, projects: [] } } });
    render(<Settings />);
    expect(await screen.findByText("No app waits for newer system libraries")).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: "Canyon doesn't patch apps" }));
    // It changes what Canyon does to apps, so it asks first, and Cancel sends nothing (D16).
    const ask = within(screen.getByRole("group", { name: PATCHING.askOff }));
    expect(ask.getByText(PATCHING.offMeans)).toBeDefined(); // what stops, never the choice's label again (#363)
    expect(ask.queryByText(PATCHING.off)).toBeNull();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect((screen.getByRole("radio", { name: "Canyon patches previews and asks before production" }) as HTMLInputElement).checked).toBe(true);
    expect(sent("/api/v1/preferences").filter((call) => call.startsWith("PUT"))).toEqual([]);
    fireEvent.click(screen.getByRole("radio", { name: "Canyon doesn't patch apps" }));
    fireEvent.click(within(screen.getByRole("group", { name: PATCHING.askOff })).getByRole("button", { name: PATCHING.yesOff }));
    await waitFor(() => expect(sent("/api/v1/preferences").filter((call) => call.startsWith("PUT"))).toEqual(['PUT /api/v1/preferences {"patching":"off"}']));
    expect(await screen.findByText(SAVE.saved)).toBeDefined();
  });

  // #2117 — a rebuild is always its team's to approve
  it("an admin turns rebuilds on, and a rebuild's identity reads as build tools with no approval for every app", async () => {
    const rebuild = (patchGolden as unknown as { rebuild: { identity: Record<string, unknown> } }).rebuild.identity;
    patching({ ...admin, rebuilds: "off" }, { status: 200, body: { identities: [rebuild], run_image: { image: RUN, behind: 0, projects: [] } } });
    render(<Settings />);
    const card = within(await screen.findByRole("group", { name: "Newest build tools" }));
    expect(card.getByText("Newest build tools").getAttribute("title")).toBe(String(rebuild.id).slice(7, 19)); // the short digest on hover (#415)
    expect(card.queryByText(/^Image /)).toBeNull();
    expect(card.queryByRole("button", { name: /^Approve for every app/ })).toBeNull();
    cleanup();
    patching({ ...admin, rebuilds: "ask" }, { status: 200, body: { identities: [{ ...rebuild, apps: { planned: 0, patched_preview: 0, asked: 0, patched: 0, reverted: 0, held: 0, denied: 0 } }], run_image: { image: RUN, behind: 0, projects: [] } } });
    render(<Settings />);
    expect(await screen.findByText("No app to rebuild with these build tools")).toBeDefined();
    cleanup();
    const sent = patching({ ...admin, rebuilds: "off" }, { status: 200, body: { identities: [rebuild], run_image: { image: RUN, behind: 0, projects: [] } } });
    render(<Settings />);
    await screen.findByRole("group", { name: "Newest build tools" });
    expect((screen.getByRole("radio", { name: "Canyon doesn't rebuild apps" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Canyon rebuilds previews on newer Node.js, Python, Java and Go releases and asks before production" }));
    const on = within(screen.getByRole("group", { name: PATCHING.rebuildsAskOn }));
    expect(on.getByText(PATCHING.rebuildsOnMeans)).toBeDefined(); // what happens, never the choice's label again (#363)
    expect(on.queryByText(PATCHING.rebuildsAsk)).toBeNull();
    fireEvent.click(on.getByRole("button", { name: PATCHING.rebuildsYesOn }));
    await waitFor(() => expect(sent("/api/v1/preferences").filter((call) => call.startsWith("PUT"))).toEqual(['PUT /api/v1/preferences {"rebuilds":"ask"}']));
  });

  // Turning patching off turns rebuilds off with it (design/PATCHING.md §5): its question says so while they are on (#363).
  it("turning patching off says rebuilds go with it only while they are on", async () => {
    for (const rebuilds of ["ask", "off"] as const) {
      patching({ ...admin, rebuilds }, { status: 200, body: { identities: [], run_image: null } });
      render(<Settings />);
      fireEvent.click(await screen.findByRole("radio", { name: "Canyon doesn't patch apps" }));
      const off = within(screen.getByRole("group", { name: PATCHING.askOff }));
      expect(off.getByText(PATCHING.offMeans)).toBeDefined();
      expect(off.queryByText(PATCHING.offRebuildsToo) !== null).toBe(rebuilds === "ask");
      cleanup();
    }
  });

  it("turning rebuilds off says what stops", async () => {
    patching({ ...admin, rebuilds: "ask" }, { status: 200, body: { identities: [], run_image: null } });
    render(<Settings />);
    fireEvent.click(await screen.findByRole("radio", { name: "Canyon doesn't rebuild apps" }));
    const off = within(screen.getByRole("group", { name: PATCHING.rebuildsAskOff }));
    expect(off.getByText(PATCHING.rebuildsOffMeans)).toBeDefined();
    expect(off.queryByText(PATCHING.rebuildsOff)).toBeNull();
  });

  it("an admin approves an identity for every app with a reason, and sees who approved it once approved", async () => {
    const sent = patching(admin, { status: 200, body: { identities: [identity], run_image: { image: RUN, behind: 0, projects: [] } } });
    const { unmount } = render(<Settings />);
    fireEvent.click(await screen.findByRole("button", { name: `Approve for every app: ${NEWEST}` }));
    expect(screen.getByText(`Approve ${THESE} for production on every app?`)).toBeDefined();
    expect(screen.getByText("Type the reason above first.")).toBeDefined(); // no reason, no approval (D6: the disabled button says why)
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "USN-7001: libssl3 for the whole fleet" } });
    fireEvent.click(screen.getByRole("button", { name: `Approve for every app: ${NEWEST}` }));
    await waitFor(() => expect(sent("/api/v1/patching/identities/")).toEqual([`POST /api/v1/patching/identities/${encodeURIComponent(ID)}/approve {"reason":"USN-7001: libssl3 for the whole fleet"}`]));
    unmount();
    patching(admin, { status: 200, body: { identities: [{ ...identity, approved: { by: { kind: "person", subject: "sub-dana", display: "Dana Whitfield" }, at: "2026-10-20T09:00:00Z", reason: "USN-7001" } }], run_image: null } });
    render(<Settings />);
    expect(await screen.findByText(`Approved for every app by Dana Whitfield, ${stamp("2026-10-20T09:00:00Z")}: USN-7001`)).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Approve for every app/ })).toBeNull();
    expect(screen.getByText("Canyon doesn't know yet which system libraries it builds apps on, or whether any app is waiting for newer ones.")).toBeDefined();
  });

  // The test cluster at 611ca7f2 (#2582): the system libraries image Canyon uses now with no app to patch, one patched, one whose canary is
  // held, and one under way. Each reads by 12 hex with its reference folded under it; the wave and Approve for every
  // app only where work is left; the two with none left fold under one line.
  it("an admin reads each system libraries image short, a wave only where one runs, Approve only where it decides, and earlier ones folded", async () => {
    vi.setSystemTime("2026-12-15T12:00:00Z"); // a date of this year is written without its year
    const kube = patchGolden.kubernetes.identity;
    const named = String(kube.run_image); // a Kubernetes run image, its repository and digest
    const none = { planned: 0, patched_preview: 0, asked: 0, patched: 0, reverted: 0, held: 0, denied: 0 };
    const at = (hex: string) => ({ id: `sha256:${hex.repeat(32)}`, run_image: `registry.example/canyon-builder@sha256:${hex.repeat(32)}`, planned_at: "2026-10-18T10:00:00Z", wave: 0 });
    const current = { ...kube, apps: none };
    const underWay = { ...at("3c"), wave: 1, apps: { ...none, planned: 4, patched: 1 } };
    const patched = { ...at("2b"), wave: 3, apps: { ...none, patched: 2, denied: 1 } }; // one team declined it (#2601)
    const held = { ...at("1a"), apps: { ...none, held: 1 } };
    patching(admin, { status: 200, body: { identities: [current, underWay, patched, held], run_image: { image: named, behind: 0, projects: [] } } });
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    await section.findByText("No app waits for newer system libraries");
    expect(section.queryByText(/System libraries image/)).toBeNull(); // no hash in the summary
    // a card by the 12 hex in its name's title (#415): the one in use is the newest, the rest earlier, and no Image line
    const card = (hex: string) => within(section.getAllByRole("group", { hidden: true }).find((group) => group.querySelector(`[title="${hex.repeat(6)}"]`) !== null)!);
    const now = within(section.getByRole("group", { name: NEWEST }));
    expect(now.getByText(NEWEST).getAttribute("title")).toBe(String(kube.id).slice(7, 19));
    expect(section.queryByText(/^Image /)).toBeNull();
    expect(now.getByText("No app to patch with these system libraries")).toBeDefined();
    expect(now.queryByRole("button", { name: /^Approve for every app/ })).toBeNull();
    expect(card("3c").getByText("Step 2 of 4: the next 5 apps · 4 planned · 1 patched in production")).toBeDefined();
    expect(card("3c").getByRole("button", { name: `Approve for every app: ${earlierOf("2026-10-18T10:00:00Z")}` })).toBeDefined();
    expect(section.getAllByRole("button", { name: /^Approve for every app/ })).toHaveLength(1);
    expect(card("2b").getByText("2 patched in production · 1 turned down for production")).toBeDefined();
    expect(card("1a").getByText("1 held")).toBeDefined();
    expect(section.queryByText(/Step 1 of 4/)).toBeNull();
    const button = section.getByRole("button", { name: "2 earlier fixes, nothing left to do" }); // the one fold (#426)
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const earlier = button.closest("[data-disclosure]") as HTMLElement;
    expect([...earlier.querySelectorAll('[role="group"]')].map((group) => group.getAttribute("aria-label"))).toEqual([earlierOf("2026-10-18T10:00:00Z"), earlierOf("2026-10-18T10:00:00Z")]);
    expect(card("2b")).toBeDefined();
  });

  // Two earlier cards are told apart by when each was planned (#118), in the title and in the name of every button on it;
  // of the cards planned last, or planned together, exactly one of a kind is the newest.
  it("an admin tells two earlier cards apart by when each was planned, and one card of a kind is the newest", async () => {
    vi.setSystemTime("2026-12-15T12:00:00Z"); // a date of this year is written without its year
    const some = { planned: 1, patched_preview: 0, asked: 0, patched: 0, reverted: 0, held: 0, denied: 0 };
    const at = (hex: string, kind: string, planned_at: string) => ({ id: `sha256:${hex.repeat(32)}`, kind, run_image: `registry.example/run@sha256:${hex.repeat(32)}`, planned_at, wave: 0, apps: some, paused: { at: planned_at, projects: ["ledger"] } });
    const [first, second, last] = ["2026-10-16T09:00:00Z", "2026-10-16T14:30:00Z", "2026-10-18T10:00:00Z"] as const;
    patching(admin, { status: 200, body: { identities: [at("5e", "rebase", last), at("4d", "rebase", last), at("3c", "rebase", second), at("2b", "rebase", first), at("6f", "rebuild", last), at("7a", "rebuild", last), at("8b", "rebuild", first)], run_image: null } });
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    await section.findByRole("group", { name: "Newest build tools" });
    const titles = section.getAllByRole("group").map((group) => group.getAttribute("aria-label")).filter((title) => title !== null);
    expect(titles.filter((title) => title.startsWith("Newest"))).toEqual(["Newest system libraries", "Newest build tools"]);
    expect(new Set([first, second].map((one) => earlierOf(one))).size).toBe(2);
    for (const one of [first, second, last]) {
      const card = within(section.getByRole("group", { name: earlierOf(one) }));
      expect(card.getByText(earlierOf(one))).toBeDefined();
      expect(card.getByRole("button", { name: `Approve for every app: ${earlierOf(one)}` })).toBeDefined();
      expect(card.getByRole("button", { name: `Resume: ${earlierOf(one)}` })).toBeDefined();
    }
    expect(section.getByRole("group", { name: earlierOf(first, "build tools") })).toBeDefined();
    fireEvent.click(section.getByRole("button", { name: `Approve for every app: ${earlierOf(first)}` }));
    expect(section.getByRole("button", { name: `Approve for every app: ${earlierOf(first)}` })).toBeDefined(); // the one that sends it, too
  });

  // Where a patch is, in a person's words (#118): the step of four, and who it waits for.
  it("an admin reads which step of four a patch is at, and that an app waits for a person's approval", async () => {
    const none = { planned: 0, patched_preview: 0, asked: 0, patched: 0, reverted: 0, held: 0, denied: 0 };
    const steps = ["Step 1 of 4: the first app", "Step 2 of 4: the next 5 apps", "Step 3 of 4: the next 25 apps", "Step 4 of 4: the rest"];
    for (const [wave, step] of steps.entries()) {
      patching(admin, { status: 200, body: { identities: [{ ...identity, wave, apps: { ...none, asked: wave + 1 } }], run_image: { image: RUN, behind: 0, projects: [] } } });
      render(<Settings />);
      expect(await screen.findByText(`${step} · ${wave === 0 ? "1 app waits for a person's approval" : `${wave + 1} apps wait for a person's approval`}`)).toBeDefined();
      cleanup();
    }
  });

  // #2588: the identities read's plan, what Canyon's last check said, in the card of the identity it checked against: each
  // cause once with its apps, linked, the causes in strings.ts's order, one the page does not know read as unknown; a
  // check of no app says why under the image Canyon uses now.
  it("an admin reads why each app got no patch at Canyon's last check, beside the system libraries it checked against", async () => {
    const golden = (patchGolden.identities as unknown as { plan: { at: string; identity: string; apps: { project: string; why: string }[] } }).plan;
    const plan = { ...golden, apps: [...golden.apps, { project: "ledger", why: "wave" }, { project: "quote-engine", why: "sideways" }, { project: "zeta", why: "wave" }, { project: "proto", why: "constructor" }, { project: "case-next-live", why: "no_fingerprint" }] };
    patching(admin, { status: 200, body: { identities: [identity], run_image: { image: RUN, behind: 0, projects: [] }, plan } });
    const { unmount } = render(<Settings />);
    const card = within(await screen.findByRole("group", { name: NEWEST }));
    expect(card.getByText(/^Canyon's last check, \d+ \w+ ago$/)).toBeDefined();
    const causes = card.getAllByRole("listitem");
    expect(causes.map((cause) => cause.textContent)).toEqual([
      "Patched in preview · claims-portal",
      "Waiting for its wave · ledger, zeta",
      "No fix from Canyon for this app's findings yet · intake-forms",
      "Canyon didn't record the settings its preview was deployed with: deploy it once to patch it · case-next-live",
      "Not patched, for a reason Canyon can't name · quote-engine, proto",
    ]);
    expect(within(causes[2]!).getByRole("link", { name: "intake-forms" }).getAttribute("href")).toBe("#/apps/intake-forms");
    unmount();
    patching({ ...admin, patching: "off" }, { status: 200, body: { identities: [identity], run_image: null, plan: { at: golden.at, identity: null, why: "org_off", apps: [] } } });
    render(<Settings />);
    const section = within(await screen.findByRole("region", { name: /Patching/ }));
    expect(await section.findByText("Patching is off for this organization")).toBeDefined();
    expect(within(section.getByRole("group", { name: NEWEST })).queryByText(/Canyon's last check/)).toBeNull();
    cleanup();
    const off = (patchGolden as unknown as { rule_off: { plan: unknown } }).rule_off; // the tick after the rule went off on every app
    patching(admin, { status: 200, body: { identities: [identity], run_image: null, plan: off.plan } });
    render(<Settings />);
    expect(await screen.findByText("The known-vulnerable packages check is off on every app")).toBeDefined();
    expect(screen.queryByText(/No fix from Canyon/)).toBeNull();
  });

  it("with sign-in off the identities are not served: the switch alone", async () => {
    patching({ ...admin, patching: "off" }, { status: 404, body: { error: "not_found" } });
    render(<Settings />);
    expect(await screen.findByRole("radio", { name: "Canyon doesn't patch apps" })).toBeDefined();
    await waitFor(() => expect(screen.queryByText(/system libraries/)).toBeNull());
  });

  it("a member who follows a link to it reads whose it is, and the identities are never asked for", async () => {
    const sent = patching({ ...prefs.preferences_member, patching: "ask" }, { status: 403, body: { error: "admin_required" } });
    render(<Settings />);
    expect(await screen.findByText(S.patchingAdmin)).toBeDefined();
    expect(within(screen.getByRole("navigation", { name: "Settings" })).queryByRole("link", { name: "Patching" })).toBeNull();
    expect(screen.queryByRole("region", { name: /Patching/ })).toBeNull();
    expect(screen.queryByText("Canyon patches previews and asks before production")).toBeNull();
    expect(sent("/api/v1/patching")).toEqual([]);
  });
});

