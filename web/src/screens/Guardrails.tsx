import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createDesignSystem, getDesignSystems, getEgress, getPreferences, getSkillManifest, putPreferences, said, type DesignSystemRow, type Manifest, type Preferences, type Stack } from "../api";
import { RULES, S } from "../strings";
import { Button } from "../ui/Button";
import { shownIntoView } from "../ui/media";
import { Rail } from "../ui/Rail";
import { useSaveChoice } from "../ui/Saved";
import { SaveSection } from "../ui/SaveSection";
import { AdminOnly, isAdmin } from "./OrgSettings";
import { Playbooks } from "./Playbooks";
import { hashQuery } from "./query";
import { Rules } from "./Rules";
import { Scanners } from "./Scanners";
import { SetupPanel } from "./SetupPanel";
import { SkillSection } from "./SkillSection";

const H2 = "text-lg font-semibold";
const SUB = "mt-1 text-md text-text-dim";
const LABEL = "mb-1 block text-md font-semibold text-text-dim";
const FIELD = "rounded-lg border border-border bg-surface px-2.5 py-1.5 text-base";
const CHIP = "w-[9rem] rounded-md border border-border bg-surface-2 px-2 py-1 text-md";

// Registering adds a row to the org's registry. It does not make it the org's default — that is the
// Save beside the picker, a different route and a different audit row.
function Register({ done, close }: { done: (row: DesignSystemRow) => void; close: () => void }) {
  const [form, setForm] = useState({ name: "", namespace: "", registry_url: "", tokens_url: "" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const sending = useRef(false);

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      // An empty tokens URL is the key left out, never "" and never null: the server reads an absent
      // key as unset and refuses a null.
      const answer = await createDesignSystem({ ...form, tokens_url: form.tokens_url === "" ? undefined : form.tokens_url });
      done(answer.design_system);
    } catch (err) {
      setRefusal(said(err));
    } finally {
      sending.current = false;
    }
  };

  const field = (key: keyof typeof form, label: string) => (
    <>
      <label className={LABEL} htmlFor={`ds-${key}`}>{label}</label>
      <input id={`ds-${key}`} className={FIELD} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </>
  );

  return (
    <div className="mt-3 flex max-w-[520px] flex-col gap-1.5">
      {field("name", "Name")}
      {field("namespace", "Name apps import it by (namespace)")}
      {field("registry_url", "Components address (registry URL)")}
      {field("tokens_url", "Design tokens address (optional)")}
      {refusal !== null && <p className="text-base text-critical">{refusal}</p>}
      <span className="mt-1 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void send()}>Register</Button>
        <Button variant="ghost" onClick={close}>Cancel</Button>
      </span>
    </div>
  );
}

// Guardrails' pages, each named for what a person comes to it for (#277): the rules in each gate, the scanners' setup,
// the playbooks, and what coding agents are told. Each is #/guardrails/<page>; the bare route is the first, Rules, and so
// is a link to a rule's row (?rule=), since every rule's row is there. Shell sends an old page's address here.
const PAGES = [["rules", "Rules"], ["scanners", "Scanners"], ["playbooks", "Playbooks"], ["instructions", "Agent instructions"]] as const;
const pageOf = (hash: string) => {
  if (new URLSearchParams(hashQuery()).get("rule") !== null) return "rules";
  return PAGES.find(([key]) => hash.startsWith(`#/guardrails/${key}`))?.[0] ?? "rules";
};

