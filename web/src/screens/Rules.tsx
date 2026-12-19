import { useEffect, useState, type ReactNode } from "react";
import { BETA, getAuthConfig, getPolicies, getPreferences, GO_LIVE, previewPolicy, putPreferences, said, type Addition, type Policy, type PolicyState, type Preferences, type Preview } from "../api";
import { APPROVAL, RULES, S } from "../strings";
import { AskFirst } from "../ui/AskFirst";
import { Chip } from "../ui/Chip";
import { Dial } from "../ui/Dial";
import { Disclosure } from "../ui/Disclosure";
import { Icon } from "../ui/Icon";
import { Pill } from "../ui/Pill";
import { useSaveChoice } from "../ui/Saved";
import { KNOWN, languageOf } from "../ui/Verdict";
import { CustomRules } from "./CustomRules";
import { Impact, RuleQuestion, Scheduled, usePolicyChanges, type Flow, type Gate } from "./PolicyChange";
import { isAdmin } from "./OrgSettings";
import { hashQuery } from "./query";

// One sentence of what each shipped rule is about, beside its name on Guardrails › Rules. A rule with no line here (a
// newer server's) shows its name alone.
export const POLICY_MEANING: Record<string, string> = {
  "secrets.client-bundle": "A live key in code that people download or that ships in the image.",
  "sql.string-concat": "Queries made by pasting user input into SQL.",
  "prod.clean-gate": "Only versions that passed review reach production.",
  "prod.human-approval": "A person promotes, or their agent from the CLI. The switch above can have a person approve each promotion in the dashboard.",
  "auth.unauthenticated-route": "App routes anyone can reach without signing in.",
  "deps.known-vuln": "Packages with published vulnerabilities.",
  "stack.blessed": "Apps built on a stack the org approved.",
  "owner.required": "Someone who gets asked when it breaks.",
  "perf.unbounded-refetch": "Lists that read everything again on every keystroke.",
  "design.org-system": "Apps use components from the org's design system.",
  "stack.runtime-supported": "Apps on a .NET, Node.js, Python or PHP line past its support date.",
  "code.injection": "User input that reaches commands, files, pages or URLs.",
  "iac.misconfig": "Dockerfiles, Kubernetes and Terraform that fail their benchmark checks.",
  "sarif.gitleaks": "Keys, tokens and passwords written into the code.",
  // The AI twins (#305), each drawn right after the scanner rule it repeats, under their shared risk.
  "ai.sql-string-concat": "The same check by Canyon's AI review, in files the scanners can't read (Ruby today).",
  "ai.code-injection": "The same check by Canyon's AI review, in files the scanners can't read.",
};

// The three places a version can be, in order, and who moves it there; each sits before its gate.
const STAGES = [["Upload", "agent or person", "order-1"], ["Preview", "agents deploy", "order-3"], ["Production", "people promote", "order-5"]] as const;
const GATE = { "Before preview": "gate-preview", "Before production": "gate-production" } as const;
const CARD = "relative flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface px-3.5 py-3";
const ROW = "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 max-[520px]:flex-wrap";
const TEXT = "grid min-w-0 flex-1 gap-0.5 max-[520px]:basis-[calc(100%-24px)]";
// Every row's control in one column of one width, so the controls line up down the page (#418).
const CONTROL = "flex w-[184px] flex-none flex-col items-start gap-1 max-[520px]:w-auto";
// A switch's value to a reader who can't change it (#418).
const onOff = (on: boolean) => <Pill tone={on ? "ok" : "neutral"}>{on ? "On" : "Off"}</Pill>;
// The row a link names (?rule=): marked, so the reader sees which of the rows they were sent to.
const LINKED = "bg-accent-dim shadow-[inset_3px_0_0_var(--color-accent)]";

// One gate: its name, its line (D14), and its checks. It takes the focus of the line that links it.
function Card({ title, line, children, place }: { title: keyof typeof GATE; line: string; children: ReactNode; place: string }) {
  return (
    <section id={GATE[title]} aria-label={title} tabIndex={-1} className={`${CARD} ${place}`}>
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon name="guardrails" />{title}</h2>
      <p className="mb-1 text-md text-text-dim">{line}</p>
      {children}
    </section>
  );
}

