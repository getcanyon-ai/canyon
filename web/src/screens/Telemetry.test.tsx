import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, getDefaultNormalizer, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stamp } from "../ui/Age";
import type { FleetPage, Preferences, TelemetryState } from "../api";
import { S } from "../strings";
import { Fleet } from "./Fleet";
import { Settings } from "./Settings";
import { TelemetrySettings } from "./Telemetry";

// The contract's golden report and state (contracts/testdata/telemetry/report.json).
const golden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/telemetry/report.json"), "utf8")) as { report: unknown; state: Omit<TelemetryState, "report">; state_retrying: Omit<TelemetryState, "report"> };
const fleet = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/fleet/page.json"), "utf8")) as FleetPage;
const prefs = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/guardrails/preferences.json"), "utf8")) as { preferences_admin: Preferences; preferences_member: Preferences };
const asSent = JSON.stringify(golden.report); // the server's compact bytes, as its read's string holds them
const on: TelemetryState = { ...golden.state, report: asSent, enabled: true, off_because: undefined };

// The host answers telemetry from state, the fleet and preferences from their goldens, and anything else as an empty
// object. Each call is recorded with whether the notice was on screen when it was made.
function host(state: TelemetryState, page: FleetPage = fleet, record: Preferences = prefs.preferences_admin) {
  const calls: { method: string; url: string }[] = [];
  let now = state;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    let body: unknown = {};
    const status = 200;
    if (url === "/api/v1/telemetry" && method === "PUT") { const on = (JSON.parse(String(init?.body)) as { enabled: boolean }).enabled; now = { ...now, enabled: on, off_because: on ? undefined : "admin" }; body = now; }
    else if (url === "/api/v1/telemetry") body = now;
    else if (url.startsWith("/api/v1/fleet")) body = page;
    else if (url === "/api/v1/preferences") body = record;
    else if (url === "/auth/config") body = { auth: "oidc" };
    return { ok: status < 300, status, json: async () => body } as unknown as Response;
  }));
  return calls;
}
const pretty = (sent: string) => JSON.stringify(JSON.parse(sent), null, 2); // a report one field to a line, as the page draws it
const asIs = { normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }) }; // every space and line, as drawn
const telemetryCalls = (calls: ReturnType<typeof host>) => calls.filter((c) => c.url.startsWith("/api/v1/telemetry"));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("the fleet", () => {
  it("shows no telemetry notice and never calls the telemetry routes, an admin's fleet included: it is on by default", async () => {
    for (const role of ["admin", "member"] as const) {
      const calls = host(on, { ...fleet, viewer: { ...fleet.viewer, role } });
      render(<Fleet org="Meridian" />);
      await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/v1/fleet"))).toBe(true));
      await new Promise((r) => setTimeout(r, 50));
      expect(telemetryCalls(calls)).toEqual([]);
      cleanup();
    }
  });
});

