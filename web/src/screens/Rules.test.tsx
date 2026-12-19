import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stamp } from "../ui/Age";
import { GO_LIVE, type Blocked, type CustomRule, type DryRunApp, type Policy, type PolicyChange, type PolicyState, type Preferences } from "../api";
import { APPROVAL, RULES, S } from "../strings";
import { slugOf } from "./CustomRules";
import { POLICY_MEANING, Rules } from "./Rules";

// Every rule, state, project and sentence here comes from the contract samples at runtime.
type Apply = { rule: string; request: PolicyChange & { grace_days?: number }; response: { policy: Policy; would_block: Blocked[] } };
const golden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/policies/meridian.json"), "utf8")) as {
  policies: { policies: Policy[] };
  preview: { rule: string; request: { state: PolicyState }; response: { would_block: Blocked[]; unchecked: string[] } };
  apply: { rule: string; request: { state: PolicyState }; response: { policy: Policy; would_block: Blocked[] } };
  member: { error: string; message: string };
  custom_rules: { custom_rules: CustomRule[] };
  custom_rule_put: { slug: string; request: { name: string; instructions: string }; response: { custom_rule: CustomRule } };
  custom_rule_dry_run: { slug: string; response: { rule: string; version: number; apps: DryRunApp[] } };
  no_model: { rule: string; request: { state: PolicyState }; response: { error: string; message: string } };
  production_apply: Apply;
  production_scheduled: Apply;
  production_no_model: { rule: string; request: PolicyChange; response: { error: string; message: string } };
  app_policy_put: { project: string; rule: string; response: { policy: Policy } };
};
const prefs = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/guardrails/preferences.json"), "utf8")) as { preferences_admin: Preferences; preferences_member: Preferences };
// A real Node build's buildpacks (the executor contract's claims-portal), and Canyon's buildpack table (#427).
const executorGolden = JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/executor/claims-portal.json"), "utf8")) as { build_result: { buildpacks: unknown[] } };
const table = readFileSync(join(import.meta.dirname, "../../../executor/buildpacks.json"), "utf8");
const record = prefs.preferences_admin;
const POLICIES = "/api/v1/policies";
const CUSTOM = "/api/v1/custom-rules";
const PREFS = "/api/v1/preferences";
const WORD = { off: "Off", advisory: "Warn", blocking: "Block" } as const;
// Every route needs sign-in: Advisory before preview, the rule the samples preview and apply at Blocking.
const rule = golden.policies.policies.find((one) => one.id === golden.preview.rule)!;
const RULE = `${POLICIES}/${rule.id}`;
// Dependencies: Advisory before preview, the rule the samples place before production.
const deps = golden.policies.policies.find((one) => one.id === golden.production_apply.rule)!;
const DEPS = `${POLICIES}/${deps.id}`;
const impact = golden.production_apply.response.would_block;
const scheduled = golden.policies.policies.find((one) => one.scheduled !== undefined)!;
// The sample preview's line: the apps it would hold, then how many more no review checked with the rule on (#155).
const { would_block: held, unchecked } = golden.preview.response;
const IMPACT = `${held.length} apps could not reach preview today: ${held.map((one) => one.name).join(", ")}. `
  + `Canyon can't tell yet whether this affects ${unchecked.length} more app${unchecked.length === 1 ? "" : "s"}: ${unchecked.length === 1 ? "its" : "their"} latest review ran while this rule was Off.`;
const DEPS_IMPACT = `${impact.length} app could not promote today: ${impact.map((one) => one.name).join(", ")}`;

// The server answers "<METHOD> <url>" from a table and 404s anything else; the reader lists every request as
// "<METHOD> <url>", with its body when it has one. A preview of any rule the table doesn't name blocks no app.
type Answer = { status?: number; body: unknown };
function server(routes: Record<string, Answer | ((asked: unknown) => Answer | Promise<Answer>)>) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const named = routes[`${init?.method} ${url}`];
    const route = named ?? (init?.method === "PUT" && url.startsWith(`${POLICIES}/`) && !url.includes("?") ? { body: { would_block: [] } } : { status: 404, body: { error: "not_found" } });
    const { status = 200, body } = typeof route === "function" ? await route(init?.body === undefined ? undefined : JSON.parse(String(init.body))) : route;
    return { ok: status < 300, status, json: async () => body } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url, init]) => [`${init?.method} ${url}`, init?.body].filter(Boolean).join(" "));
}
const routes = {
  [`GET ${POLICIES}`]: { body: golden.policies },
  [`GET ${CUSTOM}`]: { body: { custom_rules: [] } },
  [`GET ${PREFS}`]: { body: record },
  ["GET /api/v1/playbooks"]: { body: { playbooks: [] } },
  [`PUT ${RULE}`]: { body: golden.preview.response },
  [`PUT ${RULE}?apply=true`]: { body: golden.apply.response },
  [`PUT ${DEPS}`]: { body: { would_block: impact } },
  [`PUT ${DEPS}?apply=true`]: { body: golden.production_apply.response },
};
// The GET read with one rule replaced, as another sample answers it.
const reading = (policy: Policy) => ({ body: { policies: golden.policies.policies.map((one) => (one.id === policy.id ? policy : one)) } });
// One answer per call, in order: only where the calls' order is the test's own.
const queue = (...answers: Answer[]) => () => answers.shift()!;
// A rule's previews answered by what each asks, never by which came first: the row's preview of today, which an
// effect sends, may go out before or after a control's change, as the scheduler runs it (#317). `refused` answers the
// change it names, `asked` every other.
const refuse = (change: PolicyChange, refused: Answer, asked: Answer = { body: { would_block: [] } }) => (body: unknown) =>
  JSON.stringify(body) === JSON.stringify(change) ? refused : asked;
const applied = (sent: () => string[]) => sent().filter((one) => one.includes("?apply=true"));
const previewed = (sent: () => string[], url: string) => sent().filter((one) => one.startsWith(`PUT ${url} `));

type Gate = "Before preview" | "Before production";
const gate = (name: Gate) => within(screen.getByRole("region", { name }));
const row = (name: Gate, label: string) => within(gate(name).getByRole("region", { name: label }));
// A rule in both gates is named for the gate in its second.
const there = (name: string) => `${name}, before production`;
const choose = (name: Gate, label: string, state: PolicyState) =>
  fireEvent.click(within(gate(name).getByRole("radiogroup", { name: label })).getByRole("radio", { name: WORD[state] }));
const shown = (name: Gate, label: string) =>
  (within(gate(name).getByRole("radiogroup", { name: label })).getAllByRole("radio") as HTMLInputElement[]).find((one) => one.checked)?.value;
