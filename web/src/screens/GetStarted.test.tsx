import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GettingStarted } from "../api";
import { GET_STARTED as G, SAVE } from "../strings";
import { RailContext } from "../ui/Rail";
import { GetStarted, GetStartedCard } from "./GetStarted";

// The contract's samples (contracts/testdata/getting-started/meridian.json): an admin's on Kubernetes, three of six
// required steps done; a member's, dismissed, one of four.
const golden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/getting-started/meridian.json"), "utf8")) as { admin: GettingStarted; member: GettingStarted };

// The host answers GET with read and each PUT with read after it, recording the bodies sent.
function host(read: GettingStarted) {
  let now = read;
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/v1/getting-started" && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { dismissed?: boolean; rules_checked?: boolean };
      sent.push(body);
      now = { dismissed: body.dismissed ?? now.dismissed, steps: now.steps.map((step) => (step.id === "rules" && body.rules_checked !== undefined ? { ...step, done: body.rules_checked } : step)) };
    }
    return { ok: true, status: 200, json: async () => now } as unknown as Response;
  }));
  return sent;
}
const page = (admin: boolean) => render(<RailContext value={{ org: null, viewer: null, admin }}><GetStarted /></RailContext>);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Get started", () => {
  // An admin's page: the heading counts the required steps done, the optional ones under their own heading; each step a
  // link to where it is done, a check and Done beside one that is; AI review a line saying who turns it on, never a link.
  it("lists an admin's steps, counts the required ones and links each to where it is done", async () => {
    host(golden.admin);
    page(true);
    expect(await screen.findByRole("heading", { name: G.title, level: 1 })).toBeDefined();
    expect(screen.getByText(G.aboutAdmin)).toBeDefined();
    const list = within(screen.getByRole("region", { name: "Get Canyon ready · 3 of 6" }));
    const link = (step: keyof typeof G.steps) => list.getByRole("link", { name: new RegExp(`^${G.steps[step]}`) }).getAttribute("href");
    expect([link("add_team"), link("front_door"), link("connect_agent"), link("first_app"), link("rules")]).toEqual(["#/settings/people", "#/settings/hosting", "#/connect", "#/connect", "#/guardrails/rules"]);
    expect(list.getByRole("link", { name: `${G.steps.add_team} ${G.done}` })).toBeDefined(); // done, said with the check
    expect(list.queryByRole("link", { name: new RegExp(G.steps.ai_review) })).toBeNull();
    expect(list.getByText(G.aiReviewWho)).toBeDefined();
    expect(list.getByRole("link", { name: G.aiReviewDocs }).getAttribute("href")).toBe("https://www.getcanyon.ai/docs/org/set-up/#the-ai-model");
    const optional = within(screen.getByRole("region", { name: G.optional }));
    expect(optional.getAllByRole("link").map((one) => one.getAttribute("href"))).toEqual(["#/settings/notifications", "#/settings/github", "#/settings/people"]);
  });

  // These are fine is the org's tick on its rules, an admin's: a choice, saved as it is made, Saved., and Undo takes it back.
  it("ticks Check your rules on These are fine, says Saved., and Undo takes it back", async () => {
    const sent = host(golden.admin);
    page(true);
    fireEvent.click(await screen.findByRole("button", { name: G.rulesFine }));
    await waitFor(() => expect(sent).toEqual([{ rules_checked: true }]));
    expect(await screen.findByRole("region", { name: "Get Canyon ready · 4 of 6" })).toBeDefined();
    expect(screen.getByText(SAVE.saved)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent).toEqual([{ rules_checked: true }, { rules_checked: false }]));
    expect(await screen.findByRole("region", { name: "Get Canyon ready · 3 of 6" })).toBeDefined();
  });

  // Dismiss is the reader's own, saved as it is made: on the page, Show it again then takes it back; on the fleet's card,
  // Saved. and Undo stand in the card's place.
  it("dismisses for the reader: Show it again on the page, Saved. and Undo on the card", async () => {
    const sent = host(golden.admin);
    page(true);
    expect(G.dismiss).toBe("Hide this checklist"); // what it does, said (#415)
    expect(G.steps.notifications).toBe("Choose where Canyon sends alerts");
    fireEvent.click(await screen.findByRole("button", { name: G.dismiss }));
    await waitFor(() => expect(sent).toEqual([{ dismissed: true }]));
    fireEvent.click(await screen.findByRole("button", { name: G.showAgain }));
    await waitFor(() => expect(sent).toEqual([{ dismissed: true }, { dismissed: false }]));
    cleanup();
    const card = host(golden.admin);
    render(<GetStartedCard />);
    fireEvent.click(await screen.findByRole("button", { name: G.dismiss }));
    expect(await screen.findByText(SAVE.saved)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(card).toEqual([{ dismissed: true }, { dismissed: false }]));
    expect(await screen.findByRole("region", { name: "Get Canyon ready · 3 of 6" })).toBeDefined();
    cleanup();
    const again = host(golden.member);
    page(false);
    expect(await screen.findByText(G.aboutMember)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: G.showAgain }));
    await waitFor(() => expect(again).toEqual([{ dismissed: false }]));
  });

  // A member's: their four required steps and Share it under Optional, each a link; no These are fine, which is an admin's.
  it("lists a member's steps, with no These are fine", async () => {
    host({ ...golden.member, dismissed: false });
    page(false);
    const list = within(await screen.findByRole("region", { name: "Start deploying · 1 of 4" }));
    expect(list.getAllByRole("link").map((one) => one.getAttribute("href"))).toEqual(["#/connect", "#/connect", "#/fleet", "#/fleet"]);
    expect(within(screen.getByRole("region", { name: G.optional })).getByRole("link", { name: G.steps.share }).getAttribute("href")).toBe("#/fleet");
    expect(screen.queryByRole("button", { name: G.rulesFine })).toBeNull();
  });

  // The fleet's card: the same checklist while it is incomplete and not dismissed, nothing once it is either.
  it("draws the card while incomplete and not dismissed, and nothing otherwise", async () => {
    host(golden.admin);
    const { unmount } = render(<GetStartedCard />);
    expect(await screen.findByRole("region", { name: "Get Canyon ready · 3 of 6" })).toBeDefined();
    unmount();
    host(golden.member);
    const { container } = render(<GetStartedCard />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });
});