describe("Settings › Telemetry", () => {
  it("says whether it is on and why, shows the next report exactly as it is sent and the last one, and switches it", async () => {
    const calls = host({ ...on, enabled: false, off_because: "unreachable", last_sent_at: null, last_report: null });
    render(<TelemetrySettings />);
    await screen.findByText(S.telemetryOffUnreachable);
    expect(screen.getByText(pretty(asSent), asIs)).toBeTruthy();
    expect(screen.getByText(S.telemetryNotSent)).toBeTruthy();
    expect(telemetryCalls(calls).map((c) => c.method)).toEqual(["GET"]); // a read, and nothing said about having seen it
    expect(screen.getByRole("link", { name: S.telemetryFields }).getAttribute("href")).toBe("https://www.getcanyon.ai/docs/org/usage-reports/");
    // Turning it on sends counts out of the host, so it asks first, saying what starts (big move C; D16); Cancel sends nothing.
    fireEvent.click(screen.getByRole("switch", { name: "Telemetry", checked: false }));
    const ask = within(screen.getByRole("group", { name: S.telemetryOnAsk }));
    expect(ask.getByText(S.telemetryOnMeans)).toBeTruthy();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect(telemetryCalls(calls).map((c) => c.method)).toEqual(["GET"]);
    expect(screen.getByRole("switch", { name: "Telemetry", checked: false })).toBeTruthy(); // back to what is saved
    fireEvent.click(screen.getByRole("switch", { name: "Telemetry" }));
    fireEvent.click(within(screen.getByRole("group", { name: S.telemetryOnAsk })).getByRole("button", { name: S.telemetryTurnOn }));
    await screen.findByText(S.telemetryOn);
    fireEvent.click(screen.getByRole("switch", { name: "Telemetry", checked: true }));
    await screen.findByText(S.telemetryOffAdmin);
    expect(screen.getByText("Saved.")).toBeTruthy(); // a choice says it saved (D16)
  });

  // On or off is one switch, a control that says which it is, never text (#332; big move C): turnable after an admin's or an
  // unreachable off, never where the server's configuration turns it off.
  it("draws telemetry as a switch, which the server's configuration can hold off", async () => {
    host({ ...on, enabled: true });
    const { unmount } = render(<TelemetrySettings />);
    expect((await screen.findByRole("switch", { name: "Telemetry" })).getAttribute("aria-checked")).toBe("true");
    unmount();
    host({ ...on, enabled: false, off_because: "admin" });
    const second = render(<TelemetrySettings />);
    expect((await screen.findByRole("switch", { name: "Telemetry" })).hasAttribute("disabled")).toBe(false);
    second.unmount();
    host({ ...on, enabled: false, off_because: "env" });
    render(<TelemetrySettings />);
    expect((await screen.findByRole("switch", { name: "Telemetry" })).hasAttribute("disabled")).toBe(true);
  });

  it("says while no report has reached the collector that it still tries, when next and until when", async () => {
    host({ ...golden.state_retrying, report: asSent, next_try_at: "2026-11-24T21:04:00", gives_up_at: "2027-02-21T14:04:00" }); // local times, whatever the machine's zone
    render(<TelemetrySettings />);
    await screen.findByText(`Telemetry is on, but no report has reached Canyon's collector yet. Canyon tries again after ${stamp("2026-11-24T21:04:00")}, and gives up by ${stamp("2027-02-21T14:04:00")}.`);
    expect(screen.getByRole("switch", { name: "Telemetry", checked: true })).toBeTruthy();
    expect(screen.queryByText(S.telemetryOn)).toBeNull();
  });

  it("names the last report sent and when", async () => {
    host({ ...on, enabled: true, off_because: undefined, last_sent_at: new Date(Date.now() - 3 * 3600_000).toISOString(), last_report: asSent });
    render(<TelemetrySettings />);
    await screen.findByText(S.telemetryLast.replace("<when>", "3 hours ago"));
    expect(screen.getAllByText(pretty(asSent), asIs)).toHaveLength(2);
  });

  // Above the reports, what is sent, how often and when it last went, in words; the reports below, one field to a line
  // in a box that scrolls (wave 1).
  // The reports sit in a fold, closed until a person opens it, under the summary that says what they hold (big move C).
  it("folds the reports under Show the report, closed", async () => {
    host({ ...on, enabled: true, off_because: undefined, last_sent_at: new Date(Date.now() - 3 * 3600_000).toISOString(), last_report: asSent });
    render(<TelemetrySettings />);
    const button = await screen.findByRole("button", { name: S.telemetryShow }); // the one fold (#426)
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const fold = button.closest("[data-disclosure]") as HTMLElement;
    expect(within(fold).getAllByText(pretty(asSent), { ...asIs, ignore: false })).toHaveLength(2);
  });

  it("sums up what is sent, how often and when last, above the reports in a scroll box", async () => {
    host({ ...on, enabled: true, off_because: undefined, last_sent_at: new Date(Date.now() - 3 * 3600_000).toISOString(), last_report: asSent });
    render(<TelemetrySettings />);
    expect(await screen.findByText(S.telemetrySummary)).toBeTruthy();
    expect(screen.getByText(S.telemetryLastSent.replace("<when>", "3 hours ago"))).toBeTruthy();
    const box = screen.getAllByText(pretty(asSent), asIs)[0]!;
    expect(box.className.split(" ")).toEqual(expect.arrayContaining(["overflow-auto", "max-h-80"]));
    cleanup();
    host({ ...on, enabled: true, off_because: undefined, last_sent_at: null, last_report: null });
    render(<TelemetrySettings />);
    expect(await screen.findByText(S.telemetrySummary)).toBeTruthy();
    expect(screen.getAllByText(S.telemetryNotSent)).toHaveLength(1);
  });

  it("is an admin's page: a member sees no Telemetry tab and the page never calls the routes", async () => {
    window.location.hash = "#/settings/telemetry";
    const calls = host(on, fleet, prefs.preferences_member);
    render(<Settings />);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/preferences")).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("link", { name: "Telemetry" })).toBeNull();
    expect(telemetryCalls(calls)).toEqual([]);
  });
});

describe("the report as sent", () => {
  it("shows each report's fields in the order and with the values the host's strings hold, one to a line", async () => {
    // the host answers each report as a string of the send's bytes: its keys keep their order, its values theirs
    const next = '{"version":"v0.9.0", "apps":7,"checks":{"passed":12,  "advisory":1,"blocked":3}}';
    const last = '{"apps": 6,"version":"v0.9.0"}';
    host({ ...on, enabled: true, off_because: undefined, report: next, last_sent_at: "2026-11-12T09:00:00Z", last_report: last });
    render(<TelemetrySettings />);
    const exact = { normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }) }; // every space, as drawn
    await screen.findByText('{\n  "version": "v0.9.0",\n  "apps": 7,\n  "checks": {\n    "passed": 12,\n    "advisory": 1,\n    "blocked": 3\n  }\n}', exact);
    expect(screen.getByText('{\n  "apps": 6,\n  "version": "v0.9.0"\n}', exact)).toBeTruthy();
  });

  it("shows a report it can't read as JSON as the host's string holds it", async () => {
    host({ ...on, enabled: true, off_because: undefined, report: "not json", last_sent_at: null, last_report: null });
    render(<TelemetrySettings />);
    expect(await screen.findByText("not json")).toBeTruthy();
  });
});
