import { useRef, useState } from "react";
import { applyPolicy, GO_LIVE, previewPolicy, said, type Policy, type PolicyChange, type PolicyState, type Preview } from "../api";
import { POLICY_STATE as WORD, RULES } from "../strings";
import { AskFirst } from "../ui/AskFirst";
import { Button } from "../ui/Button";
import { Saved } from "../ui/Saved";
import { stamp } from "../ui/Age";

// The grace a tightening's question offers (design/specs/screens.md §A4b).
const GRACE = 14;
const RANK: Record<PolicyState, number> = { off: 0, advisory: 1, blocking: 2 };

// The one apply path: a rule's question here and the setup chat's proposal card both send it. A grace of
// 0 goes as no grace_days, which the contract reads as now.
export const setPolicy = (rule: string, change: PolicyChange, grace: number) =>
  applyPolicy(rule, grace === 0 ? change : { ...change, grace_days: grace });

// A gate is named by the field that sets it (contracts/routes.md, the policies row): `state` before
// preview — a go-live rule's before production, its only gate — and `production` before production.
export type Gate = keyof PolicyChange;
const GATES: Gate[] = ["state", "production"];
// A rule's state in force in a gate now, and its edit waiting there: a rule not placed in a gate is Off there.
const now = (rule: Policy, gate: Gate) => (gate === "state" ? rule.state : rule.production ?? "off");
const waiting = (rule: Policy, gate: Gate) => (gate === "state" ? rule.scheduled : rule.scheduled_production);
const named = (change: PolicyChange) => GATES.filter((gate) => change[gate] !== undefined);

// One change asked of one rule: the server's preview of what it would block today, once it answers.
export interface Change { rule: Policy; change: PolicyChange; preview: Preview | null }
const tightens = ({ rule, change }: Change) => named(change).some((gate) => RANK[change[gate]!] > RANK[now(rule, gate)]);
const loosens = ({ rule, change }: Change) => named(change).some((gate) => RANK[change[gate]!] < RANK[now(rule, gate)]);
// Only a change that tightens and loosens nothing may wait a grace: one that moves both ways saves now.
const waits = (one: Change) => tightens(one) && !loosens(one);
// The gates a change stops blocking in (#363): only there do apps with its findings get through that were held. An
// Advisory rule held none, so Advisory to Off is not among them.
const unblocked = ({ rule, change }: Change): PolicyChange =>
  Object.fromEntries(named(change).filter((gate) => now(rule, gate) === "blocking" && change[gate] !== "blocking").map((gate) => [gate, change[gate]]));
// A grace is offered only where the change makes a gate block (#330): one that only comes to warn blocks nothing to wait
// for, such as ticking Also before production on an Advisory rule.
const graced = (one: Change) => waits(one) && named(one.change).some((gate) => one.change[gate] === "blocking" && now(one.rule, gate) !== "blocking");

// Which gate a rule's preview judges (#330): a change's gates, else the rule as it stands, where a go-live rule's state is
// production's. "both" when a preview covers preview and production at once.
type Where = "preview" | "production" | "both";
const whereOf = (rule: Policy, change: PolicyChange): Where => {
  const goLive = GO_LIVE.some((id) => id === rule.id);
  const gates = new Set(named(change).map((gate) => (gate === "production" || goLive ? "production" : "preview")));
  return gates.size === 2 ? "both" : gates.has("production") ? "production" : "preview";
};
const standing = (rule: Policy): PolicyChange => (rule.production === undefined ? { state: rule.state } : { state: rule.state, production: rule.production });
// The gates a preview counts apps in: only blocking blocks, so a gate it asks to warn or be off holds none (#493).
const blocks = (change: PolicyChange): PolicyChange => Object.fromEntries(named(change).filter((gate) => change[gate] === "blocking").map((gate) => [gate, "blocking"]));

