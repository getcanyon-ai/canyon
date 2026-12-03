import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ago, stamp, until } from "../ui/Age";
import { SESSIONS } from "../strings";
import { Sessions } from "./OrgSettings";

const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response;
const row = (id: string, flow: string, extra: Record<string, unknown> = {}) => ({ id, flow, created_at: "2026-11-20T09:00:00Z", last_seen_at: null, expires_at: "2026-11-20T21:00:00Z", current: false, ...extra });

function server(sessions: unknown[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/v1/sessions") return answer(200, { sessions });
    if (init?.method === "DELETE" && url.startsWith("/api/v1/sessions/")) return answer(204, null);
    return answer(404, { error: "not_found", message: "no such route" });
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
}

afterEach(() => { vi.unstubAllGlobals(); });

// Settings › Agents' sessions list (contracts/routes.md, Sessions): how each signed in, an MCP client by its
// name, and Disconnect on each but the reader's own browser session, which keeps Sign out; Person is an admin's column.
describe("the sessions list", () => {
  it("names each session's way in, marks the reader's own, and disconnects one by its digest", async () => {
    const sent = server([row("ses_0000000000000001", "oauth", { client: "Claude Code" }), row("ses_0000000000000002", "device"), row("ses_0000000000000003", "browser", { current: true })]);
    render(<Sessions admin={false} />);
    const list = await screen.findByRole("region", { name: "Sign-ins" });
    expect(within(list).getByText(SESSIONS.line)).toBeDefined();
    expect(within(list).getByText("Claude Code (MCP)")).toBeDefined();
    expect(within(list).getByText(SESSIONS.flow.device)).toBeDefined();
    expect(within(list).getByText(SESSIONS.current)).toBeDefined();
    expect(within(list).queryByText(SESSIONS.person)).toBeNull();
    expect(within(list).getAllByRole("button", { name: /^Disconnect/ })).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Disconnect ses_0000000000000001" }));
    // A disconnect ends someone's access, so it asks first, saying what stops, and Cancel sends nothing (D16).
    const ask = within(within(list).getByRole("group", { name: "Disconnect this Claude Code (MCP) session?" }));
    expect(ask.getByText(SESSIONS.disconnectMeans)).toBeDefined();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect(sent()).not.toContain("DELETE /api/v1/sessions/ses_0000000000000001");
    fireEvent.click(within(list).getByRole("button", { name: "Disconnect ses_0000000000000001" }));
    fireEvent.click(within(within(list).getByRole("group", { name: "Disconnect this Claude Code (MCP) session?" })).getByRole("button", { name: SESSIONS.disconnect }));
    await waitFor(() => expect(sent()).toContain("DELETE /api/v1/sessions/ses_0000000000000001"));
  });

  // On a phone a row is two lines (#100's review): how and whether it is this one, over when it began, was last used and
  // ends, with Disconnect beside them; the table's columns are a wide screen's.
  it("says each session in two lines for a narrow screen", async () => {
    server([row("ses_0000000000000003", "browser", { current: true, last_seen_at: "2026-11-20T10:00:00Z" })]);
    render(<Sessions admin={false} />);
    const list = await screen.findByRole("region", { name: "Sign-ins" });
    const said = (text: string) => [...list.querySelectorAll("span")].some((one) => one.textContent === text);
    expect(said(`${SESSIONS.flow.browser} · ${SESSIONS.current.toLowerCase()}`)).toBe(true);
    expect(within(list).getByText(`${SESSIONS.since} ${ago("2026-11-20T09:00:00Z")} · ${SESSIONS.lastUsed.toLowerCase()} ${ago("2026-11-20T10:00:00Z")} · ${SESSIONS.expires.toLowerCase()} ${until("2026-11-20T21:00:00Z")}`)).toBeDefined();
  });

  // Each time reads how long ago, or how long until it ends, on one line, with its date and time on hover (#415); an
  // address too long for its column is cut short, whole on hover.
  it("says each time relative to now, on one line, with the date on hover", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T11:00:00Z"));
    try {
      const email = "a-very-long-address-for-one-person@claims-and-underwriting.meridian.example";
      server([row("ses_0000000000000005", "device", { last_seen_at: "2026-11-20T10:55:00Z", person: { display: "Ada", email } })]);
      render(<Sessions admin />);
      const list = await screen.findByRole("region", { name: "Sign-ins" });
      const cells = [...list.querySelectorAll("tbody tr:first-child td")] as HTMLElement[];
      const at = (text: string) => cells.find((cell) => cell.textContent === text);
      for (const [text, when] of [["2 hours ago", "2026-11-20T09:00:00Z"], ["5 minutes ago", "2026-11-20T10:55:00Z"], ["in 10 hours", "2026-11-20T21:00:00Z"]] as const) {
        const cell = at(text);
        expect(cell, text).toBeDefined();
        expect(cell!.className).toContain("whitespace-nowrap");
        expect(cell!.querySelector(`[title="${stamp(when)}"]`) ?? (cell!.getAttribute("title") === stamp(when) ? cell : null)).not.toBeNull();
      }
      // A gap after every column but the last, so a long "How" never runs into "Since".
      for (const cell of cells.slice(0, -1)) expect(cell.className, cell.textContent ?? "").toMatch(/(^| )pr-\d/);
      const person = within(list).getByText(email);
      expect(person.className).toContain("truncate");
      expect(person.getAttribute("title")).toBe(email);
    } finally {
      vi.useRealTimers();
    }
  });

  // D16: the question stands beside the control. With many sessions, a question under the table was off-screen and the
  // click read as doing nothing (#297): it stands at the pressed row, takes the keyboard, and Cancel or Escape hands the
  // keyboard back to that row's Disconnect. A refusal is said in the question, which stays.
  it("asks at the row whose Disconnect was pressed, and gives the keyboard back to it", async () => {
    const many = Array.from({ length: 15 }, (_, i) => row(`ses_00000000000000${String(i + 10)}`, "device"));
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/sessions") return answer(200, { sessions: many });
      if (init?.method === "DELETE") return answer(500, { error: "internal", message: "the session could not be ended" });
      return answer(404, { error: "not_found", message: "no such route" });
    });
    vi.stubGlobal("fetch", fetch);
    render(<Sessions admin={false} />);
    const list = await screen.findByRole("region", { name: "Sign-ins" });
    const pressed = within(list).getByRole("button", { name: "Disconnect ses_0000000000000014" });
    const name = `Disconnect this ${SESSIONS.flow.device} session?`;
    for (const leave of [(ask: HTMLElement) => fireEvent.click(within(ask).getByRole("button", { name: "Cancel" })),
      (ask: HTMLElement) => fireEvent.keyDown(ask, { key: "Escape" })]) {
      fireEvent.click(pressed);
      const ask = within(list).getByRole("group", { name });
      expect(ask.closest("tr")?.previousElementSibling).toBe(pressed.closest("tr")); // under its own row, inside the table
      expect(document.activeElement).toBe(within(ask).getByRole("button", { name: SESSIONS.disconnect }));
      leave(ask);
      expect(within(list).queryByRole("group")).toBeNull();
      expect(document.activeElement).toBe(pressed);
    }
    fireEvent.click(pressed);
    fireEvent.click(within(within(list).getByRole("group", { name })).getByRole("button", { name: SESSIONS.disconnect }));
    expect(await within(within(list).getByRole("group", { name })).findByText("the session could not be ended")).toBeDefined();
  });

  it("shows an admin whose each session is", async () => {
    server([row("ses_0000000000000004", "browser", { person: { display: "Gina Ruiz", email: "gina@meridian.example" } })]);
    render(<Sessions admin />);
    const list = await screen.findByRole("region", { name: "Sign-ins" });
    expect(within(list).getByText(SESSIONS.person)).toBeDefined();
    expect(within(list).getByText("gina@meridian.example")).toBeDefined();
  });
});
