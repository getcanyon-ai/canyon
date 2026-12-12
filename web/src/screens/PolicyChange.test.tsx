import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Blocked, Policy, PolicyChange, PolicyState } from "../api";
import { Impact, type Flow } from "./PolicyChange";

// What a change's preview knows, in words that claim no more (the expert review): would_block names the apps a target of
// blocking would hold, from their latest review, and unchecked the apps whose latest review ran with the rule off
// (contracts/routes.md, the policies row). It says nothing of what a looser rule lets through, nor of a rule judged when
// an app is promoted, which no review holds.
const said = (rule: Partial<Policy>, change: PolicyChange | undefined, wouldBlock: Blocked[] | null = [], unchecked?: string[]) => {
  const policy = { id: "sql.string-concat", name: "No hand-built SQL", state: "off" as PolicyState, ...rule } as Policy;
  const preview = wouldBlock === null ? null : { would_block: wouldBlock, ...(unchecked === undefined ? {} : { unchecked }) };
  const flow = { of: () => (change === undefined ? undefined : { rule: policy, change, preview }) } as unknown as Flow;
  const { container, unmount } = render(<Impact flow={flow} rule={policy} today={change === undefined ? (preview ?? { would_block: [] }) : undefined} />);
  const text = container.textContent;
  unmount();
  return text;
};
const NONE = "No app is affected today.";
const PROMOTED = "Canyon checks this rule when an app is promoted, so it can't say which apps this affects.";
const LOOSER = "Canyon doesn't check which apps this lets through.";
const WARNS = "A rule set to Warn blocks no app.";

