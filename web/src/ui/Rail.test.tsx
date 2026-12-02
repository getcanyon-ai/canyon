import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTH, S } from "../strings";
import { initials } from "./Avatar";
import { Rail, RailContext } from "./Rail";

const signedIn = (current: "fleet" | "guardrails" | "audit" | "settings") =>
  render(<RailContext value={{ org: "Meridian Insurance", viewer: { display: "Dana Whitfield", role: "admin", github_logins: [], github_link: false }, admin: true }}><Rail current={current} /></RailContext>);

afterEach(() => vi.unstubAllGlobals());

describe("the rail", () => {
  it("marks the screen you are on, and only that one", () => {
    render(<Rail current="guardrails" />);
    const fleet = screen.getByRole("link", { name: "Fleet" });
    const guardrails = screen.getByRole("link", { name: "Guardrails" });
    expect(guardrails.getAttribute("aria-current")).toBe("page");
    expect(fleet.hasAttribute("aria-current")).toBe(false);
    expect(fleet.getAttribute("href")).toBe("#/fleet");
    expect(guardrails.getAttribute("href")).toBe("#/guardrails");
    expect(screen.getByRole("link", { name: "Audit" }).getAttribute("href")).toBe("#/audit");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("#/settings");
    expect(screen.getByRole("link", { name: "Connect an agent" }).getAttribute("href")).toBe("#/connect"); // every role's (big move C)
  });

  // "Who am I acting as?" belongs on every page (the redesign): the foot is the rail's, so every screen with
  // the rail carries it.
  it("names who is signed in, their role and Sign out at its foot, on every screen", () => {
    for (const current of ["fleet", "guardrails", "audit", "settings"] as const) {
      const { unmount } = signedIn(current);
      expect(screen.getByText("Dana Whitfield")).toBeDefined();
      expect(screen.getByText(/Admin/)).toBeDefined();
      expect(screen.getByRole("button", { name: AUTH.signOut })).toBeDefined();
      expect(screen.getByText("Meridian Insurance")).toBeDefined();
      unmount();
    }
  });

  it("signs out through DELETE /api/v1/sessions", async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 204, json: async () => null }) as unknown as Response);
    vi.stubGlobal("fetch", fetch);
    signedIn("fleet");
    fireEvent.click(screen.getByRole("button", { name: AUTH.signOut }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/v1/sessions", expect.objectContaining({ method: "DELETE" })));
  });

  it("says Member to a member", () => {
    render(<RailContext value={{ org: null, viewer: { display: "Sam Reyes", role: "member", github_logins: [], github_link: false }, admin: false }}><Rail current="audit" /></RailContext>);
    expect(screen.getByText(/Member/)).toBeDefined();
    expect(screen.queryByText(/Admin/)).toBeNull();
  });

  // Get started sits above Fleet while the reader's checklist is incomplete and not dismissed (big move C), the shell says.
  it("offers Get started above Fleet while the checklist is incomplete, and not otherwise", () => {
    const { unmount } = render(<RailContext value={{ org: null, viewer: null, admin: true, start: true }}><Rail current="fleet" /></RailContext>);
    const first = screen.getAllByRole("link")[0]!;
    expect([first.textContent, first.getAttribute("href")]).toEqual(["Get started", "#/start"]);
    unmount();
    render(<RailContext value={{ org: null, viewer: null, admin: true, start: false }}><Rail current="fleet" /></RailContext>);
    expect(screen.queryByRole("link", { name: "Get started" })).toBeNull();
  });

  // Every member reads Guardrails, read-only (design/PERMISSIONS.md; wave 2): the rail offers it to a member as to an admin.
  it("offers a member Guardrails, as an admin", () => {
    const { unmount } = render(<RailContext value={{ org: null, viewer: { display: "Sam Reyes", role: "member", github_logins: [], github_link: false }, admin: false }}><Rail current="fleet" /></RailContext>);
    expect(screen.getAllByRole("link").map((one) => one.textContent)).toEqual(["Fleet", "Guardrails", "Audit", "Connect an agent", "Settings", S.sourceCode]);
    unmount();
    signedIn("fleet");
    expect(screen.getAllByRole("link").map((one) => one.textContent)).toEqual(["Fleet", "Guardrails", "Audit", "Connect an agent", "Settings", S.sourceCode]);
  });

  // The CLI's approval page is reached from the link the CLI prints and from Settings, never from every page's rail
  // (the UX review: a link in every footer for a step a person takes once a week).
  it("offers no Approve a CLI sign-in at its foot", () => {
    render(<RailContext value={{ org: null, viewer: { display: "Sam Reyes", role: "member", github_logins: [], github_link: false }, admin: false }}><Rail current="fleet" /></RailContext>);
    expect(screen.queryByRole("link", { name: "Approve a CLI sign-in" })).toBeNull();
  });

  it("draws at most two initials, each a whole character", () => {
    expect(initials("Dana Whitfield")).toBe("DW");
    expect(initials("Priya")).toBe("P");
    expect(initials("Ana María de la Cruz")).toBe("AM");
    expect(initials("🦊 Fox")).toBe("🦊F");
    expect(initials("")).toBe("");
  });

  // Linking a GitHub account lives on Settings › GitHub account now (big move C): the foot offers it no more, nor names
  // the accounts linked.
  it("offers no GitHub link at its foot, and names no account", () => {
    render(<RailContext value={{ org: null, viewer: { display: "Dana Whitfield", role: "admin", github_logins: ["dana-gh"], github_link: true }, admin: true }}><Rail current="fleet" /></RailContext>);
    expect(screen.queryByRole("link", { name: AUTH.githubLink })).toBeNull();
    expect(screen.queryByText(/dana-gh/)).toBeNull();
  });

  // A host with sign-in off has nobody signed in and nothing to sign out of: no foot, not a guess.
  it("has no foot when nobody is signed in", () => {
    render(<RailContext value={{ org: "Meridian Insurance", viewer: null, admin: true }}><Rail current="fleet" /></RailContext>);
    expect(screen.queryByRole("button", { name: AUTH.signOut })).toBeNull();
  });

  // On a phone the views fold behind one button, which says whether it is open.
  it("folds the views behind a menu button that says whether it is open", () => {
    signedIn("fleet");
    const menu = screen.getByRole("button", { name: "Menu" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("rail-menu")?.className).toContain("max-[860px]:hidden");
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("rail-menu")?.className).not.toContain("max-[860px]:hidden");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });

  // AGPL-3.0 section 13 (LICENSE, #2878): every host offers Canyon's source to whoever uses it, signed in or not.
  it("links Canyon's source at its foot, with a reader and without one", () => {
    for (const rail of [() => signedIn("fleet"), () => render(<Rail current="fleet" />)]) {
      const { unmount } = rail();
      const source = screen.getByRole("link", { name: S.sourceCode });
      expect(source.getAttribute("href")).toBe("https://github.com/getcanyon-ai/canyon");
      expect(source.getAttribute("target")).toBe("_blank");
      unmount();
    }
  });
});