// The change a rule's control asks for, one at a time (D16: no save bars). A control previews and never writes: the
// question under the rule says what the change does and what it would keep from production today, and only its yes
// sends `apply`. A rule's change holds every gate asked of it while its question is open; asking a gate for what it
// already is drops it, unless a scheduled edit is waiting there, where keeping the state in force is the change.
// Asking another rule puts this one's control back. A preview answers only the change it was asked for: one replaced,
// cancelled or saved meanwhile ignores it.
export function usePolicyChanges(applied: (policy: Policy) => void) {
  const [change, setChange] = useState<Change | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null); // the rule whose change the server just took, which says so
  const [at, setAt] = useState<Gate>("state"); // the gate the last control asked, whose row the question stands in
  const sending = useRef(false); // a second click in the same tick, before the question says Saving…
  // The change as last set, for the answers that arrive later to check against.
  const held = useRef<Change | null>(null);
  const hold = (next: Change | null) => { held.current = next; setChange(next); };

  const ask = async (rule: Policy, gates: PolicyChange) => {
    setRefusal(null);
    setSaved(null);
    setAt(gates.production !== undefined ? "production" : "state");
    const before = held.current?.rule.id === rule.id ? held.current : null;
    const asked: PolicyChange = { ...before?.change, ...gates };
    const next: PolicyChange = Object.fromEntries(named(asked)
      .filter((gate) => asked[gate] !== now(rule, gate) || waiting(rule, gate) !== undefined).map((gate) => [gate, asked[gate]]));
    if (named(next).length === 0) { hold(null); return; }
    const one: Change = { rule, change: next, preview: null };
    hold(one);
    try {
      const preview = await previewPolicy(rule.id, next);
      if (held.current === one) hold({ ...one, preview });
    } catch (err) {
      // A refused preview puts back what the rule held before it, its question with it: the server would refuse the
      // apply the same way.
      if (held.current !== one) return;
      hold(before);
      setRefusal(`${rule.name}: ${said(err)}`);
    }
  };

  const save = async (grace: number) => {
    const one = held.current;
    if (one === null || sending.current) return;
    sending.current = true;
    setSaving(true);
    setRefusal(null);
    try {
      applied((await setPolicy(one.rule.id, one.change, graced(one) ? grace : 0)).policy);
      hold(null);
      setSaved(one.rule.id);
    } catch (err) {
      setRefusal(`${one.rule.name}: ${said(err)}`);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  const cancel = () => { hold(null); setRefusal(null); };
  // A rule's Saved. said no more: another save on its row says how that went in its place (#508).
  const forget = (id: string) => setSaved((was) => (was === id ? null : was));
  const of = (id: string) => (change?.rule.id === id ? change : undefined);
  // The state a rule's control in a gate shows: the one asked of it there, else its own.
  const state = (rule: Policy, gate: Gate = "state") => of(rule.id)?.change[gate] ?? now(rule, gate);
  return { change, refusal, saving, saved, at, ask, save, cancel, forget, of, state };
}
export type Flow = ReturnType<typeof usePolicyChanges>;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const turn = (was: PolicyState, to: PolicyState) => (to === was ? `keep ${WORD[was]}` : `${WORD[was]} → ${WORD[to]}`);
const DOES: Record<PolicyState, string> = { off: "is Off", advisory: "warns", blocking: "blocks" };
// What one change asks for, in the row's words. A change before production says what the rule does
// there, and what it is before preview beside it.
const asked = ({ rule, change }: Change) => {
  const { state, production } = change;
  if (production === undefined) return `${rule.name}, ${turn(rule.state, state!)}`;
  const was = now(rule, "production");
  const preview = state ?? rule.state;
  const there = production === "off" && was !== "off" ? `"${rule.name}" comes out of before production.`
    : was === "off" && production !== "off" ? `"${rule.name}" ${preview === "off" ? "" : "also "}${DOES[production]} before production.`
    : `"${rule.name}", ${turn(was, production)} before production.`;
  if (state !== undefined) return `${there} It is ${WORD[state]} before preview.`;
  return rule.state === "off" ? there : `${there} It stays ${WORD[rule.state]} before preview.`;
};

// What a rule blocks today, beside its control: the server's preview of the change asked of it, else of
// the rule at its own state (`today`: absent until read, a sentence when the read failed), never a guess.
// Judged when an app is promoted, from the server's own state: no review holds a finding of one, so the preview, which
// reads reviews, names no app for it (contracts/routes.md, the policies row). The other two go-live rules it reads now.
const AT_PROMOTION = ["prod.clean-gate", "prod.human-approval", "stack.blessed", "owner.required"];
// What an empty preview means. It counts apps a gate at blocking would hold, so it says nothing of a looser rule;
// before production it names an app whose review had the rule off, and before preview the server names those apart.
function nobody(rule: Policy, one: Change | undefined): string {
  const to = one?.change ?? { state: rule.state, production: rule.production };
  if (!named(to).some((gate) => to[gate] === "blocking")) return one === undefined ? "No app is affected today." : loosens(one) ? "Canyon doesn't check which apps this lets through." : "A rule set to Warn blocks no app.";
  if (AT_PROMOTION.includes(rule.id)) return "Canyon checks this rule when an app is promoted, so it can't say which apps this affects.";
  return "No app is affected today.";
}

// The apps whose latest review ran with the rule off (the preview's unchecked, #155): what the rule would block of them
// is not known until each is reviewed again, so they are counted apart from the apps it would hold.
const unknown = (apps: string[], more: boolean) =>
  `Canyon can't tell yet whether this affects ${plural(apps.length, more ? "more app" : "app")}: ${apps.length === 1 ? "its" : "their"} latest review ran while this rule was Off.`;

// How many apps a held line names before it says how many more (#327): a question that named all 265 pushed its buttons
// off the screen.
const NAMED = 5;

export function Impact({ flow, rule, today }: { flow: Flow; rule: Policy; today?: Preview | string }) {
  const [all, setAll] = useState(false);
  const one = flow.of(rule.id);
  const read = one === undefined ? today : one.preview;
  if (read === undefined) return null;
  if (typeof read === "string") return <span className="text-md text-text-faint">{`Couldn't check today's apps: ${read}`}</span>;
  if (read === null) return <span className="text-md text-text-faint">Checking…</span>;
  const where = whereOf(rule, blocks(one?.change ?? standing(rule)));
  const blocked = read.would_block;
  const unchecked = read.unchecked ?? [];
  const names = unchecked.length === 0 ? undefined : `Not reviewed with this rule on yet: ${unchecked.join(", ")}`;
  if (blocked.length === 0) {
    return unchecked.length === 0 ? <span className="text-md text-text-dim">{nobody(rule, one)}</span>
      : <span className="text-md text-text-dim" title={names}>{`${unknown(unchecked, false)} No other app is affected today.`}</span>;
  }
  const cut = !all && blocked.length > NAMED;
  const shown = (cut ? blocked.slice(0, NAMED) : blocked).map((app) => app.name).join(", ");
  const held = `${plural(blocked.length, "app")} ${RULES.held[where]} ${shown}${cut ? RULES.andMore.replace("<n>", () => String(blocked.length - NAMED)) : ""}`;
  return (
    <span className="text-md font-medium text-critical" title={[...blocked.map((app) => `${app.name}: ${plural(app.findings, "finding")}`), ...(names === undefined ? [] : [names])].join("\n")}>
      {held}
      {cut && <> <button type="button" className="font-regular text-link hover:underline" onClick={() => setAll(true)}>{RULES.showAll.replace("<n>", () => String(blocked.length))}</button></>}
      {unchecked.length > 0 && `. ${unknown(unchecked, true)}`}
    </span>
  );
}

// The question under a rule while a change to it is open (D16): what the change does, what it would keep from
// production today, and the only buttons that write it. Tightening keeps running apps running and may wait 14 days;
// loosening lets findings through. Nothing is saved before its preview says what it blocks: that preview is the reason
// for the question. After it, the rule says Saved., or the server's refusal of it or of its preview.
// A rule in both gates has a row in each: the question stands in the row whose control asked it, which the page says by
// `here`, and so does a refusal, in the row before preview where the row that asked it has gone.
export function RuleQuestion({ flow, rule, here }: { flow: Flow; rule: Policy; here: boolean }) {
  if (!here) return null;
  const one = flow.of(rule.id);
  if (one === undefined) {
    if (flow.refusal !== null && flow.refusal.startsWith(`${rule.name}: `)) return <p role="alert" className="mt-2 text-md font-medium text-critical">{flow.refusal}</p>;
    return flow.saved === rule.id ? <Saved /> : null;
  }
  const where = whereOf(rule, one.change);
  return (
    <AskFirst question={RULES.ask.replace("<rule>", () => rule.name)} yes={RULES.now} danger={loosens(one)} busy={flow.saving}
      wait={one.preview === null ? RULES.checking : null} onYes={() => void flow.save(0)} onNo={flow.cancel}
      also={graced(one) && <Button onClick={() => void flow.save(GRACE)}>{RULES.later}</Button>}>
      <p className="text-md">{asked(one)}</p>
      <Impact flow={flow} rule={rule} />
      {named(unblocked(one)).length > 0 && <p className="text-md text-text-dim">{RULES.loosens[whereOf(rule, unblocked(one))]}</p>}
      {waits(one) && <p className="text-md text-text-dim">{RULES.tightens[where]}</p>}
      {flow.refusal !== null && <p role="alert" className="text-md font-medium text-critical">{flow.refusal}</p>}
    </AskFirst>
  );
}

// A change scheduled ahead in a gate says what it becomes and when. An admin can keep the state in
// force instead: saving it now supersedes the scheduled edit (contracts/routes.md, the policies row).
export function Scheduled({ rule, flow, gate = "state", admin = true }: { rule: Policy; flow: Flow; gate?: Gate; admin?: boolean }) {
  const scheduled = waiting(rule, gate);
  if (scheduled === undefined) return null;
  const kept = now(rule, gate);
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-md text-text-dim">
      {`Becomes ${WORD[scheduled.state]} on ${stamp(scheduled.effective_at)}`}
      {admin && <button type="button" className="text-link" aria-label={`Keep ${WORD[kept]}: ${rule.name}`} onClick={() => void flow.ask(rule, { [gate]: kept })}>{`Keep ${WORD[kept]}`}</button>}
    </p>
  );
}