describe("a rule change's impact", () => {
  it("says no app is affected only where the preview read one that could be", () => {
    expect(said({ state: "advisory" }, { state: "blocking" })).toBe(NONE);
    expect(said({ production: "advisory" }, { production: "blocking" })).toBe(NONE);
    expect(said({}, { production: "blocking" })).toBe(NONE); // an app whose review had it off is named, at 0 findings
    expect(said({ state: "blocking" }, undefined)).toBe(NONE);
  });
  // #155: the server says which apps' latest review ran with the rule off, whatever the rule is now: Off, or saved
  // Advisory with no review since. The page never reads it from the rule's state.
  it("says it isn't known for the apps no review checked, and that no other app is affected", () => {
    expect(said({}, { state: "blocking" }, [], ["claims-portal"])).toBe("Canyon can't tell yet whether this affects 1 app: its latest review ran while this rule was Off. No other app is affected today.");
    expect(said({ state: "advisory" }, { state: "blocking" }, [], ["claims-portal", "ledger"])).toBe("Canyon can't tell yet whether this affects 2 apps: their latest review ran while this rule was Off. No other app is affected today.");
    expect(said({ state: "advisory" }, { state: "blocking", production: "blocking" }, [], ["ledger"])).toBe("Canyon can't tell yet whether this affects 1 app: its latest review ran while this rule was Off. No other app is affected today.");
  });
  it("says what it knows once every app is reviewed with the rule on", () => {
    expect(said({ state: "advisory" }, { state: "blocking" })).toBe(NONE);
    expect(said({}, { state: "blocking" }, [{ project: "claims-portal", name: "Claims portal", findings: 2 }])).toBe("1 app could not reach preview today: Claims portal");
  });
  it("says what is known and how many apps aren't, when some were reviewed since and some not", () => {
    expect(said({ state: "advisory" }, { state: "blocking" }, [{ project: "claims-portal", name: "Claims portal", findings: 2 }], ["ledger", "quote-engine"]))
      .toBe("1 app could not reach preview today: Claims portal. Canyon can't tell yet whether this affects 2 more apps: their latest review ran while this rule was Off.");
  });
  it("names before production an app whose review had the rule off among those it holds, as the server does", () => {
    expect(said({ production: "advisory" }, { production: "blocking" }, [{ project: "ledger", name: "Ledger", findings: 0 }])).toBe("1 app could not promote today: Ledger");
  });
  it("says it isn't known for a rule judged when an app is promoted, on or off, changed or not", () => {
    for (const id of ["prod.clean-gate", "prod.human-approval", "stack.blessed", "owner.required"]) {
      for (const state of ["off", "advisory"] as const) expect(said({ id, state }, { state: "blocking" })).toBe(PROMOTED);
      expect(said({ id, state: "blocking" }, undefined)).toBe(PROMOTED);
    }
  });
  it("knows the two such rules the preview reads now", () => {
    for (const id of ["platform.known-vuln", "prod.egress-allowed"]) expect(said({ id }, { state: "blocking" })).toBe(NONE);
  });
  it("says what a looser rule's preview doesn't check, and never that it blocks no app: it may still, before production", () => {
    expect(said({ state: "blocking" }, { state: "advisory" })).toBe(LOOSER);
    expect(said({ state: "advisory" }, { state: "off" })).toBe(LOOSER);
    expect(said({ state: "blocking", production: "blocking" }, { state: "off" })).toBe(LOOSER);
  });
  it("says a rule that comes to warn blocks nothing", () => {
    expect(said({}, { state: "advisory" })).toBe(WARNS);
  });
  // #330: what a rule holds names the gate its preview judges, as the row the rule is in says it: before preview it keeps
  // a version out of preview, before production it stops a promotion, and a preview of both gates names both.
  it("names the gate it would hold apps at: preview, production, or both", () => {
    const one = [{ project: "claims-portal", name: "Claims portal", findings: 2 }];
    expect(said({ state: "advisory" }, { state: "blocking" }, one)).toBe("1 app could not reach preview today: Claims portal");
    expect(said({ state: "advisory" }, { production: "blocking" }, one)).toBe("1 app could not promote today: Claims portal");
    expect(said({ state: "advisory" }, { state: "blocking", production: "blocking" }, one)).toBe("1 app could not reach preview or production today: Claims portal");
    expect(said({ id: "platform.known-vuln", state: "advisory" }, { state: "blocking" }, one)).toBe("1 app could not promote today: Claims portal"); // a go-live rule's state is production's
    expect(said({ state: "blocking" }, undefined, one)).toBe("1 app could not reach preview today: Claims portal"); // today, before preview alone
    expect(said({ state: "blocking", production: "blocking" }, undefined, one)).toBe("1 app could not reach preview or production today: Claims portal"); // and placed before production
    // #493: only a gate it blocks in holds an app; warning before preview, it holds them from production alone.
    expect(said({ state: "advisory", production: "blocking" }, undefined, one)).toBe("1 app could not promote today: Claims portal");
    expect(said({ state: "blocking" }, { state: "off", production: "blocking" }, one)).toBe("1 app could not promote today: Claims portal");
  });

  // Many apps keep the question short (#327): the first five by name, then how many more, and Show all names every one
  // in place; five or fewer are all named, with nothing to show.
  it("names the first five apps and how many more, and shows them all on asking", () => {
    const apps = Array.from({ length: 265 }, (_, at) => ({ project: `app-${String(at + 1).padStart(3, "0")}`, name: `App ${String(at + 1).padStart(3, "0")}`, findings: 1 }));
    const policy = { id: "sql.string-concat", name: "No hand-built SQL", state: "off" as PolicyState } as Policy;
    const flow = { of: () => ({ rule: policy, change: { state: "blocking" }, preview: { would_block: apps } }) } as unknown as Flow;
    const { container } = render(<Impact flow={flow} rule={policy} />);
    expect(container.textContent).toBe("265 apps could not reach preview today: App 001, App 002, App 003, App 004, App 005 and 260 more Show all 265");
    fireEvent.click(screen.getByRole("button", { name: "Show all 265" }));
    expect(container.textContent).toBe(`265 apps could not reach preview today: ${apps.map((app) => app.name).join(", ")}`);
    expect(screen.queryByRole("button")).toBeNull();
    const five = apps.slice(0, 5);
    expect(said({ state: "advisory" }, { state: "blocking" }, five)).toBe("5 apps could not reach preview today: App 001, App 002, App 003, App 004, App 005");
    expect(said({ state: "advisory" }, { state: "blocking" }, apps.slice(0, 6), ["x", "y"]))
      .toBe("6 apps could not reach preview today: App 001, App 002, App 003, App 004, App 005 and 1 more Show all 6. Canyon can't tell yet whether this affects 2 more apps: their latest review ran while this rule was Off.");
  });
});