// Where a rule's findings come from (contracts/routes.md, the policies row's sources), each tool as Scanners names it,
// Canyon's AI review for ai, and a tool this screen doesn't know by its id.
const TOOL: Record<string, string> = { gitleaks: "Gitleaks", opengrep: "Opengrep", eslint: "ESLint", trivy: "Trivy", checkov: "Checkov", grype: "Grype", ai: RULES.ai };
const joined = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`);
const fromOf = (rule: Policy) => (rule.sources === undefined ? undefined : RULES.from.replace("<sources>", () => joined(rule.sources!.map((tool) => TOOL[tool] ?? tool))));

// The risks a scanner rule shares with its AI twin, which reads only the files no scanner reads (#305).
const TWINNED: readonly string[] = ["sql", "injection"];

// One row per risk (wave 2): a gate's rules in order, each risk two rules share drawn once, a header row of its title and
// the line saying the stricter one applies, or for a twin that each reads different files, with no card of its own (#418), each rule under it as `draw` draws it; a rule alone as itself; and the
// leftovers of tools with mixed results (a sarif rule that shares no risk) folded after the rest, closed.
function byRisk(list: Policy[], draw: (rule: Policy) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  const drawn = new Set<string>();
  const left = list.filter((rule) => rule.risk === undefined && rule.id.startsWith("sarif."));
  for (const rule of list) {
    if (left.includes(rule)) continue;
    if (rule.risk === undefined) { out.push(draw(rule)); continue; }
    if (drawn.has(rule.risk)) continue;
    drawn.add(rule.risk);
    const shared = list.filter((one) => one.risk === rule.risk);
    out.push(shared.length < 2 ? draw(rule) : (
      <section key={`risk-${rule.risk}`} aria-label={RULES.risks[rule.risk]} className="grid gap-2">
        <span className="grid gap-0.5 px-3 pt-1">
          <h3 className="text-base font-semibold">{RULES.risks[rule.risk]}</h3>
          <span className="text-md text-text-dim">{TWINNED.includes(rule.risk) ? RULES.differentFiles : RULES.stricter}</span>
        </span>
        <div className="ml-4 grid gap-2">{shared.map(draw)}</div>
      </section>
    ));
  }
  // The product's one fold (#386's Disclosure), closed until opened.
  if (left.length > 0) out.push(
    <Disclosure key="left" summary={`${RULES.otherScanners} (${left.length})`} label={RULES.otherScanners} summaryClass="py-1 text-md font-medium text-text-dim">
      <div className="mt-2 grid gap-2">{left.map(draw)}</div>
    </Disclosure>,
  );
  return out;
}

// The way to a gate from under the tabs (#118): the second starts far below the fold. A button, since a screen's hash is its route.
const toGate = (title: keyof typeof GATE) => {
  const gate = document.getElementById(GATE[title]);
  gate?.scrollIntoView?.({ block: "start" });
  gate?.focus();
};

// One org rule in one gate: what it is, its Dial there, named `label` (a rule in both gates is named for the gate in its
// second), what it blocks today, and the question a change to it asks. A rule before preview also carries, under its
// Dial, the checkbox that places it before production or takes it out again. The rule a link names (?rule=) is marked,
// and the id it is found by is its row before preview, or its only row.
// A member reads it (admin false): the Dial with nothing to press, no checkbox and no question (wave 2).
function Check({ rule, gate, label, flow, today, linked, here, place, more, admin = true }: {
  rule: Policy; gate: Gate; label: string; flow: Flow; today?: Preview | string; linked: boolean; here: boolean;
  place?: { placed: boolean; toggle: () => void }; more?: ReactNode; admin?: boolean;
}) {
  const asked = flow.of(rule.id);
  const first = gate === "state";
  return (
    <section id={first ? `rule-${rule.id}` : undefined} aria-label={label} aria-current={linked && first ? "true" : undefined}
      className={`${ROW} border-border ${linked && first ? LINKED : "bg-surface"}`}>
      <span className={TEXT}>
        <span className="flex flex-wrap items-center gap-x-2 text-base font-medium">{rule.name}{BETA.includes(rule.id) && <Chip tone="beta">{S.beta}</Chip>}</span>
        {POLICY_MEANING[rule.id] !== undefined && <span className="text-md text-text-dim">{POLICY_MEANING[rule.id]}</span>}
        {fromOf(rule) !== undefined && <span className="text-sm text-text-faint">{fromOf(rule)}</span>}
        {more}
        <Scheduled rule={rule} gate={gate} flow={flow} admin={admin} />
        {/* What it blocks today, said once it has something to say (#118): a column of "No app is affected today." is noise. */}
        {asked === undefined && first && today !== undefined && (typeof today === "string" || today.would_block.length > 0) && <Impact flow={flow} rule={rule} today={today} />}
        <RuleQuestion flow={flow} rule={rule} here={here} />
      </span>
      <span className={CONTROL}>
        <Dial name={label} value={flow.state(rule, gate)} change={admin ? (state) => void flow.ask(rule, { [gate]: state }) : undefined} />
        {/* A checkbox, ticked while the check is there (#118). */}
        {admin && place !== undefined && (
          <label className="flex items-center gap-1.5 text-md text-text-dim">
            <input type="checkbox" aria-label={`Also before production: ${rule.name}`} checked={place.placed} onChange={place.toggle} />
            Also before production
          </label>
        )}
      </span>
    </section>
  );
}

// An app's addition, drawn dashed and read here: its owner adds and removes it on the app.
function Added({ rule, one, state }: { rule: Policy; one: Addition; state: PolicyState }) {
  const name = `${rule.name}, ${one.project} only`;
  return (
    <section aria-label={name} className={`${ROW} border-dashed border-border-strong bg-surface-2`}>
      <span className={TEXT}>
        <span className="text-base font-medium">{rule.name}</span>
        <span className="text-md text-text-dim">{`${one.project} only · added by ${one.set_by.display}`}</span>
      </span>
      <span className={CONTROL}><Dial name={name} value={state} /></span>
    </section>
  );
}

// Guardrails › Rules (D14; #277): the two gates every version passes, Upload → Before preview → Preview → Before
// production → Production, each rule one row at its state in that gate, with what it is about, what it blocks today, and
// the apps' additions dashed beside them. The stages stack: pages stop growing at 1280px, so side by side the gates never
// had room for a rule's name (#118). An admin places a rule before production with its checkbox and sets it in either
// gate with its Dial, and each change asks first, under its rule, with what it would keep from production today (D16).
// Before production also holds whether a person approves each promotion; the org's own rules are written below.
// Every member reads it (design/PERMISSIONS.md, The gate pipeline; wave 2): to anyone but an admin each control is drawn
// read-only and nothing is previewed, since a preview is the admin's PUT.
export function Rules({ record, adopt }: { record: Preferences; adopt: (row: Preferences) => void }) {
  const admin = isAdmin(record);
  const [rows, setRows] = useState<Policy[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // A rule saved here replaces its row; a custom rule saved below joins them, Off, on the next read.
  const flow = usePolicyChanges((policy) => setRows((list) => list && (list.some((one) => one.id === policy.id) ? list.map((one) => (one.id === policy.id ? policy : one)) : [...list, policy])));
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    getPolicies().then((answer) => { if (live) { setRows(answer.policies); setFailure(null); } }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, [reads]);

  // What each rule blocks today before preview, or in its only gate: the server's preview of the rule at its own state,
  // one per row, read again whenever the rows are. A preview that fails says why in its row.
  // ponytail: one preview per rule per read; a count on GET /api/v1/policies if the rules grow many.
  const [today, setToday] = useState<Record<string, Preview | string>>({});
  useEffect(() => {
    if (rows === null || !admin) return;
    let live = true;
    setToday({});
    for (const rule of rows) {
      previewPolicy(rule.id, rule.production === undefined ? { state: rule.state } : { state: rule.state, production: rule.production }).then(
        (answer) => { if (live) setToday((all) => ({ ...all, [rule.id]: answer })); },
        (err: unknown) => { if (live) setToday((all) => ({ ...all, [rule.id]: said(err) })); },
      );
    }
    return () => { live = false; };
  }, [rows]);

  // A checklist row on an app links here as #/guardrails?rule=<id>, and lands on that rule's row once the rows are in:
  // once, not again on every save.
  const ready = rows !== null;
  const linked = new URLSearchParams(hashQuery()).get("rule");
  useEffect(() => {
    if (ready && linked !== null) document.getElementById(`rule-${linked}`)?.scrollIntoView?.({ block: "center" });
  }, [ready]);

  const goLive = (rule: Policy) => GO_LIVE.some((id) => id === rule.id);
  // Saved before production: in force there, or scheduled to be.
  const saved = (rule: Policy) => rule.production !== undefined || rule.scheduled_production !== undefined;
  // Before production lists the go-live rules and every rule saved or asked there, Off included, so a change taking one
  // out is drawn where it happens.
  const listed = (rule: Policy) => goLive(rule) || saved(rule) || flow.of(rule.id)?.change.production !== undefined;
  // In the gate as the screen shows it: what is asked of it there, else what is saved.
  const there = (rule: Policy) => {
    const asked = flow.of(rule.id)?.change.production;
    return asked === undefined ? saved(rule) : asked !== "off";
  };
  // Taking a rule out sets it Off there, withdrawing an edit scheduled there too. Putting back one that was saved there
  // asks for what is saved, so the change drops to nothing; one never placed goes there at its state before preview,
  // Advisory where that is Off, and its Dial there sets it.
  const toggle = (rule: Policy) => {
    const preview = flow.state(rule);
    void flow.ask(rule, { production: there(rule) ? "off" : saved(rule) ? rule.production : preview === "off" ? "advisory" : preview });
  };
  // The additions in a gate, each at its state there: on a go-live rule an addition's `state` is before production, as
  // the rule's is.
  const added = (list: Policy[], production: boolean) => list.flatMap((rule) => (rule.additions ?? []).flatMap((one) => {
    const state = goLive(rule) ? (production ? one.state : undefined) : production ? one.production : one.state;
    return state === undefined ? [] : [<Added key={`${rule.id} ${one.project}`} rule={rule} one={one} state={state} />];
  }));
  // A gate's additions fold apart from the org's rules, closed, under their own count (#321): an org with many apps has
  // more additions than rules, and the gate's count says how many rules the org runs there.
  const folded = (rows: ReturnType<typeof added>) => rows.length === 0 ? null : (
    <Disclosure summary={`${RULES.addedByApps} (${rows.length})`} summaryClass="py-1 text-md font-medium text-text-dim">
      <div className="mt-2 grid gap-2">{rows}</div>
    </Disclosure>
  );
  // What a rule's row says under its meaning, before preview: the buildpacks Approved stacks only accepts (#99), and a
  // pointer to the design system design.org-system checks, while none is picked.
  const more = (rule: Policy) => rule.id === BLESSED ? <Buildpacks record={record} adopt={adopt} admin={admin} flow={flow} />
    : rule.id === "design.org-system" && record.design_system === null
      ? admin ? <span className="text-md text-text-dim">Checks nothing until you <a className="text-link" href="#/guardrails/instructions">pick a default design system</a>.</span>
        : <span className="text-md text-text-dim">{RULES.designMember}</span>
      : undefined;

  const all = rows ?? [];
  const preview = all.filter((rule) => !goLive(rule));
  const production = all.filter(listed);
  const gates = [["Before preview", preview.length], ["Before production", production.length]] as const;

  return (
    <section aria-label="Rules" className="grid gap-3">
      {failure !== null && <p className="text-base text-critical">{failure}</p>}
      {rows !== null && (
        <div className="relative grid items-start gap-3">
          {/* The line the stages sit on. Every stage and gate is positioned after it, so each is drawn over it. */}
          <span aria-hidden="true" className="absolute inset-y-0 left-8 w-px bg-border-strong" />
          <nav aria-label="Gates" className="relative flex flex-wrap items-center gap-x-2 bg-bg pb-1 text-md">
            {gates.map(([title, count], i) => (
              <span key={title} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true" className="text-text-faint">·</span>}
                <button type="button" className="text-link hover:underline" onClick={() => toGate(title)}>{`${title} (${count})`}</button>
              </span>
            ))}
          </nav>
          <ol aria-label="Stages" className="contents">
            {STAGES.map(([stage, who, place]) => (
              <li key={stage} className={`${place} relative flex items-center gap-2`}>
                <span className="rounded-full border border-border-strong bg-surface px-3 py-1 text-base font-semibold">{stage}</span>
                <span className="text-sm text-text-dim">{who}</span>
              </li>
            ))}
          </ol>
          <Card title="Before preview" line={S.beforePreview} place="order-2">
            {byRisk(preview, (rule) => (
              <Check key={rule.id} rule={rule} gate="state" label={rule.name} flow={flow} today={today[rule.id]} linked={rule.id === linked}
                here={flow.at === "state" || !listed(rule)} place={{ placed: there(rule), toggle: () => toggle(rule) }} more={more(rule)} admin={admin} />
            ))}
            {folded(added(rows, false))}
            {/* Not a rule: what Canyon does when a scanner can't open a file, and no setting changes it (contracts/finding.md:
                gate.unreadable is the gate's own rule, never a policy). Shown, locked, beside the rules. */}
            <section aria-label="Files Canyon can't read" className={`${ROW} border-border bg-surface`}>
              <span className={TEXT}>
                <span className="text-base font-medium">Files Canyon can't read</span>
                <span className="text-md text-text-dim">A file the scanners can't open is never waved through.</span>
              </span>
              <span className={CONTROL}><span className="flex items-center gap-1.5 text-md text-text-dim"><Icon name="locked" size={14} />Always blocks until a person approves</span></span>
            </section>
            <PushApprovers admin={admin} />
          </Card>
          <Card title="Before production" line={S.beforeProduction} place="order-4">
            <ProductionApproval record={record} adopt={adopt} admin={admin} />
            {byRisk(production, (rule) => (
              <Check key={rule.id} rule={rule} gate={goLive(rule) ? "state" : "production"} label={goLive(rule) ? rule.name : `${rule.name}, before production`} flow={flow}
                today={today[rule.id]} linked={rule.id === linked} here={flow.at === (goLive(rule) ? "state" : "production")} more={goLive(rule) ? more(rule) : undefined} admin={admin} />
            ))}
            {folded(added(rows, true))}
          </Card>
        </div>
      )}
      {rows !== null && <CustomRules saved={() => setReads((n) => n + 1)} admin={admin} />}
    </section>
  );
}

// Whether a person approves each promotion to production, here in Canyon (design/AUTH.md): the biggest protection
// there is, so it asks first either way, saying what changes (D16). An admin's, as all of Guardrails is.
function ProductionApproval({ record, adopt, admin }: { record: Preferences; adopt: (row: Preferences) => void; admin: boolean }) {
  const production = useSaveChoice();
  const [approving, setApproving] = useState<boolean | null>(null); // the state asked about, before yes
  const approve = (on: boolean) => void production.save(() => putPreferences({ prod_approval: on }).then((answer) => { adopt(answer); setApproving(null); }));
  if (!admin) return ( // a member reads it, with nothing to press (#418)
    <section aria-label={APPROVAL.switchLabel} className={`${ROW} border-border bg-surface`}>
      <span className={TEXT}>
        <span className="text-base font-medium">{APPROVAL.switchLabel}</span>
        <span className="text-md text-text-dim">{APPROVAL.switchNote}</span>
      </span>
      <span className={CONTROL}>{onOff(record.prod_approval)}</span>
    </section>
  );
  return (
    <section aria-label={APPROVAL.switchLabel} className={`${ROW} flex-col border-border bg-surface`}>
      <label className="flex items-center gap-2 text-base font-medium">
        <input type="checkbox" checked={approving ?? record.prod_approval} disabled={production.sending}
          onChange={(event) => { production.clear(); setApproving(event.target.checked === record.prod_approval ? null : event.target.checked); }} />
        {APPROVAL.switchLabel}
      </label>
      <p className="text-md text-text-dim">{APPROVAL.switchNote}</p>
      {approving !== null && (
        <AskFirst question={approving ? APPROVAL.askOn : APPROVAL.askOff} yes={approving ? APPROVAL.yesOn : APPROVAL.yesOff} danger={!approving}
          busy={production.sending} onYes={() => approve(approving)} onNo={() => setApproving(null)}>
          <p className="text-md">{approving ? APPROVAL.meansOn : APPROVAL.meansOff}</p>
        </AskFirst>
      )}
      {production.line()}
    </section>
  );
}

// The buildpacks Approved stacks only accepts (#99), by stack: every language Canyon's table names, Static site and
// Procfile, which can start anything and so no language's tick approves (#402, #427), whether or not an app runs on it. A stack approves every buildpack the table says its builds can run,
// so a build of a ticked stack passes; it is ticked when all of them are approved, and unticking it keeps those another
// ticked stack runs. It is mixed while some buildpack it alone runs, or one of its own language, is approved and it
// isn't ticked, and in use while an app's build ran a buildpack it alone runs. Under a language, the runtime lines apps build on, as
// information: a tick approves the language, not a line (#400). Python says a Procfile needs Procfile
// too while that isn't ticked (#508). Each buildpack, in the table, run or approved, keeps its own checkbox in a closed
// Advanced fold, by the table's name, else its id, in that order, with its builder's name under it where that differs:
// an app's build names a buildpack and it stays where it was (#508). Saved as it is ticked (D16), sorted by id; a
// refused save says the server's words and keeps the record as it was. One line says how the row's last save went:
// the stacks' or the rule's own, through its question (#508).
const BLESSED = "stack.blessed";
function Buildpacks({ record, adopt, admin, flow }: { record: Preferences; adopt: (next: Preferences) => void; admin: boolean; flow: Flow }) {
  const choice = useSaveChoice();
  const saidSaved = flow.saved === BLESSED;
  useEffect(() => { if (saidSaved) choice.clear(); }, [saidSaved]); // so it isn't said again once the rule's is gone
  const approved = record.approved_buildpacks ?? [];
  const seen = record.buildpacks_seen ?? [];
  const builds = (language: string) => { // the runtime lines apps build on, beside the language (#400): information only
    const lines = (record.runtimes_seen ?? []).find((one) => one.language === language)?.lines;
    return lines === undefined ? undefined : RULES.buildsOn.replace("<language>", () => language).replace("<lines>", () => lines.join(", "));
  };
  const named = new Map([...KNOWN, ...seen].flatMap((bp) => (bp.name ? [[bp.id, bp.name] as const] : [])));
  const tabled = new Map(KNOWN.flatMap((bp) => (bp.name ? [[bp.id, bp.name] as const] : [])));
  const labelOf = (id: string) => tabled.get(id) ?? id;
  const offered = [...new Set([...KNOWN.map((bp) => bp.id), ...seen.map((bp) => bp.id), ...approved])].sort((a, b) => labelOf(a).localeCompare(labelOf(b), "en"));
  const last = ["Static site", "Procfile"]; // after the languages: the web servers', and the Procfile's, approved on its own
  const stacks = [...new Set(KNOWN.flatMap((bp) => bp.stacks))].sort((a, b) => last.indexOf(a) - last.indexOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  const runs = (stack: string) => KNOWN.filter((bp) => bp.stacks.includes(stack)).map((bp) => bp.id);
  const alone = (stack: string) => KNOWN.filter((bp) => bp.stacks.length === 1 && bp.stacks[0] === stack).map((bp) => bp.id);
  const ticked = stacks.filter((stack) => runs(stack).every((id) => approved.includes(id)));
  const covered = new Set(ticked.flatMap(runs));
  const mixed = stacks.filter((stack) => !ticked.includes(stack) &&
    approved.some((id) => !covered.has(id) && (alone(stack).includes(id) || languageOf(id) === stack)));
  const choose = (next: string[]) => { flow.forget(BLESSED); void choice.save(() => putPreferences({ approved_buildpacks: [...new Set(next)].sort() }).then(adopt)); };
  if (!admin) { // a member reads what is approved, as words (#418)
    const partly = new Set(mixed.flatMap((stack) => [...alone(stack), ...approved.filter((id) => languageOf(id) === stack)]));
    const said = [
      ...stacks.flatMap((stack) => ticked.includes(stack) ? [stack] : mixed.includes(stack) ? [RULES.partly.replace("<language>", () => stack)] : []),
      ...approved.filter((id) => !covered.has(id) && !partly.has(id)).map((id) => named.get(id) ?? id),
    ];
    return (
      <span className="mt-2 grid gap-1 text-md text-text-dim">
        <span>{said.length === 0 ? RULES.noneApproved : RULES.approvedList.replace("<list>", () => said.join(", "))}</span>
        {(record.runtimes_seen ?? []).map((one) => <span key={one.language}>{builds(one.language)}</span>)}
      </span>
    );
  }
  const box = (label: string, on: boolean, partly: boolean, toggle: (on: boolean) => void, inUse = false, under: (string | undefined)[] = []) => (
    <span key={label} className="grid gap-0.5">
      <span className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-md">
          <input type="checkbox" checked={on} ref={(el) => { if (el) el.indeterminate = partly; }} disabled={choice.sending}
            onChange={(event) => toggle(event.target.checked)} />
          {label}
        </label>
        {inUse && <span className="text-sm text-text-dim">{RULES.inUse}</span>}
      </span>
      {partly && <span className="pl-6 text-sm text-text-dim">{RULES.someApproved}</span>}
      {under.flatMap((line) => line === undefined ? [] : [<span key={line} className="pl-6 text-sm text-text-dim">{line}</span>])}
    </span>
  );
  const stackBox = (stack: string) => box(stack, ticked.includes(stack), mixed.includes(stack), (on) => {
    const kept = new Set(ticked.filter((other) => other !== stack).flatMap(runs));
    choose(on ? [...approved, ...runs(stack)] : approved.filter((id) => !runs(stack).includes(id) || kept.has(id)));
  }, alone(stack).some((id) => seen.some((bp) => bp.id === id)), [builds(stack), stack === "Python" && !ticked.includes("Procfile") ? RULES.procfileToo : undefined]);
  return (
    <span className="mt-2 grid gap-1">
      <span className="text-md text-text-dim">{RULES.languages}</span>
      {stacks.map(stackBox)}
      <Disclosure summary={RULES.advanced} label={RULES.advanced} summaryClass="py-1 text-md font-medium text-text-dim">
        <span className="grid gap-1 pl-5">{offered.map((id) => box(labelOf(id), approved.includes(id), false,
          (on) => choose(on ? [...approved, id] : approved.filter((one) => one !== id)), false, [named.get(id) === labelOf(id) ? undefined : named.get(id)]))}</span>
      </Disclosure>
      {!saidSaved && choice.line()}
    </span>
  );
}

// Not a rule either: who approves a GitHub push's blocking finding (#2342). Off by default; saved as it is changed (D16),
// an admin's from a browser, and never turned on with sign-in off, where nobody links an account.
function PushApprovers({ admin }: { admin: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [signIn, setSignIn] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const choice = useSaveChoice();
  useEffect(() => {
    let live = true;
    Promise.all([getPreferences(), getAuthConfig()]).then(([record, config]) => {
      if (live) { setOn(record.push_approvers_linked); setSignIn(config.auth === "oidc"); }
    }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, []);
  const choose = (next: boolean) => void choice.save(() => putPreferences({ push_approvers_linked: next }).then((record) => setOn(record.push_approvers_linked)));
  return (
    <section aria-label={S.pushApproversTitle} className={`${ROW} border-border bg-surface`}>
      <span className={TEXT}>
        <span className="text-base font-medium">{S.pushApproversTitle}</span>
        <span className="text-md text-text-dim">{S.pushApproversMeaning}</span>
        {failure !== null && <span className="text-md text-critical">{failure}</span>}
        {choice.line()}
      </span>
      {on === null ? <span /> : !signIn && !on ? <span className="text-md text-text-dim">Needs sign-in</span> : !admin ? <span className={CONTROL}>{onOff(on)}</span> : (
        // Off or On, drawn as a rule's Dial is drawn: one segmented choice, a radio group under the row's name, in the column
        <span className={CONTROL}><span role="radiogroup" aria-label={S.pushApproversTitle} className="inline-flex flex-none self-start justify-self-start rounded-[7px] border border-border-strong bg-surface p-0.5">
          {([false, true] as const).map((state) => (
            <label key={String(state)} className={`cursor-pointer rounded-[5px] px-2.5 py-1 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent max-[860px]:py-2 ${state === on ? `font-semibold ${state ? "bg-accent-dim text-accent" : "bg-surface-2 text-text shadow-[inset_0_0_0_1px_var(--color-border-strong)]"}` : "font-medium text-text-faint hover:text-text"}`}>
              <input type="radio" className="sr-only" name="push-approvers-linked" value={state ? "on" : "off"} checked={state === on} disabled={choice.sending} onChange={() => choose(state)} />
              {state ? "On" : "Off"}
            </label>
          ))}
        </span></span>
      )}
    </section>
  );
}
