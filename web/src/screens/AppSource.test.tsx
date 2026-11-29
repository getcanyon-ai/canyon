import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { S, SAVE } from "../strings";
import { AppSource } from "./AppSource";

function server(role: "admin" | "member") {
  const sent: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") sent.push(`DELETE ${url}`);
    return { ok: true, status: url === "/api/v1/preferences" ? 200 : 204, json: async () => ({ viewer: { role } }) } as unknown as Response;
  }));
  return sent;
}
afterEach(() => vi.unstubAllGlobals());
const link = { repo_id: 81723, full_name: "acme/platform", folder: "apps/billing", state: "linked" as const };

// Where the app's code lives (design/specs/screens.md, A2; #1917).
describe("AppSource", () => {
  it("names the repository and folder, and an admin unlinks it", async () => {
    const sent = server("admin");
    const changed = vi.fn();
    render(<AppSource id="funny-snake-4k2" link={link} autoDeploy={false} owner={false} team={false} changed={changed} />);
    expect(screen.getByRole("link", { name: "github.com/acme/platform" }).getAttribute("href")).toBe("https://github.com/acme/platform");
    expect(screen.getByText("apps/billing")).toBeDefined();
    fireEvent.click(await screen.findByRole("button", { name: "Unlink" }));
    // unlinking stops pushes reaching the app, so it asks first, saying what stops, and Cancel sends nothing (D16)
    const ask = within(screen.getByRole("group", { name: "Unlink this app from acme/platform?" }));
    expect(ask.getByText(S.githubUnlinkMeans.replace("<app>", S.sourceThisApp))).toBeDefined();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Unlink this app from acme/platform?" })).getByRole("button", { name: S.githubUnlinkYes }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(sent).toEqual(["DELETE /api/v1/projects/funny-snake-4k2/repository"]);
    expect(await screen.findByText(SAVE.saved)).toBeDefined();
  });

  it("lets a contributor link the app by owner/name, and says what their GitHub account needs", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") sent.push(`PUT ${url} ${String(init.body)}`);
      return { ok: true, status: 200, json: async () => (url === "/api/v1/preferences" ? { viewer: { role: "member" } } : { repository: link }) } as unknown as Response;
    }));
    const changed = vi.fn();
    render(<AppSource id="funny-snake-4k2" link={null} autoDeploy={false} owner={false} team changed={changed} />);
    fireEvent.click(screen.getByRole("button", { name: S.sourceLink }));
    expect(screen.getByText(S.sourceLinkNote)).toBeDefined();
    expect(screen.getByText(S.sourceLinkEmpty)).toBeDefined(); // nothing typed: the button says why it waits
    fireEvent.change(screen.getByLabelText(S.sourceLinkName), { target: { value: " acme/platform " } });
    fireEvent.change(screen.getByLabelText(S.sourceLinkFolder), { target: { value: "apps/billing" } });
    fireEvent.click(screen.getByRole("button", { name: S.sourceLinkYes }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(sent).toEqual([`PUT /api/v1/projects/funny-snake-4k2/repository {"full_name":"acme/platform","folder":"apps/billing"}`]);
  });

  it("offers a member nothing to change", async () => {
    server("member");
    render(<AppSource id="funny-snake-4k2" link={null} autoDeploy={false} owner={false} team={false} changed={() => undefined} />);
    expect(screen.getByText(S.sourceKept)).toBeDefined();
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: S.sourceLink })).toBeNull();
  });

  it("says why GitHub no longer feeds the app, and an admin can unlink it; no switch there", async () => {
    server("admin");
    for (const [state, line] of [["deleted", S.sourceDeleted], ["archived", S.sourceArchived], ["removed", S.sourceRemoved]] as const) {
      const { unmount } = render(<AppSource id="a" link={{ ...link, state }} autoDeploy={false} owner team changed={() => undefined} />);
      expect(screen.getByText(line.replace("<repo>", "acme/platform"), { exact: false })).toBeDefined();
      expect(await screen.findByRole("button", { name: "Unlink" })).toBeDefined();
      expect(screen.queryByRole("checkbox")).toBeNull();
      unmount();
    }
  });

  it("offers a contributor unlink on a linked app, and says a refused call in the host's words", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/api/v1/preferences"
      ? { ok: true, status: 200, json: async () => ({ viewer: { role: "member" } }) }
      : { ok: false, status: 409, json: async () => ({ error: "x", message: "this app is not linked to a repository" }) }) as unknown as Response));
    const changed = vi.fn();
    render(<AppSource id="a" link={{ ...link, keeps: true }} autoDeploy={false} owner team changed={changed} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Unlink" })).toBeDefined(); // unlinking is a contributor's (#1917, design/PERMISSIONS.md)
    fireEvent.click(screen.getByRole("button", { name: S.handOver }));
    fireEvent.click(screen.getByRole("button", { name: S.handOverYes }));
    expect((await screen.findByRole("alert")).textContent).toBe("this app is not linked to a repository");
    expect(changed).not.toHaveBeenCalled();
  });

  // Auto-deploy pushes to preview (#1923): the owners' switch on a linked app; the team reads it.
  it("lets an owner turn auto-deploy on, and tells a contributor it is on", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") sent.push(`PUT ${url} ${String(init.body)}`);
      return { ok: true, status: 200, json: async () => (url === "/api/v1/preferences" ? { viewer: { role: "member" } } : { auto_deploy: true }) } as unknown as Response;
    }));
    const changed = vi.fn();
    const { unmount } = render(<AppSource id="funny-snake-4k2" link={link} autoDeploy={false} owner team changed={changed} />);
    fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(S.autoDeploy) }));
    // it changes what runs in preview, so it asks first, saying what changes, and nothing is sent before yes (D16)
    const ask = within(screen.getByRole("group", { name: S.autoDeployAskOn }));
    expect(ask.getByText(S.autoDeployMeansOn)).toBeDefined();
    expect(sent).toEqual([]);
    fireEvent.click(ask.getByRole("button", { name: S.autoDeployYesOn }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(sent).toEqual(['PUT /api/v1/projects/funny-snake-4k2/auto-deploy {"auto_deploy":true}']);
    unmount();
    render(<AppSource id="funny-snake-4k2" link={link} autoDeploy owner={false} team={false} changed={() => undefined} />);
    await waitFor(() => expect(screen.getByText(S.autoDeployOn)).toBeDefined());
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  // Kept in GitHub (#1926): the repository Canyon keeps, its last commit and why the last version isn't
  // there; its owners hand it to developers (#1938). While it isn't made yet, there is nothing to switch.
  it("says Canyon keeps the code, and an owner hands it to developers", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") sent.push(`PUT ${url} ${String(init.body)}`);
      return { ok: true, status: 200, json: async () => (url === "/api/v1/preferences" ? { viewer: { role: "member" } } : {}) } as unknown as Response;
    }));
    const kept = { repo_id: 555, full_name: "acme-canyon/claims-app-k33p", folder: "", state: "linked" as const, keeps: true, kept_commit: "3f2a1c9d0e", kept_error: "GitHub refused v1.5: remote: error: GH006: Protected branch update failed." };
    const changed = vi.fn();
    const { container, unmount } = render(<AppSource id="claims-app" link={kept} autoDeploy={false} owner team changed={changed} />);
    expect(container.textContent).toContain(`Source ${S.sourceKeptBy} github.com/acme-canyon/claims-app-k33p · commit 3f2a1c9`);
    expect(screen.getByText(kept.kept_error)).toBeDefined();
    // it can't be undone, so it asks first: one click sends nothing, Cancel sends nothing, the yes sends it
    fireEvent.click(screen.getByRole("button", { name: S.handOver }));
    expect(screen.getByText(S.handOverConfirm.replace("<repo>", kept.full_name))).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: S.handOver }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: S.handOverYes }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(sent).toEqual(['PUT /api/v1/projects/claims-app/repository/keeps {"keeps":false}']);
    unmount();
    const others = render(<AppSource id="claims-app" link={kept} autoDeploy={false} owner={false} team={false} changed={() => undefined} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: S.handOver })).toBeNull(); // a contributor reads it
    others.unmount();
    render(<AppSource id="claims-app" link={{ repo_id: null, full_name: "", folder: "", state: "pending", keeps: true, kept_commit: null, kept_error: "" }} autoDeploy={false} owner team changed={() => undefined} />);
    expect(screen.getByText(S.sourcePending)).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: S.handOver })).toBeNull();
  });
});