// The org's guardrails: the rules every app must pass, the stacks every agent is handed, and the registry their
// components come from. Nothing here is checked in the browser: the bounds and the refusals are the server's, and the
// admin reads them in the server's own sentence. Every control saves by D16: a choice on click, typing by its section's
// Save, and a rule's change after its question.
export function Guardrails() {
  const [record, setRecord] = useState<Preferences | null>(null);
  const [rows, setRows] = useState<DesignSystemRow[] | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [outbound, setOutbound] = useState(false);
  const [stacks, setStacks] = useState<Stack[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);
  const [chatting, setChatting] = useState(false);
  const design = useSaveChoice();
  // The row Add a stack made, whose language takes the typing, scrolled into view.
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => {
    if (added === null) return;
    const field = document.getElementById(`stack-${added}-language`);
    field?.focus();
    field?.scrollIntoView?.({ block: "center" });
    setAdded(null);
  }, [added]);
  // The panel's box, held here: the parent owns the button that moves focus to it.
  const box = useRef<HTMLTextAreaElement>(null);
  const chosen = record?.design_system?.id ?? "";
  // Keyed on the stacks being typed, so the line goes the moment Add a stack is clicked and never claims "nothing" while
  // a design system is set.
  const nothing = stacks.length === 0 && chosen === "";
  const admin = record !== null && isAdmin(record);
  const page = pageOf(window.location.hash);

  // The read on mount and a read again after a setup turn land here: the stacks shown are what the server stored. A
  // save's answer is the record too, and takes only its own section's draft (D16): the stacks' Save the stacks, the
  // design system's choice nothing typed.
  const adopt = (answer: Preferences) => { setRecord(answer); setStacks(answer.stacks); };

  // Read once. No poll: this screen is a form, and an interval would overwrite the row being typed.
  // Retry beside a failed read is the same four reads, run again by hand. A read that lands after
  // the screen is gone sets nothing. The host's via says whether agents are told of outbound, as
  // canyon manifest reads it: a via read that fails tells them nothing of it, and fails nothing here.
  const live = useRef(true);
  // The design-system registry is the admin's picker's alone: a member reads the default the preferences name (wave 2).
  const load = () => Promise.all([getPreferences(), getSkillManifest(), getEgress().then((host) => host.via === "canyon", () => false)]).then(
    ([answer, handed, through]) => (isAdmin(answer) ? getDesignSystems().then((registry) => registry.design_systems) : Promise.resolve([])).then((registry) => {
      if (!live.current) return;
      adopt(answer); if (isAdmin(answer) && answer.stacks.length === 0 && answer.design_system === null) setChatting(true);
      setRows(registry); setManifest(handed); setOutbound(through); setFailure(null);
    }),
  ).catch((err: unknown) => { if (live.current) setFailure(said(err)); }); // the server's words, as a re-read says them

  // The two re-reads, each owning its own read's failure so neither can throw the other's answer
  // away. The manifest is derived from the row the form writes, so it is stale on screen until the
  // row is read back.
  const pullPreferences = () => getPreferences().then(adopt, (err: unknown) => setFailure(said(err)));
  const pullManifest = () => getSkillManifest().then(setManifest, (err: unknown) => setFailure(said(err)));

  // StrictMode runs setup, cleanup, setup on one instance in dev, and the ref outlives the cleanup:
  // the setup that follows has to turn it back on or every read lands on a screen that is "gone".
  useEffect(() => { live.current = true; void load(); return () => { live.current = false; }; }, []);
  // The text agents are handed is built from Rules and Playbooks as well as this tab (#299): each time its tab is shown
  // again, it is read again, so a change made on another tab is never missing from it. Not on the first show, which
  // the read on mount covers.
  const shownBefore = useRef(page);
  useEffect(() => {
    if (page === "instructions" && shownBefore.current !== "instructions" && record !== null) void pullManifest();
    shownBefore.current = page;
  }, [page]);
  // Once the strip holds its tabs, and again for each tab shown: never on a re-render, which would yank it back.
  useLayoutEffect(() => { shownIntoView("Guardrails"); }, [page, record !== null]);
  // The chat opened by its button takes the typing at once: the button says where it goes.
  useEffect(() => { if (chatting) box.current?.focus(); }, [chatting]);

  const put = (at: number, next: Stack) => setStacks((list) => list.map((one, i) => (i === at ? next : one)));
  const drop = (at: number) => setStacks((list) => list.filter((_, i) => i !== at));

  // The stacks are typed, so they save by their Save; the buildpacks are Rules' (#99). The PUT's answer is the record, so
  // the form needs no read; the manifest is built from the row that PUT just wrote, so it does, and a read that failed
  // before the save is stale. A refusal keeps what was typed: you need it to fix what the server refused.
  const saveStacks = () => putPreferences({ stacks }).then((answer) => { adopt(answer); setFailure(null); return pullManifest(); });
  // The default design system is a choice, saved on click (D16): it changes what agents are told and what
  // design.org-system checks, never a running app.
  const choose = (id: string) => void design.save(() => putPreferences({ design_system_id: id === "" ? null : id }).then((answer) => { setRecord(answer); setFailure(null); return pullManifest(); }));

  // After every setup turn, whatever it answered: the form is the record, and a turn that failed can
  // still have written. It replaces the stacks being typed: the person just asked the chat to change
  // the same row. A failed re-read says so above a form that stays.
  const reread = () => {
    setFailure(null); // cleared here, so neither read clears it and the failing one's sentence stays
    return Promise.all([pullPreferences(), pullManifest()]).then(() => undefined);
  };

  // Every member reads Guardrails (design/PERMISSIONS.md; wave 2), read-only to all but an admin, and told who changes it.
  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
      <Rail current="guardrails" />
      <main className="mx-auto max-w-[1280px] min-w-0 flex-1 px-8 pt-7 pb-24 max-[860px]:px-4 max-[860px]:pt-4">
        <h1 className="text-title font-semibold tracking-tight">Guardrails</h1>
        <p className={SUB}>What every app must pass before preview and before production, how your org builds, and what coding agents are told.</p>
        {record !== null && !admin && <AdminOnly line={S.guardrailsAdmin} record={record} className={SUB} />}
        {record !== null && <nav aria-label="Guardrails" className="mt-4 flex gap-5 overflow-x-auto border-b border-border max-[860px]:-mx-4 max-[860px]:px-4 max-[520px]:gap-4">
          {PAGES.map(([key, label]) => (
            <a key={key} href={`#/guardrails/${key}`} aria-current={page === key ? "page" : undefined}
              className={`py-2.5 text-base font-medium whitespace-nowrap no-underline ${page === key ? "text-text shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-text-dim hover:text-text"}`}>
              {label}
            </a>
          ))}
        </nav>}
        {failure !== null && (
          <span className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="text-base text-critical">{failure}</span>
            <Button variant="ghost" size="sm" onClick={() => void load()}>Retry</Button>
          </span>
        )}
        {record !== null && page === "rules" && <div className="mt-4"><Rules record={record} adopt={setRecord} /></div>}
        {record !== null && page === "scanners" && <div className="mt-4"><Scanners admin={admin} /></div>}
        {record !== null && page === "playbooks" && <div className="mt-4"><Playbooks admin={admin} /></div>}
        {/* A member reads what agents are told, the stacks and the default design system, as words (wave 2). */}
        {record !== null && !admin && page === "instructions" && (
          <>
            {manifest !== null && <SkillSection manifest={manifest} org={record.org_name} outbound={outbound} />}
            <section aria-label="Stacks to build with" className="mt-8 border-t border-border pt-5">
              <h2 className={H2}>Stacks to build with</h2>
              {record.stacks.length === 0 ? <p className="mt-2.5 text-base text-text-dim">{RULES.noneApproved}</p> : (
                <ul className="mt-3 grid gap-1.5">
                  {record.stacks.map((one) => <li key={one.language} className="text-base"><span className="font-medium">{one.language}</span>{one.frameworks.length > 0 && <span className="text-text-dim">{` · ${one.frameworks.join(", ")}`}</span>}</li>)}
                </ul>
              )}
            </section>
            <section aria-label="Design system" className="mt-8 border-t border-border pt-5">
              <h2 className={H2}>Design system</h2>
              <p className="mt-2 text-base">{record.design_system === null ? "None" : `${record.design_system.name} · ${record.design_system.namespace}`}</p>
            </section>
          </>
        )}
        {record !== null && admin && rows !== null && page === "instructions" && (
          <>
            {/* What agents read first, then what sets it (#99): the tab is named for the text. */}
            {manifest !== null && <SkillSection manifest={manifest} org={record.org_name} outbound={outbound} />}
            <section aria-label="Stacks to build with" className="mt-8 border-t border-border pt-5">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={H2}>Stacks to build with</h2>
                {/* The same words as the panel's heading, on purpose: the button says where it goes, so it shows only while the
                    panel is closed (#426). */}
                {record.setup_available && !chatting && <Button variant={nothing ? "primary" : "secondary"} size="sm" onClick={() => setChatting(true)}>Set up with Canyon</Button>}
              </span>
              {record.setup_available && chatting && <div className="mt-3 rounded-[10px] border border-border bg-surface px-4 py-3"><SetupPanel box={box} refresh={reread} names={Object.fromEntries((manifest?.policies ?? []).map((one) => [one.id, one.name]))} /></div>}
              {stacks.length === 0 && <p className="mt-2.5 text-base text-text-dim">{RULES.noneApproved}</p>}
              {/* Ordinal labels, so a row keeps its name while its language is being typed. */}
              <div className="mt-3 grid gap-2">
                {stacks.map((one, i) => (
                  <section key={i} aria-label={`Stack ${i + 1}`} className="grid grid-cols-[11rem_minmax(0,1fr)_auto] items-start gap-3 rounded-[10px] border border-border bg-surface px-3 py-2.5 max-[640px]:grid-cols-1">
                    <span>
                      <label className="sr-only" htmlFor={`stack-${i}-language`}>Language</label>
                      <input id={`stack-${i}-language`} placeholder="Language" className={`${FIELD} w-full font-medium`} value={one.language} onChange={(event) => put(i, { ...one, language: event.target.value })} />
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {one.frameworks.map((framework, j) => (
                        <span key={j} className="flex items-center gap-0.5">
                          <input aria-label={`Framework ${j + 1}`} placeholder="Framework" className={CHIP} value={framework}
                            onChange={(event) => put(i, { ...one, frameworks: one.frameworks.map((was, at) => (at === j ? event.target.value : was)) })} />
                          <button type="button" className="grid size-7 place-items-center rounded-md text-text-faint hover:bg-surface-2 hover:text-text" aria-label={`Remove framework ${j + 1}`}
                            onClick={() => put(i, { ...one, frameworks: one.frameworks.filter((_, at) => at !== j) })}>×</button>
                        </span>
                      ))}
                      <button type="button" className="rounded-md px-2 py-1 text-md text-link hover:bg-surface-2" onClick={() => put(i, { ...one, frameworks: [...one.frameworks, ""] })}>Add a framework</button>
                    </span>
                    <button type="button" className="rounded-md px-2 py-1 text-md text-text-dim hover:bg-surface-2 hover:text-text" onClick={() => drop(i)}>Remove stack</button>
                  </section>
                ))}
              </div>
              <span className="mt-2.5 flex">
                <Button size="sm" onClick={() => { setAdded(stacks.length); setStacks((list) => [...list, { language: "", frameworks: [""] }]); }}>Add a stack</Button>
              </span>
              <SaveSection label="Save the stacks" changed={JSON.stringify(stacks) !== JSON.stringify(record.stacks)} save={saveStacks} />
            </section>
            <section aria-label="Design system" className="mt-8 border-t border-border pt-5">
              <h2 className={H2}>Design system</h2>
              <p className={SUB}>Components come from this registry. Each review checks that an app's package.json, or its components.json, lists it; an app that doesn't gets a finding that only warns, unless <a className="text-link no-underline hover:underline" href="#/guardrails/rules?rule=design.org-system">Rules</a> makes the rule blocking.</p>
              <span className="mt-3 flex flex-wrap items-center gap-3">
                <label className="sr-only" htmlFor="org-default">Default design system</label>
                <select id="org-default" className={FIELD} value={chosen} disabled={design.sending} onChange={(event) => choose(event.target.value)}>
                  <option value="">None</option>
                  {rows.map((row) => <option key={row.id} value={row.id}>{`${row.name} · ${row.namespace}`}</option>)}
                </select>
                {!registering && <button type="button" className="text-base text-link" onClick={() => { design.clear(); setRegistering(true); }}>Add a design system</button>}
              </span>
              {design.line()}
              {/* Registering adds a row to the registry, never the org's default: picking it is the choice that saves. */}
              {registering && <Register close={() => setRegistering(false)} done={(row) => { setRows([...rows, row]); setRegistering(false); }} />}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
