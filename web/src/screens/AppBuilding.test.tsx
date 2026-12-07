import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { App as AppRead, FleetPage, RunRead, Status, TimelineRow } from "../api";
import { App } from "./App";

// A deploy past its review, its build going (#441): the headline says Building and that its review is done, so the
// version's Review cell says how that review ended, never Reviewing (#460), and the headline's cancel says what it
// cancels then, the deploy (contracts/routes.md, cancel a run: it ends before its next step, short of preview).
const golden = <T,>(path: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata", path), "utf8")) as T;
const page = golden<{ status: Status; run_approved: { run: RunRead } }>("app-page/claims-portal.json");
const project = golden<FleetPage>("fleet/page.json").apps.find((app) => app.id === "claims-portal") as AppRead;
const at = (stage: "reviewing" | "building"): AppRead => ({ ...project, gate_state: "running", latest: { ...project.latest, stage } });
// The newest run, gr_8f2a, going: a review with nothing found, or one whose one blocking finding a person approved.
const passed: RunRead = { id: "gr_8f2a", package: "pkg_9e40", state: "running", blocking: 0, warnings: 0, findings: [] };
const approved: RunRead = { ...page.run_approved.run, state: "running" };
// Its six checks, each done: what the Review cell counted while the review went.
const checks: TimelineRow[] = ["gitleaks", "trivy", "opengrep", "osv", "hadolint", "canyon-review"].map((tool, id) => ({ id, kind: "progress", data: { step: "scan", tool, status: "done", duration_ms: 1000 } }));

function server(app: AppRead, run: RunRead) {
  const routes: Record<string, unknown> = {
    "GET /api/v1/projects/claims-portal": { project: app },
    "GET /api/v1/projects/claims-portal/status": page.status,
    "GET /api/v1/gate-runs/gr_8f2a": { run },
    "GET /api/v1/gate-runs/gr_8f2a/timeline?after=0": { rows: checks, next: 5 },
    "GET /api/v1/gate-runs/gr_8f2a/timeline?after=5": { rows: [], next: 5 },
    "GET /api/v1/gate-runs/gr_6c12": { run: { ...passed, id: "gr_6c12", package: "pkg_7a1c", state: "clean" } },
    "POST /api/v1/gate-runs/gr_8f2a/cancel": { run: { id: "gr_8f2a", state: "running" } },
  };
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const found = key in routes;
    return { ok: found, status: found ? 200 : 404, json: async () => (found ? routes[key] : { error: "not_found" }) } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => `POST ${url}`);
}
const review = async () => {
  const row = within(await screen.findByRole("table", { name: "Versions" })).getByRole("rowheader", { name: /^v1\.4/ }).closest("[role=row]") as HTMLElement;
  return within(row).getByRole("cell", { name: "Review" });
};
const band = async () => within(await screen.findByRole("region", { name: "Where it stands", hidden: true }));

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("a deploy past its review, building", () => {
  it.each([
    ["passed", passed, "Passed"],
    ["was approved past", approved, "Approved past review"],
  ] as const)("a review that %s reads so, not Reviewing", async (_how, run, word) => {
    server(at("building"), run);
    render(<App id="claims-portal" auth="oidc" />);
    expect(await (await band()).findByText(/^Its review is done, and it starts in preview when the build is done\. .*Nothing for you to do\.$/)).toBeDefined();
    await waitFor(async () => expect((await review()).textContent).toBe(word));
  });

  it("cancels the deploy, and says so", async () => {
    const sent = server(at("building"), passed);
    render(<App id="claims-portal" auth="oidc" />);
    fireEvent.click(await (await band()).findByRole("button", { name: "Cancel deploy" }));
    expect((await band()).queryByRole("button", { name: "Cancel review" })).toBeNull();
    await waitFor(() => expect(sent()).toContain("POST /api/v1/gate-runs/gr_8f2a/cancel"));
  });

  // A review still going reads Reviewing and counts its checks, and its cancel cancels the review.
  it("a review still going reads Reviewing, and cancels the review", async () => {
    server(at("reviewing"), passed);
    render(<App id="claims-portal" auth="oidc" />);
    expect(await screen.findByRole("heading", { name: "Reviewing v1.4" })).toBeDefined();
    await waitFor(async () => expect((await review()).textContent).toBe("Reviewing6 of 6"));
    expect(await (await band()).findByRole("button", { name: "Cancel review" })).toBeDefined();
    expect((await band()).queryByRole("button", { name: "Cancel deploy" })).toBeNull();
  });
});