// "Also before production" is a checkbox (#118), ticked while the rule is there: a click places it or takes it out.
const place = (name: string) => row("Before preview", name).getByRole("checkbox", { name: `Also before production: ${name}` }) as HTMLInputElement;
// The question a change asks under its rule's row (D16), and its buttons.
const question = (name: Gate, label: string, rule: string) => within(row(name, label).getByRole("group", { name: RULES.ask.replace("<rule>", rule) }));
const asking = (name: Gate, label: string, rule: string) => row(name, label).findByRole("group", { name: RULES.ask.replace("<rule>", rule) }).then((one) => within(one));
const drawn = async (props: { record?: Preferences; adopt?: (row: Preferences) => void } = {}) => {
  const view = render(<Rules record={props.record ?? record} adopt={props.adopt ?? (() => undefined)} />);
  await screen.findByRole("region", { name: "Before preview" });
  return view;
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("Guardrails › Rules", () => {
  it("draws the two gates in order, every rule before preview at its state, and the go-live rules only before production", async () => {
    server(routes);
    await drawn();
    const stages = within(screen.getByRole("list", { name: "Stages" })).getAllByRole("listitem");
    expect(stages.map((one) => [...one.children].map((part) => part.textContent))).toEqual([["Upload", "agent or person"], ["Preview", "agents deploy"], ["Production", "people promote"]]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((one) => one.textContent)).toEqual(["Before preview", "Before production", "Custom rules"]);
    expect(gate("Before preview").getByText(S.beforePreview)).toBeDefined();
    expect(gate("Before production").getByText("Checked when someone promotes, in Canyon or through an agent. A rule set to Block stops the promotion.")).toBeDefined();
    const gates = { "Before preview": gate("Before preview"), "Before production": gate("Before production") };
    fireEvent.click(gates["Before preview"].getByRole("button", { name: new RegExp(`^${RULES.otherScanners}`) })); // the scanners' leftovers, folded
    for (const one of golden.policies.policies) {
      const where = GO_LIVE.some((id) => id === one.id) ? "Before production" : "Before preview";
      const other = where === "Before preview" ? "Before production" : "Before preview";
      const control = within(gates[where].getByRole("radiogroup", { name: one.name }));
      expect((control.getAllByRole("radio") as HTMLInputElement[]).find((radio) => radio.checked)?.value).toBe(one.state);
      expect(gates[other].queryByRole("region", { name: one.name })).toBeNull();
    }
    // Every rule has one control a gate, the scanners' among them: Scanners is setup alone (#277).
    expect(gates["Before preview"].getByRole("radiogroup", { name: "Trivy's findings" })).toBeDefined();
    expect(row("Before preview", rule.name).getByText(POLICY_MEANING[rule.id]!)).toBeDefined();
    const when = stamp(scheduled.scheduled!.effective_at);
    expect(screen.getByText(`Becomes ${WORD[scheduled.scheduled!.state]} on ${when}`)).toBeDefined();
    // D16: no save bar, and no question before a control is used.
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
  });

  // Before production starts far below the fold (#118): a line under the tabs links both gates, each with how many rules it
  // lists, and takes the reader there.
  it("links both gates with how many rules each lists", async () => {
    server(routes);
    await drawn();
    const line = within(screen.getByRole("navigation", { name: "Gates" }));
    const goLive = golden.policies.policies.filter((one) => GO_LIVE.some((id) => id === one.id)).length;
    for (const [name, listed] of [["Before preview", golden.policies.policies.length - goLive], ["Before production", goLive]] as const) {
      const scrolled = vi.fn();
      Element.prototype.scrollIntoView = scrolled;
      try {
        fireEvent.click(line.getByRole("button", { name: `${name} (${listed})` }));
        expect(scrolled.mock.contexts).toEqual([screen.getByRole("region", { name })]);
        expect(document.activeElement).toBe(screen.getByRole("region", { name }));
      } finally { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; }
    }
  });

  // What a rule blocks today, before anything is changed: the server's preview of the rule at its own state, said on its
  // row only once it keeps an app out (#118), in the words a change's preview uses.
  it("says what a rule blocks today on its own row, and nothing on a row that blocks no app", async () => {
    const sent = server(routes);
    await drawn();
    expect(await row("Before preview", rule.name).findByText(IMPACT)).toBeDefined();
    expect(previewed(sent, RULE)).toEqual([`PUT ${RULE} ${JSON.stringify({ state: rule.state })}`]);
    expect(applied(sent)).toHaveLength(0);
    expect(screen.queryByText("No app is affected today.")).toBeNull();
  });

  // #493: a rule that warns before preview and blocks before production holds its apps from production alone, as its
  // preview counts them: its row says they could not promote, never that they could not reach preview.
  it("says a rule that blocks only before production held its apps from promoting today", async () => {
    const placed = { ...deps, state: "advisory" as const, production: "blocking" as const };
    const sent = server({ ...routes, [`GET ${POLICIES}`]: reading(placed) });
    await drawn();
    expect(await row("Before preview", deps.name).findByText(DEPS_IMPACT)).toBeDefined();
    expect(previewed(sent, DEPS)).toEqual([`PUT ${DEPS} ${JSON.stringify({ state: "advisory", production: "blocking" })}`]);
  });

  // D16: a rule's change asks first, under its row, with what it would keep from production today; only its yes writes.
  it("a change asks first under its rule, with what it blocks, and writes nothing until Change now", async () => {
    const sent = server(routes);
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    expect(shown("Before preview", rule.name)).toBe(golden.preview.request.state); // the control shows what is asked
    const ask = await asking("Before preview", rule.name, rule.name);
    expect(await ask.findByText(IMPACT)).toBeDefined();
    expect(ask.getByText(`${rule.name}, ${WORD[rule.state]} → ${WORD[golden.preview.request.state]}`)).toBeDefined();
    expect(ask.getByText(RULES.tightens.preview)).toBeDefined();
    expect(ask.queryByText(RULES.loosens.preview)).toBeNull();
    expect(previewed(sent, RULE)).toContain(`PUT ${RULE} ${JSON.stringify(golden.preview.request)}`);
    expect(applied(sent)).toHaveLength(0);
    fireEvent.click(ask.getByRole("button", { name: RULES.now }));
    await waitFor(() => expect(applied(sent)).toEqual([`PUT ${RULE}?apply=true ${JSON.stringify(golden.apply.request)}`]));
    expect(await row("Before preview", rule.name).findByText("Saved.")).toBeDefined();
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
    expect(shown("Before preview", rule.name)).toBe(golden.apply.response.policy.state);
    choose("Before preview", rule.name, rule.state);
    expect(row("Before preview", rule.name).queryByText("Saved.")).toBeNull(); // a new change is not saved yet
  });

  it("a tightening may wait 14 days, which sends the grace", async () => {
    const sent = server(routes);
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    fireEvent.click(await (await asking("Before preview", rule.name, rule.name)).findByRole("button", { name: RULES.later }));
    await waitFor(() => expect(applied(sent)).toEqual([`PUT ${RULE}?apply=true ${JSON.stringify({ ...golden.preview.request, grace_days: 14 })}`]));
  });

  it("a loosening says what it lets through, and offers no grace", async () => {
    const loose = golden.policies.policies.find((one) => one.state === "blocking" && !GO_LIVE.some((id) => id === one.id))!;
    server(routes);
    await drawn();
    choose("Before preview", loose.name, "off");
    const ask = await asking("Before preview", loose.name, loose.name);
    expect(await ask.findByText("Canyon doesn't check which apps this lets through.")).toBeDefined();
    expect(ask.getByText(RULES.loosens.preview)).toBeDefined();
    expect(await ask.findByRole("button", { name: RULES.now })).toBeDefined();
    expect(ask.queryByRole("button", { name: RULES.later })).toBeNull();
  });

  // An Advisory rule never held an app back, so turning it Off lets nothing through that was stopped: its question never
  // says apps will be able to reach the gate (#363).
  it("Advisory to Off says nothing gets through that was stopped", async () => {
    const warns = golden.policies.policies.find((one) => one.state === "advisory" && !GO_LIVE.some((id) => id === one.id))!;
    server(routes);
    await drawn();
    choose("Before preview", warns.name, "off");
    const ask = await asking("Before preview", warns.name, warns.name);
    expect(await ask.findByRole("button", { name: RULES.now })).toBeDefined(); // the preview answered
    expect(ask.queryByText(/will be able to reach/)).toBeNull();
  });

  // One question at a time: another rule's control puts the first back, and nothing collects to save together (D16).
  it("asks of one rule at a time: another rule's change puts the first back", async () => {
    const loose = golden.policies.policies.find((one) => one.state === "blocking" && !GO_LIVE.some((id) => id === one.id))!;
    const sent = server(routes);
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    await asking("Before preview", rule.name, rule.name);
    choose("Before preview", loose.name, "off");
    await asking("Before preview", loose.name, loose.name);
    expect(screen.getAllByRole("group", { name: /^Change "/ })).toHaveLength(1);
    expect(shown("Before preview", rule.name)).toBe(rule.state);
    expect(applied(sent)).toHaveLength(0);
  });

  it("Cancel, or Escape, puts the control back and sends nothing", async () => {
    const sent = server(routes);
    await drawn();
    for (const leave of [(ask: ReturnType<typeof within>) => fireEvent.click(ask.getByRole("button", { name: "Cancel" })),
      (ask: ReturnType<typeof within>) => fireEvent.keyDown(ask.getByRole("button", { name: "Cancel" }), { key: "Escape" })]) {
      choose("Before preview", rule.name, golden.preview.request.state);
      const ask = await asking("Before preview", rule.name, rule.name);
      await ask.findByRole("button", { name: RULES.now });
      const before = sent().length;
      leave(ask);
      expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
      expect(shown("Before preview", rule.name)).toBe(rule.state);
      expect(sent()).toHaveLength(before);
    }
    expect(applied(sent)).toHaveLength(0);
  });

  it("choosing a rule's own state again drops its question", async () => {
    server(routes);
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    await asking("Before preview", rule.name, rule.name);
    choose("Before preview", rule.name, rule.state);
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
  });

  it("holds its yes back until the preview has answered", async () => {
    const waiting: ((_: Answer) => void)[] = [];
    server({ ...routes, [`PUT ${RULE}`]: () => new Promise<Answer>((done) => { waiting.push(done); }) });
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    const ask = await asking("Before preview", rule.name, rule.name);
    const yes = ask.getByRole("button", { name: RULES.now }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    expect(ask.getByText("Checking…")).toBeDefined();
    expect(ask.queryByRole("button", { name: RULES.later })).toBeNull();
    for (const done of waiting) done({ body: golden.preview.response });
    await waitFor(() => expect((ask.getByRole("button", { name: RULES.now }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("a refused apply names its rule and keeps the question, to try again", async () => {
    const sent = server({ ...routes, [`PUT ${RULE}?apply=true`]: { status: 403, body: golden.member } });
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    fireEvent.click(await (await asking("Before preview", rule.name, rule.name)).findByRole("button", { name: RULES.now }));
    expect(await question("Before preview", rule.name, rule.name).findByText(`${rule.name}: ${golden.member.message}`)).toBeDefined();
    expect(applied(sent)).toHaveLength(1);
    expect(shown("Before preview", rule.name)).toBe(golden.preview.request.state);
  });

  it("a refused preview takes its change with it, and says the server's sentence after the rule's name", async () => {
    server({ ...routes, [`PUT ${RULE}`]: refuse(golden.preview.request, { status: 403, body: golden.member }, { body: golden.preview.response }) });
    await drawn();
    choose("Before preview", rule.name, golden.preview.request.state);
    expect(await row("Before preview", rule.name).findByText(`${rule.name}: ${golden.member.message}`)).toBeDefined();
    expect(shown("Before preview", rule.name)).toBe(rule.state);
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
  });

  it("a preview that fails after Cancel brings nothing back", async () => {
    let answer = (_: Answer) => {};
    server({ ...routes, [`PUT ${RULE}`]: queue({ body: golden.preview.response }, { body: golden.preview.response }) });
    await drawn();
    await row("Before preview", rule.name).findByText(IMPACT);
    server({ ...routes, [`PUT ${RULE}`]: () => new Promise<Answer>((done) => { answer = done; }) });
    choose("Before preview", rule.name, golden.preview.request.state);
    fireEvent.click((await asking("Before preview", rule.name, rule.name)).getByRole("button", { name: "Cancel" }));
    answer({ status: 500, body: { error: "internal", message: "the preview failed" } });
    await new Promise((done) => setTimeout(done, 0));
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
    expect(screen.queryByText(/the preview failed/)).toBeNull();
  });

  // Keeping the state in force supersedes the scheduled edit (contracts/routes.md, the policies row): asked like any
  // change, saved now only, and the row no longer says what it becomes.
  it("keeps the state in force instead of a scheduled change, with no grace offered", async () => {
    const SCHEDULED = `${POLICIES}/${scheduled.id}`;
    const sent = server({ ...routes, [`PUT ${SCHEDULED}?apply=true`]: { body: { policy: { ...scheduled, scheduled: undefined }, would_block: [] } } });
    await drawn();
    fireEvent.click(await screen.findByRole("button", { name: `Keep ${WORD[scheduled.state]}: ${scheduled.name}` }));
    const where = GO_LIVE.some((id) => id === scheduled.id) ? "Before production" : "Before preview";
    const ask = await asking(where, scheduled.name, scheduled.name);
    expect(ask.getByText(`${scheduled.name}, keep ${WORD[scheduled.state]}`)).toBeDefined();
    fireEvent.click(await ask.findByRole("button", { name: RULES.now }));
    expect(ask.queryByRole("button", { name: RULES.later })).toBeNull();
    await waitFor(() => expect(screen.queryByText(/^Becomes /)).toBeNull());
    expect(applied(sent)).toEqual([`PUT ${SCHEDULED}?apply=true ${JSON.stringify({ state: scheduled.state })}`]);
  });

  it("a checklist link lands on its rule's row, marked", async () => {
    server(routes);
    const scrolled = vi.fn(); // jsdom has no scrollIntoView; the stub is removed below
    Element.prototype.scrollIntoView = scrolled;
    try {
      window.location.hash = `#/guardrails/rules?rule=${rule.id}`;
      await drawn();
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
      const target = gate("Before preview").getByRole("region", { name: rule.name });
      expect(scrolled.mock.contexts[0]).toBe(target);
      expect(screen.getAllByRole("region").filter((one) => one.getAttribute("aria-current") === "true")).toEqual([target]);
    } finally { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; }
  });

  it("an admin ticks Dependencies before production, sets it Blocking there, and changes it: one PUT naming that gate", async () => {
    const sent = server(routes);
    await drawn();
    fireEvent.click(place(deps.name));
    // It goes there at its state before preview, named for that gate, and its question stands in that row. Advisory blocks
    // nothing there, so nothing waits 14 days (#330).
    expect(shown("Before production", there(deps.name))).toBe(deps.state);
    const placed = await asking("Before production", there(deps.name), deps.name);
    await placed.findByRole("button", { name: RULES.now });
    expect(placed.queryByRole("button", { name: RULES.later })).toBeNull();
    expect(gate("Before production").queryByRole("radiogroup", { name: deps.name })).toBeNull();
    choose("Before production", there(deps.name), golden.production_apply.request.production!);
    const ask = await asking("Before production", there(deps.name), deps.name);
    await ask.findByText(DEPS_IMPACT);
    expect(ask.getByText(`"${deps.name}" also blocks before production. It stays ${WORD[deps.state]} before preview.`)).toBeDefined();
    expect(row("Before preview", deps.name).queryByRole("group")).toBeNull();
    expect(shown("Before preview", deps.name)).toBe(deps.state);
    fireEvent.click(ask.getByRole("button", { name: RULES.now }));
    await row("Before production", there(deps.name)).findByText("Saved.");
    expect(sent().filter((one) => one.startsWith(`PUT ${DEPS}`) && one.includes('{"production"'))).toEqual([
      `PUT ${DEPS} ${JSON.stringify({ production: deps.state })}`,
      `PUT ${DEPS} ${JSON.stringify({ production: golden.production_apply.request.production })}`,
      `PUT ${DEPS}?apply=true ${JSON.stringify(golden.production_apply.request)}`,
    ]);
    expect(shown("Before production", there(deps.name))).toBe(golden.production_apply.response.policy.production);
  });

  it("a tightening before production may wait 14 days, and the row says what it becomes and when", async () => {
    const sent = server({ ...routes, [`PUT ${DEPS}?apply=true`]: { body: golden.production_scheduled.response } });
    await drawn();
    fireEvent.click(place(deps.name));
    choose("Before production", there(deps.name), golden.production_scheduled.request.production!);
    fireEvent.click(await (await asking("Before production", there(deps.name), deps.name)).findByRole("button", { name: RULES.later }));
    const when = stamp(golden.production_scheduled.response.policy.scheduled_production!.effective_at);
    await row("Before production", there(deps.name)).findByText(`Becomes ${WORD[golden.production_scheduled.request.production!]} on ${when}`);
    expect(applied(sent)).toEqual([`PUT ${DEPS}?apply=true ${JSON.stringify(golden.production_scheduled.request)}`]);
  });

  // Both gates in one change: placed, set Blocking there, and Off before preview. It tightens one gate and loosens the
  // other, so it saves now, and its question stands in the row last changed. It blocks before production alone, so the
  // apps it holds could not promote (#493).
  it("moves Dependencies to before production and out of before preview in one change, with no grace", async () => {
    const sent = server(routes);
    await drawn();
    const box = place(deps.name);
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    choose("Before production", there(deps.name), "blocking");
    choose("Before preview", deps.name, "off");
    const ask = await asking("Before preview", deps.name, deps.name);
    await ask.findByText(DEPS_IMPACT);
    expect(ask.getByText(`"${deps.name}" blocks before production. It is Off before preview.`)).toBeDefined();
    expect(ask.queryByRole("button", { name: RULES.later })).toBeNull();
    fireEvent.click(ask.getByRole("button", { name: RULES.now }));
    await waitFor(() => expect(applied(sent)).toEqual([`PUT ${DEPS}?apply=true ${JSON.stringify({ state: "off", production: "blocking" })}`]));

    // Taken out before it is changed, the question goes with it.
    cleanup();
    server(routes);
    await drawn();
    fireEvent.click(place(deps.name));
    await asking("Before production", there(deps.name), deps.name);
    fireEvent.click(place(deps.name));
    expect(gate("Before production").queryByRole("region", { name: there(deps.name) })).toBeNull();
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
  });

  it("a refused placement takes it out again and says the server's sentence after the rule's name", async () => {
    const refused = golden.policies.policies.find((one) => one.id === golden.production_no_model.rule)!;
    server({ ...routes, [`PUT ${POLICIES}/${refused.id}`]: refuse({ production: refused.state }, { status: 409, body: golden.production_no_model.response }) });
    await drawn();
    fireEvent.click(place(refused.name));
    expect(await screen.findByText(`${refused.name}: ${golden.production_no_model.response.message}`)).toBeDefined();
    expect(gate("Before production").queryByRole("region", { name: there(refused.name) })).toBeNull();
  });

  it("a refused preview puts back the change the rule held before it", async () => {
    const message = golden.production_no_model.response.message;
    server({ ...routes, [`PUT ${DEPS}`]: refuse({ production: "blocking" }, { status: 409, body: golden.production_no_model.response }) });
    await drawn();
    fireEvent.click(place(deps.name));
    await (await asking("Before production", there(deps.name), deps.name)).findByText("A rule set to Warn blocks no app.");
    choose("Before production", there(deps.name), "blocking");
    const ask = await asking("Before production", there(deps.name), deps.name);
    expect(await ask.findByText(`${deps.name}: ${message}`)).toBeDefined();
    expect(shown("Before production", there(deps.name))).toBe(deps.state);
    expect(ask.getByText(`"${deps.name}" also warns before production. It stays ${WORD[deps.state]} before preview.`)).toBeDefined();
  });

  // A rule already saved before production: taking it out and putting it back is no change at all.
  it("taking a saved rule out and putting it back restores what is saved there", async () => {
    const placed = golden.production_apply.response.policy;
    const sent = server({ ...routes, [`GET ${POLICIES}`]: reading(placed) });
    await drawn();
    expect(shown("Before production", there(placed.name))).toBe(placed.production);
    fireEvent.click(place(placed.name));
    expect(await (await asking("Before production", there(placed.name), placed.name)).findByText(`"${placed.name}" comes out of before production. It stays ${WORD[placed.state]} before preview.`)).toBeDefined();
    expect(shown("Before production", there(placed.name))).toBe("off");
    fireEvent.click(place(placed.name));
    expect(screen.queryByRole("group", { name: /^Change "/ })).toBeNull();
    expect(shown("Before production", there(placed.name))).toBe(placed.production);
    expect(previewed(sent, DEPS).filter((one) => one.includes('{"production"'))).toEqual([`PUT ${DEPS} ${JSON.stringify({ production: "off" })}`]);
  });

  // Scheduled there but not yet in force: it is in the gate, and taking it out withdraws the edit.
  it("a placement scheduled ahead is taken out by keeping the gate Off", async () => {
    const ahead = golden.production_scheduled.response.policy;
    const sent = server({ ...routes, [`GET ${POLICIES}`]: reading(ahead), [`PUT ${DEPS}?apply=true`]: { body: { policy: { ...ahead, scheduled_production: undefined }, would_block: [] } } });
    await drawn();
    expect(place(ahead.name).checked).toBe(true);
    fireEvent.click(place(ahead.name));
    const ask = await asking("Before production", there(ahead.name), ahead.name);
    expect(ask.getByText(`"${ahead.name}", keep Off before production. It stays ${WORD[ahead.state]} before preview.`)).toBeDefined();
    fireEvent.click(await ask.findByRole("button", { name: RULES.now }));
    await waitFor(() => expect(gate("Before production").queryByRole("region", { name: there(ahead.name) })).toBeNull());
    expect(applied(sent)).toEqual([`PUT ${DEPS}?apply=true ${JSON.stringify({ production: "off" })}`]);
  });

  it("an admin sees an app's addition dashed in the gate it names, read-only, with its app and who added it", async () => {
    const added = golden.app_policy_put.response.policy;
    const one = added.additions![0]!;
    server({ ...routes, [`GET ${POLICIES}`]: reading(added) });
    await drawn();
    fireEvent.click(gate("Before production").getByRole("button", { name: `${RULES.addedByApps} (1)` })); // the fold they sit in (#426)
    const name = `${added.name}, ${one.project} only`;
    const addition = gate("Before production").getByRole("region", { name });
    expect(addition.className).toContain("border-dashed");
    expect(within(addition).getByText(`${one.project} only · added by ${one.set_by.display}`)).toBeDefined();
    expect(within(addition).getByText(WORD[one.production!])).toBeDefined(); // its value, a pill with nothing to press (#418)
    expect(within(addition).queryByRole("radio")).toBeNull();
    expect(gate("Before preview").queryByRole("region", { name })).toBeNull();
  });

  // A gate's count is the org's rules, never an app's additions (#321): on a host with many apps they outnumbered the
  // rules an admin set. A gate's additions fold apart under `Added by apps (<n>)`, closed; a gate with none has no group.
  it("counts a gate's rules apart from apps' additions, which fold under their own group", async () => {
    const added = golden.app_policy_put.response.policy;
    const one = added.additions![0]!;
    server({ ...routes, [`GET ${POLICIES}`]: reading(added) });
    await drawn();
    const goLive = golden.policies.policies.filter((rule) => GO_LIVE.some((id) => id === rule.id)).length;
    const line = within(screen.getByRole("navigation", { name: "Gates" }));
    expect(line.getByRole("button", { name: `Before production (${goLive})` })).toBeDefined();
    expect(line.getByRole("button", { name: `Before preview (${golden.policies.policies.length - goLive})` })).toBeDefined();
    // The one fold (#426): a button that says it's closed, the additions hidden under it.
    const button = gate("Before production").getByRole("button", { name: `${RULES.addedByApps} (1)` });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const group = button.closest("[data-disclosure]") as HTMLElement;
    expect(within(group).getByRole("region", { name: `${added.name}, ${one.project} only`, hidden: true })).toBeDefined();
    expect(gate("Before preview").queryByText(new RegExp(RULES.addedByApps))).toBeNull(); // no addition there, no group
  });

  // design/EXPERIENCE.md D5 (#2384): platform.known-vuln is beta, its row marked beside its name; no other row is.
  it("marks platform.known-vuln's row Beta, with what beta means, and no other row", async () => {
    server(routes);
    await drawn();
    const name = golden.policies.policies.find((one) => one.id === "platform.known-vuln")!.name;
    expect(row("Before production", name).getByText(S.beta).textContent).toBe(`${S.beta}: ${S.betaWhy}`);
    expect(screen.getAllByText(S.beta)).toHaveLength(1);
  });

  it("a read that fails says so above the gates", async () => {
    server({ ...routes, [`GET ${POLICIES}`]: { status: 500, body: { error: "internal", message: "policies could not be read" } } });
    render(<Rules record={record} adopt={() => undefined} />);
    expect(await screen.findByText("policies could not be read")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Before preview" })).toBeNull();
  });

  // gate.unreadable is the gate's own rule, not a policy: it is shown, locked, with nothing to change.
  it("shows files Canyon can't read as always blocking, with no control", async () => {
    server(routes);
    await drawn();
    const locked = within(gate("Before preview").getByRole("region", { name: "Files Canyon can't read" }));
    expect(locked.getByText("Always blocks until a person approves")).toBeDefined();
    expect(locked.queryByRole("radiogroup")).toBeNull();
    expect(locked.queryByRole("button")).toBeNull();
  });

  // The buildpacks "Approved stacks only" accepts are set on its own row (#99) by stack (#402): every language Canyon's
  // buildpack table names, and Static site, whether or not an app runs on it (#427). A stack's tick approves every
  // buildpack the table says its builds run, so a build of it passes; it is ticked when all are approved, mixed when
  // some it alone runs, or of its language, are, and in use when an app ran one it alone runs. Saved as it is ticked,
  // sorted by id (D16). The Procfile's is its own stack, after the rest: it can start anything, so no language's tick
  // approves it. Each buildpack keeps its own checkbox in a closed Advanced fold, by the table's name, else its id, in
  // that order, its builder's name under it where that differs (#508).
  const seen = [
    { id: "paketo-buildpacks/node-engine", name: "Paketo Buildpack for Node Engine" }, { id: "paketo-buildpacks/nodejs", name: "Paketo Buildpack for Node.js" },
    { id: "paketo-buildpacks/cpython" }, { id: "paketo-buildpacks/pip" },
  ];
  const stacks = { ...record, approved_buildpacks: ["paketo-buildpacks/node-engine"], buildpacks_seen: seen };
  const blessedRow = () => within(gate("Before production").getByRole("region", { name: "Approved stacks only" }));
  const ticks = (boxes: HTMLElement[]) => (boxes as HTMLInputElement[]).map((box) => [box.closest("label")?.textContent, box.checked, box.indeterminate]);
  const bp = (...ids: string[]) => ids.map((id) => `paketo-buildpacks/${id}`);
  const SHARED = bp("ca-certificates", "environment-variables", "image-labels", "watchexec");
  const GO = [...bp("git", "go", "go-build", "go-dist", "go-mod-vendor"), ...SHARED].sort();
  const STATIC = [...bp("httpd", "nginx", "node-engine", "node-run-script", "npm-install", "source-removal", "web-servers", "yarn", "yarn-install"), ...SHARED].sort();

  it("offers every stack Canyon builds, marking the ones apps use, mixed where some of its buildpacks are approved", async () => {
    server(routes);
    await drawn({ record: stacks });
    const blessed = blessedRow();
    expect(blessed.getByText(RULES.languages)).toBeDefined();
    const boxes = blessed.getAllByRole("checkbox");
    expect(ticks(boxes)).toEqual([
      [".NET", false, false], ["Go", false, false], ["Java", false, false], ["Node.js", false, true], ["PHP", false, false], ["Python", false, false],
      ["Ruby", false, false], ["Static site", false, false], ["Procfile", false, false],
    ]);
    expect(boxes.filter((box) => within(box.closest("label")!.parentElement!).queryByText(RULES.inUse) !== null).map((box) => box.closest("label")?.textContent)).toEqual(["Node.js", "Python"]);
    expect(blessed.getAllByText(RULES.someApproved)).toHaveLength(1);
    expect(blessed.getByRole("button", { name: RULES.advanced }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(blessed.getByRole("button", { name: RULES.advanced }));
    const fold = within(blessed.getByRole("region", { name: RULES.advanced }));
    const each = ticks(fold.getAllByRole("checkbox"));
    expect(each).toHaveLength(JSON.parse(table).length);
    expect(each).toEqual(expect.arrayContaining([
      ["paketo-buildpacks/cpython", false, false], ["Paketo Buildpack for Go", false, false], ["paketo-buildpacks/node-engine", true, false],
      ["Paketo Buildpack for Node.js", false, false], ["paketo-buildpacks/pip", false, false],
    ]));
    const engine = fold.getByRole("checkbox", { name: "paketo-buildpacks/node-engine" }).closest("label")!.parentElement!.parentElement!;
    expect(within(engine).getByText("Paketo Buildpack for Node Engine")).toBeDefined(); // its builder's name, under it
  });

  // Advanced reads in the order of the labels it shows, and an app's build naming a buildpack moves no box (#508): it
  // was sorted by id, each box labelled by its builder's name once an app had built with it.
  it("lists Advanced in the order of its labels, and keeps each box in place when a build names it", async () => {
    server(routes);
    const labels = async (built: typeof seen) => {
      await drawn({ record: { ...stacks, buildpacks_seen: built } });
      fireEvent.click(blessedRow().getByRole("button", { name: RULES.advanced }));
      const shown = ticks(within(blessedRow().getByRole("region", { name: RULES.advanced })).getAllByRole("checkbox")).map(([label]) => label as string);
      cleanup();
      return shown;
    };
    const before = await labels([]);
    expect(before).toEqual([...before].sort((a, b) => a.localeCompare(b, "en")));
    expect(before).toContain("Paketo Buildpack for .NET Core"); // the table's name, where it has one
    expect(await labels(seen)).toEqual(before);
  });

  // The skill starts a Python web app with a Procfile, and no language's tick approves the Procfile's buildpack (#402,
  // #427), so Python says so while Procfile isn't ticked (#508).
  const PROCFILE_TOO = "A Python app started by a Procfile needs Procfile ticked too."; // D5
  it("says under Python that an app started by a Procfile needs Procfile too, until Procfile is ticked", async () => {
    server(routes);
    await drawn({ record: { ...stacks, approved_buildpacks: [] } });
    const python = blessedRow().getByRole("checkbox", { name: "Python" }).closest("label")!.parentElement!.parentElement!;
    expect(within(python).getByText(PROCFILE_TOO)).toBeDefined();
    expect(blessedRow().getAllByText(PROCFILE_TOO)).toHaveLength(1);
    cleanup();
    server(routes);
    await drawn({ record: { ...stacks, approved_buildpacks: bp("procfile") } });
    expect((blessedRow().getByRole("checkbox", { name: "Procfile" }) as HTMLInputElement).checked).toBe(true);
    expect(blessedRow().queryByText(PROCFILE_TOO)).toBeNull();
  });

  // Under each language apps build on, the runtime lines their reviews found, as information: nothing to tick (#400).
  it("says under each language the runtime lines apps build on", async () => {
    server(routes);
    await drawn({ record: stacks }); // the golden's: Node.js 20 and 22, Python 3.12
    const under = (stack: string) => within(blessedRow().getByRole("checkbox", { name: stack }).closest("label")!.parentElement!.parentElement!);
    expect(under("Node.js").getByText("Apps build on Node.js 20, 22.")).toBeDefined();
    expect(under("Python").getByText("Apps build on Python 3.12.")).toBeDefined();
    expect(under("PHP").queryByText(/^Apps build on/)).toBeNull();
    expect(blessedRow().getAllByText(/^Apps build on/)).toHaveLength(2);
    cleanup();
    server(routes);
    await drawn({ record: { ...stacks, runtimes_seen: [] } });
    expect(blessedRow().queryByText(/^Apps build on/)).toBeNull();
  });

  // The row's saves, the rule's own through its question and the stacks' ticks, leave one line saying how the last went
  // (#508): a Block saved and a stack ticked after it drew "Saved." twice.
  it("says Saved. once under the row, however many saves it takes", async () => {
    const blessed = golden.policies.policies.find((one) => one.id === "stack.blessed")!;
    const BLESSED = `${POLICIES}/${blessed.id}`;
    server({ ...routes, [`PUT ${PREFS}`]: { body: stacks },
      [`PUT ${BLESSED}`]: { body: { would_block: [] } }, [`PUT ${BLESSED}?apply=true`]: { body: { policy: { ...blessed, state: "blocking" }, would_block: [] } } });
    await drawn({ record: stacks });
    const block = async () => {
      choose("Before production", blessed.name, "blocking");
      fireEvent.click(await (await asking("Before production", blessed.name, blessed.name)).findByRole("button", { name: RULES.now }));
      await blessedRow().findByText("Saved.");
    };
    const tick = async (stack: string) => {
      fireEvent.click(blessedRow().getByRole("checkbox", { name: stack }));
      await waitFor(() => expect((blessedRow().getByRole("checkbox", { name: stack }) as HTMLInputElement).disabled).toBe(false));
      await blessedRow().findByText("Saved.");
    };
    await block();
    await tick("Go");
    expect(blessedRow().getAllByText("Saved.")).toHaveLength(1);
    await tick("Ruby");
    expect(blessedRow().getAllByText("Saved.")).toHaveLength(1);
    choose("Before production", blessed.name, "advisory");
    fireEvent.click(await (await asking("Before production", blessed.name, blessed.name)).findByRole("button", { name: RULES.now }));
    await waitFor(() => expect(blessedRow().queryByRole("group")).toBeNull());
    expect(await blessedRow().findAllByText("Saved.")).toHaveLength(1);
  });

  it("ticking a stack approves every buildpack its builds run, saved on the tick", async () => {
    const after = { ...stacks, approved_buildpacks: [...GO, "paketo-buildpacks/node-engine"].sort() };
    const sent = server({ ...routes, [`PUT ${PREFS}`]: { body: after } });
    const adopt = vi.fn();
    await drawn({ record: stacks, adopt });
    const blessed = blessedRow();
    fireEvent.click(blessed.getByRole("checkbox", { name: "Go" }));
    expect(await blessed.findByText("Saved.")).toBeDefined();
    expect(sent()).toContain(`PUT ${PREFS} ${JSON.stringify({ approved_buildpacks: after.approved_buildpacks })}`);
    expect(adopt).toHaveBeenCalledWith(after);
  });

  // stack.blessed passes a build whose every buildpack is approved: the executor contract's Node build passes on what
  // ticking Node.js saves, with nothing else approved.
  it("ticking Node.js approves every buildpack a real Node build ran", async () => {
    const sent = server({ ...routes, [`PUT ${PREFS}`]: { body: record } });
    await drawn({ record: { ...record, approved_buildpacks: [], buildpacks_seen: [] } });
    fireEvent.click(blessedRow().getByRole("checkbox", { name: "Node.js" }));
    await blessedRow().findByText("Saved.");
    const put = sent().find((one) => one.startsWith(`PUT ${PREFS} `))!;
    const saved = (JSON.parse(put.slice(`PUT ${PREFS} `.length)) as { approved_buildpacks: string[] }).approved_buildpacks;
    const built = (executorGolden.build_result.buildpacks as { id: string }[]).map((one) => one.id);
    expect(built.length).toBeGreaterThan(0);
    expect(built.filter((id) => !saved.includes(id))).toEqual([]);
    expect(saved).not.toContain("paketo-buildpacks/procfile");
  });

  it("unticking a stack keeps what another ticked stack runs; a mixed one's tick approves the rest", async () => {
    const sent = server({ ...routes, [`PUT ${PREFS}`]: { body: { ...stacks, approved_buildpacks: STATIC } } });
    await drawn({ record: { ...stacks, approved_buildpacks: [...new Set([...GO, ...STATIC])].sort() } });
    expect(ticks(blessedRow().getAllByRole("checkbox")).filter(([, on]) => on).map(([label]) => label)).toEqual(["Go", "Static site"]);
    fireEvent.click(blessedRow().getByRole("checkbox", { name: "Go" }));
    await blessedRow().findByText("Saved.");
    expect(sent()).toContain(`PUT ${PREFS} ${JSON.stringify({ approved_buildpacks: STATIC })}`);
    cleanup();
    const rest = server({ ...routes, [`PUT ${PREFS}`]: { body: { ...stacks, approved_buildpacks: GO } } });
    await drawn({ record: { ...stacks, approved_buildpacks: bp("go-build") } });
    const go = blessedRow().getByRole("checkbox", { name: "Go" }) as HTMLInputElement;
    expect([go.checked, go.indeterminate]).toEqual([false, true]);
    fireEvent.click(go);
    await blessedRow().findByText("Saved.");
    expect(rest()).toContain(`PUT ${PREFS} ${JSON.stringify({ approved_buildpacks: GO })}`);
  });

  it("a buildpack ticked under Advanced is saved alone", async () => {
    const after = { ...stacks, approved_buildpacks: ["paketo-buildpacks/node-engine", "paketo-buildpacks/pip"] };
    const sent = server({ ...routes, [`PUT ${PREFS}`]: { body: after } });
    await drawn({ record: stacks });
    const blessed = blessedRow();
    fireEvent.click(blessed.getByRole("button", { name: RULES.advanced }));
    fireEvent.click(within(blessed.getByRole("region", { name: RULES.advanced })).getByRole("checkbox", { name: "paketo-buildpacks/pip" }));
    expect(await blessed.findByText("Saved.")).toBeDefined();
    expect(sent()).toContain(`PUT ${PREFS} ${JSON.stringify({ approved_buildpacks: after.approved_buildpacks })}`);
  });

  it("the design-system row says it checks nothing until a default is picked, and links the picker", async () => {
    server(routes);
    await drawn({ record: { ...record, design_system: null } });
    const design = golden.policies.policies.find((one) => one.id === "design.org-system")!;
    const link = row("Before preview", design.name).getByRole("link", { name: "pick a default design system" });
    expect(link.getAttribute("href")).toBe("#/guardrails/instructions");
    cleanup();
    server(routes);
    await drawn();
    expect(row("Before preview", design.name).queryByText(/Checks nothing until you/)).toBeNull();
  });
});

// Whether a person approves each promotion to production, moved here from Settings › People (#277): under Before
// production, an admin's, as all of Guardrails is, asking first either way (D16).
describe("The production approval switch", () => {
  it("asks first either way, and saves only on its yes", async () => {
    const sent = server({ ...routes, [`PUT ${PREFS}`]: { body: { ...record, prod_approval: true } } });
    const adopt = vi.fn();
    await drawn({ adopt });
    const production = within(gate("Before production").getByRole("region", { name: APPROVAL.switchLabel }));
    expect(production.getByText(APPROVAL.switchNote)).toBeDefined();
    const box = production.getByRole("checkbox", { name: APPROVAL.switchLabel }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    const on = within(production.getByRole("group", { name: APPROVAL.askOn }));
    expect(on.getByText(APPROVAL.meansOn)).toBeDefined();
    fireEvent.click(on.getByRole("button", { name: "Cancel" }));
    expect(box.checked).toBe(false);
    expect(sent().filter((one) => one.startsWith(`PUT ${PREFS}`))).toHaveLength(0);
    fireEvent.click(box);
    fireEvent.click(within(production.getByRole("group", { name: APPROVAL.askOn })).getByRole("button", { name: APPROVAL.yesOn }));
    expect(await production.findByText("Saved.")).toBeDefined();
    expect(sent()).toContain(`PUT ${PREFS} ${JSON.stringify({ prod_approval: true })}`);
    expect(adopt).toHaveBeenCalledWith({ ...record, prod_approval: true });
    cleanup();
    const off = server({ ...routes, [`PUT ${PREFS}`]: { body: { ...record, prod_approval: false } } });
    await drawn({ record: { ...record, prod_approval: true } });
    const turning = within(gate("Before production").getByRole("region", { name: APPROVAL.switchLabel }));
    fireEvent.click(turning.getByRole("checkbox", { name: APPROVAL.switchLabel }));
    const ask = within(turning.getByRole("group", { name: APPROVAL.askOff }));
    expect(ask.getByText(APPROVAL.meansOff)).toBeDefined();
    fireEvent.click(ask.getByRole("button", { name: APPROVAL.yesOff }));
    await waitFor(() => expect(off()).toContain(`PUT ${PREFS} ${JSON.stringify({ prod_approval: false })}`));
  });
});

// The org's custom rules, from the contract's samples: each a card with its text, its author and version; its Dial is
// its row before preview, as every rule's is. A new one is written in the editor and installs Off.
describe("Custom rules", () => {
  const [email, pii, lodash] = golden.custom_rules.custom_rules as [CustomRule, CustomRule, CustomRule];
  const withCustoms = {
    ...routes,
    [`GET ${POLICIES}`]: { body: { ...golden.policies, policies: [...golden.policies.policies, ...golden.custom_rules.custom_rules.map((one) => ({ id: one.rule, name: one.name, state: "off" }))] } },
    [`GET ${CUSTOM}`]: { body: golden.custom_rules },
  };
  const card = (name: string) => within(within(screen.getByRole("region", { name: "Custom rules" })).getByRole("region", { name }));

  it("shows a saved rule Off before preview, and its card with its text, its author and its version", async () => {
    server(withCustoms);
    await drawn();
    await within(await screen.findByRole("region", { name: "Custom rules" })).findByRole("region", { name: email.name });
    expect(shown("Before preview", email.name)).toBe("off");
    expect(card(email.name).queryByRole("radiogroup")).toBeNull(); // one control a gate: the row's
    expect(card(email.name).getByText(`Written by ${email.set_by.display} · version ${email.version} · changed ${stamp(email.set_at)}`)).toBeDefined();
    expect(card(email.name).getByText(email.instructions, { normalizer: (text) => text })).toBeDefined();
    expect(screen.getByText(/set one to Warn first to see what it finds/)).toBeDefined();
  });

  it("writes a new rule in the editor and lists it, Off", async () => {
    const saved = { ...golden.custom_rule_put.response.custom_rule, rule: "custom.customer-emails-are-encrypted-at-rest", version: 1 };
    let list: CustomRule[] = [];
    let policies = golden.policies;
    const sent = server({
      ...routes,
      [`GET ${POLICIES}`]: () => ({ body: policies }),
      [`GET ${CUSTOM}`]: () => ({ body: { custom_rules: list } }),
      [`PUT ${CUSTOM}/customer-emails-are-encrypted-at-rest`]: { body: { custom_rule: saved } },
    });
    await drawn();
    fireEvent.click(await screen.findByRole("button", { name: "New rule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: email.name } });
    fireEvent.change(screen.getByLabelText("What should Canyon check?"), { target: { value: email.instructions } });
    expect(screen.getByText(`${email.instructions.length} / 2,000`)).toBeDefined();
    expect(screen.getByText(`${email.name.length} / 80 · agents and the CLI call it ${saved.rule}`)).toBeDefined();
    list = [saved];
    policies = { ...golden.policies, policies: [...golden.policies.policies, { id: saved.rule, name: email.name, state: "off" }] };
    fireEvent.click(await screen.findByRole("button", { name: "Save the new rule" }));
    await gate("Before preview").findByRole("radiogroup", { name: email.name });
    expect(shown("Before preview", email.name)).toBe("off");
    expect(sent()).toContain(`PUT ${CUSTOM}/customer-emails-are-encrypted-at-rest ${JSON.stringify({ name: email.name, instructions: email.instructions, playbook: null })}`);
  });

  it("says what the server refuses in a rule, in its words", async () => {
    const message = "the instructions are 1 to 2,000 characters of plain text";
    server({ ...withCustoms, [`PUT ${CUSTOM}/${golden.custom_rule_put.slug}`]: { status: 400, body: { error: "invalid_custom_rule", message } } });
    await drawn();
    fireEvent.click(await within(await within(await screen.findByRole("region", { name: "Custom rules" })).findByRole("region", { name: email.name })).findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: `Save ${email.name}` }));
    expect(await screen.findByText(message)).toBeDefined();
  });

  it("says a rule can't run on a host with no model, when an admin turns one on", async () => {
    server({ ...withCustoms, [`PUT ${POLICIES}/${golden.no_model.rule}`]: refuse(golden.no_model.request, { status: 409, body: golden.no_model.response }) });
    await drawn();
    choose("Before preview", pii.name, golden.no_model.request.state);
    expect(await row("Before preview", pii.name).findByText(`${pii.name}: ${golden.no_model.response.message}`)).toBeDefined();
  });

  it("says how each rule is checked: by code, with what it checks, or by AI", async () => {
    server(withCustoms);
    await drawn();
    await within(await screen.findByRole("region", { name: "Custom rules" })).findByRole("region", { name: lodash.name });
    expect(card(lodash.name).getByText(`Checked by code: ${lodash.check.says}`)).toBeDefined();
    expect(card(email.name).getByText("Checked by AI")).toBeDefined();
  });

  it("switches a rule checked by code to the AI, and an AI one to code where Canyon can", async () => {
    const sent = server({ ...withCustoms,
      [`PUT ${CUSTOM}/no-lodash`]: { body: { custom_rule: { ...lodash, version: 2, check: { by: "ai", facts_version: lodash.check.facts_version } } } },
      [`PUT ${CUSTOM}/${golden.custom_rule_put.slug}`]: { body: golden.custom_rule_put.response } });
    await drawn();
    fireEvent.click(await screen.findByRole("button", { name: `Check it with the AI instead: ${lodash.name}` }));
    await waitFor(() => expect(sent()).toContain(`PUT ${CUSTOM}/no-lodash ${JSON.stringify({ name: lodash.name, instructions: lodash.instructions, check: "ai", playbook: lodash.playbook })}`));
    fireEvent.click(screen.getByRole("button", { name: `Check it by code where Canyon can: ${email.name}` }));
    await waitFor(() => expect(sent()).toContain(`PUT ${CUSTOM}/${golden.custom_rule_put.slug} ${JSON.stringify({ name: email.name, instructions: email.instructions, check: "code", playbook: email.playbook })}`));
  });

  it("dry runs a rule checked by code on the org's apps when asked: would pass, would fail, not checked and why", async () => {
    const dry = golden.custom_rule_dry_run;
    const sent = server({ ...withCustoms, [`POST ${CUSTOM}/${dry.slug}/dry-run`]: { body: dry.response } });
    await drawn();
    fireEvent.click(await screen.findByRole("button", { name: `Try it on your apps: ${lodash.name}` }));
    const list = await screen.findByRole("list", { name: `${lodash.name} on your apps` });
    expect(within(list).getByText("claims-portal: Would fail")).toBeDefined();
    expect(within(list).getByText("ledger: Would pass")).toBeDefined();
    expect(within(list).getByText("status-page: Not checked: It has no review yet.")).toBeDefined();
    expect(sent()).toContain(`POST ${CUSTOM}/${dry.slug}/dry-run`);
    expect(card(email.name).queryByRole("button", { name: `Try it on your apps: ${email.name}` })).toBeNull(); // a rule checked by AI has none
  });

  it("links each rule to its history on the audit trail", async () => {
    server(withCustoms);
    await drawn();
    await within(await screen.findByRole("region", { name: "Custom rules" })).findByRole("region", { name: email.name });
    expect(card(email.name).getByRole("link", { name: "History" }).getAttribute("href")).toBe(`#/audit?rule=${encodeURIComponent(email.rule)}`);
  });

  it("refuses a new rule whose id is one already written, and sends nothing", async () => {
    const sent = server(withCustoms);
    await drawn();
    fireEvent.click(await screen.findByRole("button", { name: "New rule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Customer email: encrypted!" } }); // custom.customer-email-encrypted, the golden's
    fireEvent.change(screen.getByLabelText("What should Canyon check?"), { target: { value: "x" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save the new rule" }));
    expect(await screen.findByText("A rule with this id already exists: edit that one instead.")).toBeDefined();
    expect(sent().filter((one) => one.startsWith("PUT") && !one.includes("/policies/"))).toHaveLength(0); // the rows' previews of today aside
  });
});

describe("slugOf", () => {
  it("is the name in lowercase letters and hyphens, a letter first, at most 40", () => {
    expect(slugOf("Customer emails: encrypted!")).toBe("customer-emails-encrypted");
    expect(slugOf("123")).toBe("");
    expect(slugOf("Секреты")).toBe("");
    expect(slugOf("2fa required on admin")).toBe("fa-required-on-admin");
    expect(slugOf("a".repeat(39) + " b c")).toBe("a".repeat(39));
  });
});

// Who approves a GitHub push's blocking finding (#2342): a row before preview, Off by default, saved as it is changed
// (D16); with sign-in off, where nobody links an account, it can't be turned on.
describe("Approvers of a push must link GitHub", () => {
  it("reads the org's answer and saves a change at once, saying so", async () => {
    const sent = server({ ...routes, [`GET ${PREFS}`]: { body: { push_approvers_linked: false } }, "undefined /auth/config": { body: { org: "Meridian", auth: "oidc" } },
      [`PUT ${PREFS}`]: { body: { push_approvers_linked: true } } });
    await drawn();
    const region = within(gate("Before preview").getByRole("region", { name: S.pushApproversTitle }));
    const control = within(await region.findByRole("radiogroup", { name: S.pushApproversTitle }));
    expect((control.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(control.getByRole("radio", { name: "On" }));
    expect(await region.findByText("Saved.")).toBeDefined();
    expect((control.getByRole("radio", { name: "On" }) as HTMLInputElement).checked).toBe(true);
    expect(sent()).toContain(`PUT ${PREFS} {"push_approvers_linked":true}`);
  });

  it("can't be turned on with sign-in off", async () => {
    server({ ...routes, [`GET ${PREFS}`]: { body: { push_approvers_linked: false } }, "undefined /auth/config": { body: { org: "Meridian", auth: "off" } } });
    await drawn();
    const region = within(gate("Before preview").getByRole("region", { name: S.pushApproversTitle }));
    expect(await region.findByText("Needs sign-in")).toBeDefined();
    expect(region.queryByRole("radiogroup")).toBeNull();
  });
});

// Every member reads Guardrails › Rules, read-only (design/PERMISSIONS.md, The gate pipeline; wave 2): each rule's Dial
// with the state in force marked and nothing to press, no checkbox, no question, no preview of what it would block — the
// server's PUT is an admin's — the switches shown and locked, and the custom rules without their admin's controls.
describe("a member's Rules", () => {
  it("draws every rule read-only and asks the server nothing but its reads", async () => {
    const sent = server({ ...routes, [`GET ${CUSTOM}`]: { body: (golden as unknown as { custom_rules: unknown }).custom_rules }, "undefined /auth/config": { body: { org: "Meridian", auth: "oidc" } } });
    await drawn({ record: { ...prefs.preferences_member, design_system: null } });
    // Each rule's value as a pill in its Dial's words, and no control anywhere: no radio, no checkbox (#418).
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.queryAllByRole("radiogroup")).toHaveLength(0);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    for (const rule of golden.policies.policies.filter((one) => one.risk === undefined && !one.id.startsWith("sarif.") && !(GO_LIVE as readonly string[]).includes(one.id))) {
      expect(row("Before preview", rule.name).getByText(WORD[rule.state])).toBeDefined();
    }
    const approval = within(gate("Before production").getByRole("region", { name: "A person approves each promotion to production, here in Canyon" }));
    expect(approval.getByText("Off")).toBeDefined();
    expect(await within(gate("Before preview").getByRole("region", { name: S.pushApproversTitle })).findByText(/^(On|Off)$/)).toBeDefined();
    const blessed = within(gate("Before production").getByRole("region", { name: "Approved stacks only" }));
    expect(blessed.getByText("Approved: Node.js (some buildpacks).")).toBeDefined();
    expect(blessed.queryByRole("button", { name: RULES.advanced })).toBeNull();
    // A scheduled change says when, and keeping the state now is the admin's (#422).
    expect(screen.getByText(/^Becomes .* on /)).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Keep / })).toBeNull();
    expect(screen.getByText(RULES.designMember)).toBeDefined();
    expect(screen.queryByRole("link", { name: "pick a default design system" })).toBeNull();
    expect(await screen.findByRole("region", { name: "No lodash" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "New rule" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("link", { name: "History" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Try it on your apps/ })).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(sent().filter((one) => /^(PUT|POST|DELETE) /.test(one))).toEqual([]); // reads alone, no preview: a preview is the admin's PUT
  });

  // Approved stacks to a member (#418): each stack whole, one only partly approved said so, a buildpack no stack covers
  // by its name, or none; then the runtime lines apps build on, by language (#400).
  it("reads the approved stacks as words", async () => {
    server(routes);
    const seen = [{ id: "paketo-buildpacks/node-engine" }, { id: "paketo-buildpacks/nodejs" }, { id: "paketo-buildpacks/cpython" }, { id: "paketo-buildpacks/pip" }];
    const member = { ...prefs.preferences_member, design_system: null, buildpacks_seen: seen };
    const go = ["git", "go", "go-build", "go-dist", "go-mod-vendor", "ca-certificates", "environment-variables", "image-labels", "watchexec"].map((id) => `paketo-buildpacks/${id}`);
    await drawn({ record: { ...member, approved_buildpacks: [...go, "paketo-buildpacks/pip", "acme/own-start"] } });
    const blessed = () => within(gate("Before production").getByRole("region", { name: "Approved stacks only" }));
    expect(blessed().getByText("Approved: Go, Python (some buildpacks), acme/own-start.")).toBeDefined();
    expect(blessed().getAllByText(/^Apps build on/).map((line) => line.textContent)).toEqual(["Apps build on Node.js 20, 22.", "Apps build on Python 3.12."]); // #400
    cleanup();
    server(routes);
    await drawn({ record: { ...member, approved_buildpacks: [] } });
    expect(blessed().getByText("No stack approved yet.")).toBeDefined();
  });
});

// One row per risk (wave 2; contracts/routes.md, the policies row): a risk two rules share is one row, its title the
// risk's, each rule under it with its own Dial and where its findings come from, and the line saying the stricter setting
// wins; a rule that reads tools says which; the leftovers of tools whose results are mixed fold apart, closed.
// Every control on Rules sits in one column of one width, so they line up down the page (#418, #422): each rule's Dial,
// an addition's, and the push approvers' On and Off.
describe("the control column", () => {
  it("holds every control, the push approvers' too", async () => {
    server({ ...routes, [`GET ${PREFS}`]: { body: { push_approvers_linked: false } }, "undefined /auth/config": { body: { org: "Meridian", auth: "oidc" } } });
    await drawn();
    await within(gate("Before preview").getByRole("region", { name: S.pushApproversTitle })).findByRole("radiogroup");
    const groups = screen.getAllByRole("radiogroup");
    expect(groups.length).toBeGreaterThan(10);
    for (const group of groups) expect(group.parentElement!.className, group.getAttribute("aria-label") ?? "").toContain("w-[184px]");
    // the locked rule's line too (#426)
    expect(within(gate("Before preview").getByRole("region", { name: "Files Canyon can't read" })).getByText("Always blocks until a person approves").closest("[class*='w-[184px]']")).not.toBeNull();
  });
});

describe("Rules by risk", () => {
  it("draws a shared risk once, each rule under it with its own Dial and its sources", async () => {
    server(routes);
    await drawn();
    const secrets = within(gate("Before preview").getByRole("region", { name: RULES.risks.secrets }));
    expect(secrets.getByText("Two rules cover this. The stricter one applies.")).toBeDefined();
    expect(gate("Before preview").getByRole("region", { name: "Infrastructure config" })).toBeDefined();
    for (const [label, from] of [["No secrets in the code", "Gitleaks"], ["Gitleaks' findings", "Gitleaks"]]) {
      const one = within(secrets.getByRole("region", { name: label }));
      expect(one.getByRole("radiogroup", { name: label })).toBeDefined();
      expect(one.getByText(RULES.from.replace("<sources>", from!))).toBeDefined();
    }
    const sql = within(gate("Before preview").getByRole("region", { name: RULES.risks.sql }));
    expect(sql.getByText(RULES.from.replace("<sources>", "Opengrep"))).toBeDefined();
    expect(sql.getByText(RULES.from.replace("<sources>", RULES.ai))).toBeDefined();
    expect(within(gate("Before preview").getByRole("region", { name: RULES.risks.injection })).getByText(RULES.from.replace("<sources>", "Opengrep and ESLint"))).toBeDefined();
    expect(row("Before preview", "No known-vulnerable dependencies").getByText(RULES.from.replace("<sources>", "Trivy"))).toBeDefined();
    expect(row("Before preview", "Every route needs sign-in").getByText(RULES.from.replace("<sources>", RULES.ai))).toBeDefined();
  });

  // Each AI twin repeats its scanner rule in the files no scanner reads (#305): drawn right after that rule, under the
  // same risk, with the line saying so.
  it("draws each AI twin right after the scanner rule it repeats, saying what it adds", async () => {
    server(routes);
    await drawn();
    for (const [risk, scanner, twin, line] of [
      ["sql", "sql.string-concat", "ai.sql-string-concat", "The same check by Canyon's AI review, in files the scanners can't read (Ruby today)."],
      ["injection", "code.injection", "ai.code-injection", "The same check by Canyon's AI review, in files the scanners can't read."],
    ] as const) {
      const name = (id: string) => golden.policies.policies.find((one) => one.id === id)!.name;
      const shared = gate("Before preview").getByRole("region", { name: RULES.risks[risk] });
      const rows = within(shared).getAllByRole("region").map((one) => one.getAttribute("aria-label"));
      expect(rows).toEqual([name(scanner), name(twin)]);
      expect(within(shared).getByText(RULES.differentFiles)).toBeDefined(); // neither is the stricter: each reads its own files
      expect(within(shared).queryByText(RULES.stricter)).toBeNull();
      expect(row("Before preview", name(twin)).getByText(line)).toBeDefined();
      expect(row("Before preview", name(scanner)).queryByText(line)).toBeNull();
    }
  });

  // The fold is the product's one (#386's Disclosure): closed until its button opens it.
  it("folds the leftovers of tools with mixed results, closed, after the risks", async () => {
    server(routes);
    await drawn();
    const button = gate("Before preview").getByRole("button", { name: `${RULES.otherScanners} (3)` });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    const fold = within(gate("Before preview").getByRole("region", { name: RULES.otherScanners }));
    for (const label of ["Trivy's findings", "Opengrep's findings", "ESLint's findings"]) expect(fold.getByRole("region", { name: label })).toBeDefined();
    expect(fold.queryByRole("region", { name: "Gitleaks' findings" })).toBeNull(); // in its risk's row
  });
});
