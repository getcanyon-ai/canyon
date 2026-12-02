import { useEffect, useState } from "react";
import { getGettingStarted, putGettingStarted, said, type GettingStarted, type StartStep } from "../api";
import { GET_STARTED as G, S } from "../strings";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { PageHeader } from "../ui/PageHeader";
import { Rail } from "../ui/Rail";
import { useSaveChoice } from "../ui/Saved";

// Get started (big move C; contracts/routes.md, Getting started; design/specs/screens.md, Get started): each person's
// checklist, its page at #/start and the fleet's card. Which steps are optional, and where each is done, are the screen's.
const OPTIONAL: readonly StartStep[] = ["notifications", "github", "responders", "share"];
const WHERE: Partial<Record<StartStep, string>> = {
  add_team: "#/settings/people", front_door: "#/settings/hosting", connect_agent: "#/connect", first_app: "#/connect",
  rules: "#/guardrails/rules", notifications: "#/settings/notifications", github: "#/settings/github", responders: "#/settings/people",
  cli: "#/connect", agents: "#/connect", deploy: "#/fleet", production: "#/fleet", share: "#/fleet",
};
const MODEL_DOCS = "https://www.getcanyon.ai/docs/org/set-up/#the-ai-model";
const CARD = "rounded-xl border border-border bg-surface px-4 py-3.5";

// incomplete is whether a checklist still has a required step to do: what the rail and the card are shown for.
// A read without its steps, as a server from before the route answers, is none: nothing is offered for it.
export const incomplete = (read: GettingStarted) => Array.isArray(read?.steps) && read.steps.some((step) => !OPTIONAL.includes(step.id) && !step.done);
// The shell reads the checklist again when one is changed here, so the rail's item follows at once.
export const STARTED = "canyon-getting-started";

function useStarted() {
  const [read, setRead] = useState<GettingStarted | null>(null);
  useEffect(() => {
    let live = true;
    getGettingStarted().then((answer) => { if (live && Array.isArray(answer?.steps)) setRead(answer); }, () => undefined);
    return () => { live = false; };
  }, []);
  const adopt = (answer: GettingStarted) => { setRead(answer); window.dispatchEvent(new Event(STARTED)); };
  return [read, adopt] as const;
}

// The checklist: its heading counting the required steps done, those steps, then the optional ones. An admin's list
// starts add_team; These are fine sits beside Check your rules. Each choice saves as it is made, with Undo (D16).
function Checklist({ read, adopt }: { read: GettingStarted; adopt: (answer: GettingStarted) => void }) {
  const admin = read.steps.some((step) => step.id === "add_team");
  const required = read.steps.filter((step) => !OPTIONAL.includes(step.id));
  const optional = read.steps.filter((step) => OPTIONAL.includes(step.id));
  const heading = (admin ? G.headingAdmin : G.headingMember).replace("<done>", String(required.filter((step) => step.done).length)).replace("<n>", String(required.length));
  // One choice's line at a time, and Undo beside it once the server took it: Undo sends the choice back.
  const choice = useSaveChoice();
  type Edit = { dismissed?: boolean; rules_checked?: boolean };
  const [undo, setUndo] = useState<Edit | null>(null);
  const send = (edit: Edit, back: Edit | null) => {
    setUndo(null);
    let took = false;
    void choice.save(() => putGettingStarted(edit).then((answer) => { took = true; adopt(answer); })).then(() => { if (took) setUndo(back); });
  };
  const step = ({ id, done }: GettingStarted["steps"][number]) => (
    <li key={id} className="grid gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <span className={`grid size-5 place-items-center rounded-full ${done ? "bg-accent text-surface" : "border border-border-strong"}`} aria-hidden="true">{done && <Icon name="done" size={14} />}</span>
        {id === "ai_review" ? <span className="text-base">{G.steps[id]}{done && <>{" "}<span className="sr-only">{G.done}</span></>}</span>
          : <a className="text-base text-link no-underline hover:underline" href={WHERE[id]}>{G.steps[id]}{done && <>{" "}<span className="sr-only">{G.done}</span></>}</a>}
        {id === "rules" && !done && <Button variant="secondary" size="sm" onClick={() => send({ rules_checked: true }, { rules_checked: false })}>{G.rulesFine}</Button>}
      </span>
      {/* Only the server's setup turns AI review on: the step says who does, never a control (the lead, big move C). */}
      {id === "ai_review" && !done && <p className="pl-7 text-md text-text-dim">{G.aiReviewWho} <a className="text-link no-underline hover:underline" href={MODEL_DOCS} target="_blank" rel="noreferrer">{G.aiReviewDocs}</a></p>}
    </li>
  );
  // Just dismissed here (the card): what was saved, and Undo, in its place.
  if (read.dismissed) return <span className="flex flex-wrap items-center gap-2">{choice.line()}{undo !== null && <Button variant="ghost" size="sm" onClick={() => send(undo, null)}>{S.undo}</Button>}</span>;
  return (
    <div className="grid gap-3">
      <section aria-label={heading} className={CARD}>
        <h2 className="text-base font-semibold">{heading}</h2>
        <ul className="mt-2 grid gap-2">{required.map(step)}</ul>
      </section>
      {optional.length > 0 && (
        <section aria-label={G.optional} className={CARD}>
          <h2 className="text-base font-semibold">{G.optional}</h2>
          <ul className="mt-2 grid gap-2">{optional.map(step)}</ul>
        </section>
      )}
      <span className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => send({ dismissed: true }, { dismissed: false })}>{G.dismiss}</Button>
        {choice.line()}
        {undo !== null && <Button variant="ghost" size="sm" onClick={() => send(undo, null)}>{S.undo}</Button>}
      </span>
    </div>
  );
}

// GetStartedCard is the checklist for the fleet's top, which the fleet places: drawn while it is incomplete and not
// dismissed, nothing otherwise and nothing before the read answers.
export function GetStartedCard() {
  const [read, adopt] = useStarted();
  const [here, setHere] = useState(false); // dismissed on this card: its Saved. and Undo stay until the page is left
  if (read === null || !incomplete(read) || (read.dismissed && !here)) return null;
  return <Checklist read={read} adopt={(answer) => { setHere(true); adopt(answer); }} />;
}

// GetStarted is the page, #/start: the checklist, or, once the reader dismissed it, the way to show it again.
export function GetStarted() {
  const [read, adopt] = useStarted();
  const [failure, setFailure] = useState<string | null>(null);
  const admin = read?.steps.some((step) => step.id === "add_team") ?? false;
  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
      <Rail current="start" />
      <main className="mx-auto grid max-w-[1280px] min-w-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 px-8 pt-7 pb-24 max-[860px]:px-4 max-[860px]:pt-4">
        <PageHeader title={G.title}>{read === null ? undefined : admin ? G.aboutAdmin : G.aboutMember}</PageHeader>
        {/* Once dismissed, Show it again is its way back, and the Undo of a Dismiss made here. */}
        {read !== null && (read.dismissed
          ? <span className="flex"><Button variant="secondary" onClick={() => { setFailure(null); putGettingStarted({ dismissed: false }).then(adopt, (err: unknown) => setFailure(said(err))); }}>{G.showAgain}</Button></span>
          : <div className="max-w-[720px]"><Checklist read={read} adopt={adopt} /></div>)}
        {failure !== null && <p className="text-base text-critical">{failure}</p>}
      </main>
    </div>
  );
}
